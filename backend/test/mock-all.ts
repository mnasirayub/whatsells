/**
 * Runs the whole app against stand-in AI services that replay a saved report. No key and no cost.
 *   node backend/test/mock-all.ts <report.json> [app port] [delay ms]
 * See mock-anthropic.ts and mock-open.ts for the keys to use.
 */
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mock } from './mock-anthropic.ts';
import { mockOpen } from './mock-open.ts';

const [file, port = '4320', delay = '300'] = process.argv.slice(2);
if (!file) { console.error('Usage: node backend/test/mock-all.ts <report.json> [app port] [delay ms]'); process.exit(1); }
const r = JSON.parse(readFileSync(file, 'utf8'));
const LENS: Record<string, string> = { people: 'People and income', land: 'Farming, livestock', trade: 'Trade and industry', gaps: 'Problems and unmet', infrastructure: 'Infrastructure and change', support: 'Rules and support' };

function replay(schema: any, prompt: string): unknown {
  const props = schema.properties;
  if (props.ok) return { ok: true };
  if (props.facts) return { facts: r.raw[Object.keys(r.raw).find((l) => prompt.includes(LENS[l]!))!] };
  if (props.ideas) {
    const ids = new Map([...prompt.matchAll(/^\[(\w+)\] \([^)]*\) (.*)$/gm)].map((m) => [m[2], m[1]]));
    return { ideas: r.candidates.map((c: any) => ({ ...c, factIds: c.factIds.map((id: string) => ids.get(r.facts.find((f: any) => f.id === id).claim)).filter(Boolean) })) };
  }
  if (props.verdicts) return { verdicts: r.candidates.map((_: unknown, index: number) => ({ index, keep: true, rank: index + 1, reason: 'Mock verdict.' })) };
  if (props.results) {
    const at = prompt.indexOf('\n[{') + 1, line = prompt.slice(at).split('\n\nWhen you are finished')[0]!;
    return { results: JSON.parse(line).map((i: any) => (i.claim ? { id: i.id, supported: true, scope: i.scope } : { id: i.id, passage: '' })) };
  }
  const g = r.ideas.find((i: any) => prompt.includes(`Business: ${i.title}.`))?.guide ?? r.ideas[0].guide;
  const q = (x: any) => ({ url: x.url, quote: x.excerpt }), named = (l: any[]) => l.map((c) => ({ name: c.name, detail: c.detail, ...q(c) }));
  return { ...g, costs: g.costs.map((c: any) => ({ item: c.item, amount: c.amount, note: c.note, ...q(c) })), licences: named(g.licences), support: named(g.support) };
}

const claude = mock((b) => (b.output_config.format.schema.properties.facts && b.messages.length === 1 ? { stop: 'pause_turn' } : { json: replay(b.output_config.format.schema, b.messages[0].content) }), Number(delay));
const open = mockOpen(({ schema, prompt, turn, web }) => {
  if (web && !schema.properties.ok && turn === 0) return { calls: [{ name: 'web_search', args: { query: 'mock search' } }, { name: 'read_page', args: { url: 'https://example.com/', from: 0 } }] };
  return { json: replay(schema, prompt) };
}, Number(delay));
const listen = async (s: Server) => { await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); return `http://127.0.0.1:${(s.address() as AddressInfo).port}`; };
process.env.ANTHROPIC_BASE_URL = await listen(claude.server);
const base = await listen(open.server);
for (const id of ['openai', 'gemini', 'openrouter', 'deepseek', 'groq', 'mistral']) process.env['AI_BASE_' + id.toUpperCase()] = `${base}/${id}${id === 'gemini' ? '/openai' : ''}`;
process.env.AI_BASE_OLLAMA = base + '/local';
process.env.AI_BASE_TAVILY = base + '/tavily';
process.env.PORT = port;
process.env.REPORTS_DIR ||= './backend/data/mock-reports';
console.log('A custom service to try:', base + '/local');
await import('../src/server.ts');
