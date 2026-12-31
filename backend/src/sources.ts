import { lookup } from 'node:dns';
import ipaddr from 'ipaddr.js';
import { Agent, fetch } from 'undici';
import { extractText, getDocumentProxy } from 'unpdf';

/** URLs come from an AI that reads the open web, so they must never reach this machine or its network. */
export function isPublicIp(ip: string): boolean {
  try { return ipaddr.process(ip).range() === 'unicast'; } catch { return false; }
}
const agent = new Agent({
  connect: {
    timeout: 25_000,
    lookup(host, opts, cb) {
      lookup(host, { ...opts, all: true }, (err, list) => {
        if (err) return cb(err, '', 4);
        const ok = (list as { address: string; family: number }[]).filter((a) => isPublicIp(a.address));
        if (!ok.length) return cb(new Error('address not allowed'), '', 4);
        if ((opts as { all?: boolean }).all) return (cb as any)(null, ok);
        cb(null, ok[0]!.address, ok[0]!.family as 4 | 6);
      });
    },
  },
});
export function allowedUrl(u: string): URL | null {
  let url: URL;
  try { url = new URL(u); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (ipaddr.isValid(host) && !isPublicIp(host)) return null;
  return url;
}

const MAX = 20 * 1024 * 1024;
async function download(start: string): Promise<{ type: string; body: Uint8Array }> {
  let next = start;
  const signal = AbortSignal.timeout(40_000);
  for (let hop = 0; hop < 6; hop++) {
    const url = allowedUrl(next);
    if (!url) throw new Error('address not allowed');
    const r = await fetch(url, {
      dispatcher: agent, redirect: 'manual', signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WhatSells/1.0)', Accept: 'text/html,application/pdf,text/plain,*/*', 'Accept-Language': 'en,*' },
    });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) { next = new URL(loc, url).href; await r.body?.cancel(); continue; }
    if (!r.ok || !r.body) { await r.body?.cancel(); throw new Error(`HTTP ${r.status}`); }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of r.body) {
      size += chunk.length;
      if (size > MAX) throw new Error('page too large');
      parts.push(chunk);
    }
    return { type: r.headers.get('content-type') ?? '', body: new Uint8Array(Buffer.concat(parts)) };
  }
  throw new Error('too many redirects');
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', hellip: '...' };
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(x?)([0-9a-f]+);/gi, (m, x, n) => { try { return String.fromCodePoint(parseInt(n, x ? 16 : 10)); } catch { return m; } })
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ').trim();
}

export interface Page { text: string; archived: boolean }
/** On a slow connection, dozens of pages at once would all time out together. */
let busy = 0;
const waiting: (() => void)[] = [];
export async function eightAtOnce<T>(job: () => Promise<T>): Promise<T> {
  if (busy >= 8) await new Promise<void>((go) => waiting.push(go)); else busy++;
  // A finished job hands its place straight to the next one.
  try { return await job(); } finally { const next = waiting.shift(); if (next) next(); else busy--; }
}
const pages = new Map<string, Promise<Page | null>>();

async function read(url: string): Promise<string> {
  const { type, body } = await eightAtOnce(() => download(url));
  if (/pdf/i.test(type) || Buffer.from(body.slice(0, 5)).toString('latin1') === '%PDF-') {
    const { text } = await extractText(await getDocumentProxy(body), { mergePages: true });
    return text.replace(/\s+/g, ' ');
  }
  if (type && !/text|html|xml|json/i.test(type)) throw new Error(`cannot read ${type}`);
  const charset = /charset=["']?([\w-]+)/i.exec(type + ' ' + Buffer.from(body.slice(0, 2048)).toString('latin1'))?.[1] ?? 'utf-8';
  let html: string;
  try { html = new TextDecoder(charset).decode(body); } catch { html = new TextDecoder().decode(body); }
  return htmlToText(html);
}

/** Some news sites turn programs away. The Internet Archive's public copy is used then, slowly, one page at a time. */
let archiveQueue: Promise<unknown> = Promise.resolve();
let archiveFails = 0, archivePausedUntil = 0;
function fromArchive(url: string): Promise<string | null> {
  const job = archiveQueue.then(async () => {
    for (const wait of [1_500, 6_000]) {
      if (Date.now() < archivePausedUntil) return null;
      await new Promise((r) => setTimeout(r, wait));
      try {
        const r = await fetch('https://archive.org/wayback/available?url=' + encodeURIComponent(url), { signal: AbortSignal.timeout(12_000) });
        if (!r.ok) { await r.body?.cancel(); continue; }
        const snap = ((await r.json()) as any)?.archived_snapshots?.closest;
        if (!snap?.available || !/^\d{14}$/.test(snap.timestamp)) return null;
        const text = await read(`https://web.archive.org/web/${snap.timestamp}id_/${url}`);
        archiveFails = 0;
        return text.length > 200 ? text : null;
      } catch (e) {
        if (e instanceof Error && /^HTTP 4(?!29)/.test(e.message)) return null;
      }
    }
    // Busy or down: leave it alone for a while instead of making every page wait.
    if (++archiveFails >= 2) { archivePausedUntil = Date.now() + 10 * 60_000; archiveFails = 0; }
    return null;
  });
  archiveQueue = job.catch(() => {});
  return job;
}

/** The live page, or a public archive copy when the site cannot be read directly. */
export function getPage(url: string): Promise<Page | null> {
  let p = pages.get(url);
  if (!p) {
    p = (async () => {
      try {
        const text = await read(url);
        if (text.length > 200) return { text, archived: false };
      } catch { /* try the archive */ }
      const text = await fromArchive(url).catch(() => null);
      return text ? { text, archived: true } : null;
    })();
    pages.set(url, p);
    // A failure may be temporary, so it is not remembered.
    void p.then((v) => { if (!v) pages.delete(url); });
    if (pages.size > 300) pages.delete(pages.keys().next().value!);
  }
  return p;
}

interface Tok { w: string; s: number; e: number }
export function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  for (const m of text.matchAll(/\p{N}+(?:[.,]\p{N}+)*|[\p{L}\p{M}]+/gu))
    out.push({ w: m[0].normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/(?<=\p{N}),(?=\p{N})/gu, ''), s: m.index, e: m.index + m[0].length });
  return out;
}
const isNum = (w: string) => /^\p{N}/u.test(w);

/**
 * Finds a quote on a page and returns the page's own words, or null.
 * Small layout differences are tolerated (tables, punctuation); a changed number never is.
 */
export function findQuote(quote: string, page: string, around = 6): string | null {
  const parts = quote.split(/\s*(?:\.{3,}|…|\[\.*\])\s*/).map(tokens).filter((p) => p.length > 0);
  if (parts.reduce((n, p) => n + p.length, 0) < 4) return null;
  const pt = tokens(page);
  const found: string[] = [];
  for (const q of parts) {
    const hit = q.length < 4 ? exact(q, pt) : exact(q, pt) ?? fuzzy(q, pt);
    if (!hit) return null;
    const s = pt[Math.max(0, hit[0] - around)]!.s, e = pt[Math.min(pt.length - 1, hit[1] + around)]!.e;
    found.push(page.slice(s, e).replace(/\s+/g, ' '));
  }
  return found.join(' … ').slice(0, around > 6 ? 4000 : 900);
}
function exact(q: Tok[], pt: Tok[]): [number, number] | null {
  outer: for (let i = 0; i + q.length <= pt.length; i++) {
    for (let j = 0; j < q.length; j++) if (pt[i + j]!.w !== q[j]!.w) continue outer;
    return [i, i + q.length - 1];
  }
  return null;
}
function fuzzy(q: Tok[], pt: Tok[]): [number, number] | null {
  const need = new Map<string, number>();
  for (const t of q) need.set(t.w, (need.get(t.w) ?? 0) + 1);
  const nums = [...need].filter(([w]) => isNum(w));
  const size = Math.min(pt.length, Math.ceil(q.length * 1.4) + 3);
  const have = new Map<string, number>();
  let hit = 0, best = 0, at = -1;
  const add = (w: string, by: 1 | -1) => {
    const n = need.get(w);
    if (!n) return;
    const h = have.get(w) ?? 0;
    if (by === 1 ? h < n : h <= n) hit += by;
    have.set(w, h + by);
  };
  for (let i = 0; i < pt.length; i++) {
    add(pt[i]!.w, 1);
    if (i >= size) add(pt[i - size]!.w, -1);
    if (hit > best && nums.every(([w, n]) => (have.get(w) ?? 0) >= n)) { best = hit; at = i; }
  }
  return best / q.length >= 0.85 ? [Math.max(0, at - size + 1), at] : null;
}
