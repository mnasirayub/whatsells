import { collectAreaData, dataFacts } from './areaData.ts';
import { layer, type Ring } from './geo.ts';
import { ask, Fatal, hasOwnReader, type Session } from './ai/index.ts';
import * as prompts from './prompts.ts';
import { amountInExcerpt, checkIdea, isLocal, sameEvidence, strength, withoutMoney } from './rules.ts';
import { allowedUrl, findQuote, getPage } from './sources.ts';
import type { Candidate, Fact, Guide, Idea, LogEntry, RawFact, Report, Scope, Sourced, Stage } from './types.ts';

const MAX_IDEAS = Math.max(1, Math.min(8, Number(process.env.MAX_IDEAS) || 5));

/** A problem the reader can act on. The UI translates the code. */
export class Stop extends Error {}

type Save = () => Promise<void>;

export async function run(r: Report, save: Save, session: Pick<Session, 'ai' | 'signal'>): Promise<void> {
  const log = (k: LogEntry['k'], v: string) => { r.log.push({ t: Date.now(), k, v: v.slice(0, 300) }); if (r.log.length > 600) r.log.shift(); };
  const at = async (s: Stage) => { r.stage = s; await save(); };
  const ai = <T>(a: Omit<Parameters<typeof ask>[0], 'onEvent'>) => ask<T>({ ...a, onEvent: log }, {
    ...session,
    onUsage: (u) => {
      const t = (r.usage ??= { input: 0, output: 0, searches: 0 });
      t.input += u.input; t.output += u.output; t.searches += u.searches;
    },
  });
  const level = r.area.path.at(-1)!.level;

  // 1. Area data
  if (!r.data) {
    await at('data');
    const unit = (await layer(r.area.iso, level))!.units.find((u) => u.id === r.area.path.at(-1)!.id)!;
    r.data = await collectAreaData(r.area, unit.polys as Ring[][]);
    await save();
  }

  // 2. Research
  const missing = Object.keys(prompts.LENSES).filter((l) => !r.raw[l]);
  if (missing.length) {
    await at('research');
    const errors: unknown[] = [];
    await Promise.all(missing.map(async (lens) => {
      try {
        r.raw[lens] = (await ai<{ facts: RawFact[] }>(prompts.research(r, lens))).facts;
        await save();
      } catch (e) { errors.push(e); }
    }));
    const fatal = errors.find((e) => e instanceof Fatal);
    if (fatal) throw fatal;
    if (Object.keys(r.raw).length < 4) throw errors[0];
    if (errors.length) log('note', 'research-partial');
  }

  // 3. Source check, then claim audit
  if (!r.facts) {
    await at('check');
    r.failed = [];
    const seen = new Set<string>();
    const raw = Object.entries(r.raw).flatMap(([topic, fs]) => fs.map((f) => ({ topic, ...f })))
      .filter((f) => { const k = f.url + '|' + f.quote.toLowerCase(); return !seen.has(k) && !!seen.add(k); });
    const hits = await checkSources(raw, ai, checkSource, hasOwnReader(session.ai));
    // Not one page opened: that is the internet connection, not the area. The research is kept, so continuing costs nothing twice.
    if (raw.length && hits.every((h) => h === 'unreachable')) throw new Stop('offline');
    const found = raw.map((f, i): Omit<Fact, 'id'> | null => {
      const hit = hits[i]!;
      if (typeof hit === 'string') { r.failed.push({ claim: f.claim, url: f.url, reason: hit }); log('bad', f.url); return null; }
      log('ok', f.url);
      return { kind: 'web', topic: f.topic, claim: f.claim, scope: f.scope, year: f.year, url: f.url, quote: f.quote, ...hit };
    }).filter((f) => f !== null).map((f, i): Fact => ({ ...f, id: `F${i + 1}` }));
    await save();
    const verdicts = found.length ? (await ai<{ results: { id: string; supported: boolean; scope: Scope }[] }>(
      prompts.audit(found.map((f) => ({ id: f.id, claim: f.claim, scope: f.scope, url: f.url, excerpt: f.excerpt, context: f.context ?? '' })), r.area))).results : [];
    const by = new Map(verdicts.map((v) => [v.id, v]));
    const web: Fact[] = [];
    // Researchers often meet the same news story. It is kept once.
    for (const f of found) {
      const v = by.get(f.id);
      const { context, ...fact } = f;
      if (v?.supported) { if (!web.some((w) => sameEvidence(w, fact))) web.push({ ...fact, scope: v.scope }); }
      else r.failed.push({ claim: f.claim, url: f.url, reason: 'claim-unsupported' });
    }
    r.facts = [...web, ...dataFacts(r.data, r.area)];
    await save();
  }
  const web = r.facts.filter((f) => f.kind === 'web');
  if (web.length < 6 || !web.some((f) => isLocal(f, level))) throw new Stop('not-enough-evidence');

  // 4. Ideas, 5. Sceptic
  if (!r.candidates) {
    await at('ideas');
    const made = (await ai<{ ideas: Candidate[] }>(prompts.ideas(r, r.facts))).ideas;
    r.dropped = [];
    r.candidates = made.filter((c) => {
      const { failure } = checkIdea(c, r.facts!, level);
      if (failure) r.dropped.push({ title: c.title, reason: failure });
      return !failure;
    }).map((c) => ({ ...c, oneLiner: withoutMoney(c.oneLiner) }));
    await save();
  }
  if (!r.candidates.length) throw new Stop('no-idea-passed');
  if (!r.ideas) {
    await at('sceptic');
    const { verdicts } = await ai<{ verdicts: { index: number; keep: boolean; rank: number; reason: string }[] }>(prompts.sceptic(r, r.candidates, r.facts));
    const kept: { rank: number; idea: Idea }[] = [];
    const rejected: Report['dropped'] = [];
    r.candidates.forEach((c, i) => {
      const v = verdicts.find((x) => x.index === i);
      if (!v?.keep) return void rejected.push({ title: c.title, reason: v?.reason ?? 'not-reviewed' });
      const { used } = checkIdea(c, r.facts!, level);
      kept.push({ rank: v.rank, idea: { ...c, factIds: used.map((f) => f.id), verdict: withoutMoney(v.reason), strength: strength(used, level), guide: null } });
    });
    kept.sort((a, b) => a.rank - b.rank);
    r.dropped.push(...rejected, ...kept.slice(MAX_IDEAS).map((k) => ({ title: k.idea.title, reason: 'lower-ranked' })));
    r.ideas = kept.slice(0, MAX_IDEAS).map((k) => k.idea);
    await save();
  }
  if (!r.ideas.length) throw new Stop('no-idea-passed');

  // 6. Start guides
  const todo = r.ideas.filter((i) => !i.guide);
  if (todo.length) {
    await at('guides');
    const errors: unknown[] = [];
    await Promise.all(todo.map(async (idea) => {
      try {
        const used = r.facts!.filter((f) => idea.factIds.includes(f.id) || f.topic === 'support');
        idea.guide = await checkGuide(await ai<RawGuide>(prompts.guide(r, idea, used)), (qs) => checkSources(qs, ai, checkSource, hasOwnReader(session.ai)));
        await save();
      } catch (e) { errors.push(e); }
    }));
    if (errors.length) throw errors.find((e) => e instanceof Fatal) ?? errors[0];
  }
  await at('done');
}

