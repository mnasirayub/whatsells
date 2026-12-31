import { anthropicModels, viaAnthropic } from './anthropic.ts';
import { Fatal } from './errors.ts';
import { openModels, viaOpen } from './open.ts';
import { cleanBaseUrl, providerOf } from './providers.ts';
import { search } from './tools.ts';
import { TIMEOUT, type AiSettings, type Ask, type Session } from './types.ts';

export { Fatal } from './errors.ts';
export type { AiSettings, Ask, Session, Usage } from './types.ts';

/** Claude's own page reader can open sites that turn our server away. The others read pages through our server. */
export const hasOwnReader = (ai: AiSettings) => ai.provider === 'anthropic';

const LIMIT = Math.max(1, Math.min(6, Number(process.env.AI_PARALLEL) || 4));
let active = 0;
const waiting: (() => void)[] = [];
export async function ask<T>(a: Ask, session: Session): Promise<T> {
  if (active >= LIMIT) await new Promise<void>((r) => waiting.push(r));
  else active++;
  try {
    const run = session.ai.provider === 'anthropic' ? viaAnthropic : viaOpen;
    for (let attempt = 0; ; attempt++) {
      if (session.signal.aborted) throw new Fatal('stopped');
      try { return (await run(a, { ...session, signal: AbortSignal.any([session.signal, AbortSignal.timeout(TIMEOUT)]) })) as T; }
      catch (e) {
        if (session.signal.aborted) throw new Fatal('stopped');
        if (e instanceof Fatal || attempt) throw e;
      }
    }
  } finally {
    const next = waiting.shift();
    if (next) next(); else active--;
  }
}

const isKey = (k: string) => /^[\x21-\x7e]{1,400}$/.test(k);

/** Reads settings sent by the browser. Throws a Fatal code when something is missing. */
export function readSettings(raw: any, key: string, searchKey: string): AiSettings {
  const prov = providerOf(String(raw?.provider ?? ''));
  if (!prov) throw new Fatal('choose-provider');
  if (prov.needsKey ? !isKey(key) : key && !isKey(key)) throw new Fatal('key-rejected');
  if (searchKey && !isKey(searchKey)) throw new Fatal('search-key-rejected');
  let baseUrl = '';
  if (prov.id === 'custom') {
    baseUrl = cleanBaseUrl(String(raw.baseUrl ?? '')) ?? '';
    if (!baseUrl) throw new Fatal('bad-address');
  }
  return { provider: prov.id, key, searchKey, baseUrl, model: String(raw.model ?? '').trim().slice(0, 200) };
}

export const listModels = (ai: AiSettings) => (ai.provider === 'anthropic' ? anthropicModels(ai.key) : openModels(ai));

/** Free check before a run: the key works and a model and a way to search are chosen. */
export async function checkReady(ai: AiSettings): Promise<void> {
  if (!ai.model) throw new Fatal('choose-model');
  if (providerOf(ai.provider)!.search === 'tavily' && !ai.searchKey) throw new Fatal('search-needed');
  // Not every custom service has a list of models, so a failure there only shows during the run.
  if (ai.provider === 'custom') return;
  await listModels(ai);
}

/** One very small real request (and one search), so a wrong model or plan shows now and not in the middle of a run. */
export async function tryOut(ai: AiSettings): Promise<void> {
  await checkReady(ai);
  const signal = AbortSignal.timeout(90_000);
  const prov = providerOf(ai.provider)!;
  try {
    // web: true sends the tools along, so a model that cannot use them is refused here.
    await (prov.style === 'anthropic' ? viaAnthropic : viaOpen)({
      system: 'You are a connection test. Do not use any tool.', prompt: 'Answer with {"ok": true}.', web: true,
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
    }, { ai, signal, tries: 2 });
    if (prov.style === 'chat') {
      const r = await search('weather today', ai, signal);
      if (!r.results.length) throw new Fatal('search-needed');
    }
  } catch (e) {
    if (e instanceof Fatal) throw e;
    if (signal.aborted) throw new Fatal('ai-unreachable');
    throw new Fatal('no-model');
  }
}
