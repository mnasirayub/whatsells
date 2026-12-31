import { allowedUrl, getPage } from '../sources.ts';
import { Fatal } from './errors.ts';
import { callJson } from './http.ts';
import { baseUrlOf, providerOf } from './providers.ts';
import type { AiSettings, Ask, Session } from './types.ts';

export interface Found { title: string; url: string; text: string }
export const MAX_USES = 24;
const PAGE = 14_000;

export const SEARCH_TOOL = {
  name: 'web_search', description: 'Searches the live web. Returns titles, addresses and short extracts. Open a page with read_page before quoting it.',
  parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
};
export const READ_TOOL = {
  name: 'read_page', description: 'Opens a web page or PDF and returns its text word for word. For a long page, call again with a higher "from".',
  parameters: { type: 'object', properties: { url: { type: 'string' }, from: { type: 'integer', description: 'Character to start at. Use 0 first.' } }, required: ['url', 'from'], additionalProperties: false },
};

/** Collects every cited address in an answer, whichever of the known shapes the service uses. */
export function citedUrls(j: any): Found[] {
  const out = new Map<string, Found>();
  const visit = (v: any) => {
    if (!v || typeof v !== 'object') return;
    const c = v.type === 'url_citation' ? v.url_citation ?? v : null;
    if (typeof c?.url === 'string' && !out.has(c.url)) out.set(c.url, { url: c.url, title: String(c.title ?? ''), text: String(c.content ?? '').slice(0, 500) });
    for (const x of Object.values(v)) visit(x);
  };
  visit(j);
  return [...out.values()];
}
const outputText = (j: any): string => {
  const parts: string[] = [];
  const visit = (v: any) => { if (!v || typeof v !== 'object') return; if (/^(output_)?text$/.test(v.type) && typeof v.text === 'string') parts.push(v.text); for (const x of Object.values(v)) visit(x); };
  visit(j.output ?? j.steps ?? j);
  return parts.join('\n').slice(0, 2500);
};

export async function search(query: string, ai: AiSettings, signal: AbortSignal): Promise<{ results: Found[]; summary: string }> {
  const prov = providerOf(ai.provider)!;
  if (ai.searchKey && prov.search !== 'own') {
    try {
      const j = await callJson((process.env.AI_BASE_TAVILY || 'https://api.tavily.com') + '/search', { key: ai.searchKey, signal, body: { query, max_results: 8 }, tries: 3 });
      return { results: (j.results ?? []).map((r: any) => ({ title: String(r.title ?? ''), url: String(r.url ?? ''), text: String(r.content ?? '').slice(0, 500) })), summary: '' };
    } catch (e) {
      if (signal.aborted) throw e;
      const m = e instanceof Error ? e.message : '';
      if (m === 'key-rejected') throw new Fatal('search-key-rejected');
      if (m === 'no-credit' || /\((432|433)\)/.test(m)) throw new Fatal('search-quota');
      if (e instanceof Fatal) throw new Fatal('search-unreachable');
      throw e;
    }
  }
  const input = `Search the web and list the most useful pages, with links, for: ${query}`;
  const base = baseUrlOf(prov, '');
  let j: any;
  if (prov.id === 'openrouter') {
    j = await callJson(base + '/responses', { key: ai.key, signal, body: { model: ai.model, input, tools: [{ type: 'openrouter:web_search', parameters: { max_results: 8 } }] } });
  } else if (prov.id === 'gemini') {
    try {
      j = await callJson(base.replace(/\/openai$/, '') + '/interactions', {
        key: '', signal, tries: 3, headers: { 'x-goog-api-key': ai.key, 'Api-Revision': '2026-05-20' },
        body: { model: ai.model, input, tools: [{ type: 'google_search' }] },
      });
    } catch (e) {
      // Google Search is not part of the free plan; a Tavily key solves that.
      if (e instanceof Fatal && ['no-credit', 'rate-limit', 'no-model'].includes(e.message)) throw new Fatal('search-needed');
      throw e;
    }
  } else throw new Fatal('search-needed');
  return { results: citedUrls(j).slice(0, 12), summary: outputText(j) };
}

/** A slow page must not hold up a stop. */
export function untilStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((ok, no) => {
    const stop = () => no(signal.reason);
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(ok, no).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Runs one tool call for the model. Problems it can work around are returned as text. */
export async function useTool(name: string, rawArgs: unknown, a: Ask, s: Session): Promise<string> {
  let args: any = rawArgs;
  if (typeof rawArgs === 'string') { try { args = JSON.parse(rawArgs || '{}'); } catch { return 'Error: the arguments were not valid JSON.'; } }
  if (name === 'web_search') {
    const query = String(args?.query ?? '').slice(0, 300).trim();
    if (!query) return 'Error: "query" is empty.';
    a.onEvent?.('search', query);
    s.onUsage?.({ input: 0, output: 0, searches: 1 });
    try {
      const r = await search(query, s.ai, s.signal);
      return r.results.length || r.summary ? JSON.stringify(r) : 'No results. Try other words.';
    } catch (e) { if (e instanceof Fatal || s.signal.aborted) throw e; return 'Error: the search failed. Try again with other words.'; }
  }
  if (name === 'read_page') {
    const url = String(args?.url ?? '');
    if (!allowedUrl(url)) return 'Error: this address cannot be opened.';
    a.onEvent?.('read', url);
    const page = await untilStopped(getPage(url), s.signal);
    if (!page) return 'Error: this page could not be opened. Use another source and do not quote this one.';
    const from = Math.max(0, Math.trunc(Number(args?.from)) || 0);
    return JSON.stringify({ url, length: page.text.length, from, text: page.text.slice(from, from + PAGE) });
  }
  return `Error: there is no tool called ${name}.`;
}