type Hit = { excerpt: string; context?: string; archived?: boolean; reader?: boolean } | 'unreachable' | 'quote-missing';
async function checkSource(url: string, quote: string): Promise<Hit> {
  if (!allowedUrl(url)) return 'unreachable';
  const page = await getPage(url);
  if (!page) return 'unreachable';
  const excerpt = findQuote(quote, page.text);
  return excerpt ? { excerpt, context: `${page.text.slice(0, 160)} [...] ${findQuote(quote, page.text, 110)}`, archived: page.archived } : 'quote-missing';
}

interface Quoted { url: string; quote: string }
type Ai = <T>(a: Omit<Parameters<typeof ask>[0], 'onEvent'>) => Promise<T>;

/** Code reads every page it can. Pages that turn it away go to a second AI reader, who sees the quote without its figures. */
export async function checkSources(qs: Quoted[], ai: Ai, check = checkSource, reader = true): Promise<Hit[]> {
  const hits: Hit[] = await Promise.all(qs.map((q) => (q.url && q.quote ? check(q.url, q.quote) : 'unreachable' as const)));
  const blocked = qs.flatMap((q, i) => (hits[i] === 'unreachable' && q.quote && allowedUrl(q.url) ? [{ id: String(i), url: q.url, quote: q.quote }] : []));
  if (!blocked.length || !reader) return hits;
  const { results } = await ai<{ results: { id: string; passage: string }[] }>(prompts.reread(blocked)).catch((e) => {
    if (e instanceof Fatal) throw e;
    return { results: [] };
  });
  for (const b of blocked) {
    const excerpt = findQuote(b.quote, results.find((x) => x.id === b.id)?.passage ?? '');
    if (excerpt) hits[Number(b.id)] = { excerpt, reader: true };
  }
  return hits;
}

export type RawGuide = Omit<Guide, 'costs' | 'licences' | 'support'> & {
  costs: ({ item: string; amount: string; note: string } & Quoted)[];
  licences: ({ name: string; detail: string } & Quoted)[];
  support: ({ name: string; detail: string } & Quoted)[];
};

/** Re-checks every source in a guide. Unproven prices lose their figure; other unproven items are marked. */
export async function checkGuide(g: RawGuide, check: (qs: Quoted[]) => Promise<Hit[]>): Promise<Guide> {
  const all: Quoted[] = [...g.costs, ...g.licences, ...g.support];
  const hits = await check(all);
  const proof = (q: Quoted): Sourced => {
    const hit = hits[all.indexOf(q)]!;
    return typeof hit === 'string' ? { url: allowedUrl(q.url) ? q.url : '', excerpt: '', verified: false } : { url: q.url, excerpt: hit.excerpt, verified: true, ...(hit.reader ? { reader: true } : {}) };
  };
  const named = (xs: RawGuide['licences']) => xs.map((x) => ({ name: x.name, detail: withoutMoney(x.detail), ...proof(x) }));
  const texts = (xs: string[]) => xs.map(withoutMoney).filter(Boolean);
  return {
    smallestStart: withoutMoney(g.smallestStart),
    groundChecks: g.groundChecks.map((c) => ({ check: withoutMoney(c.check) || c.check.replace(/\p{N}[\p{N}.,]*/gu, '…'), how: withoutMoney(c.how), goSign: withoutMoney(c.goSign), stopSign: withoutMoney(c.stopSign) })),
    steps: g.steps.map((s) => ({ ...s, detail: withoutMoney(s.detail) })),
    costs: g.costs.map((c) => {
      const p = proof(c);
      const ok = p.verified && amountInExcerpt(c.amount, p.excerpt);
      return { item: c.item, amount: ok ? c.amount : '', note: withoutMoney(c.note), ...p, verified: ok, url: ok ? p.url : '', excerpt: ok ? p.excerpt : '' };
    }),
    licences: named(g.licences), support: named(g.support),
    firstCustomers: texts(g.firstCustomers), risks: texts(g.risks),
  };
}
