import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mockOpen, type Reply } from './mock-open.ts';

let reply: Reply = () => ({ json: { ok: 1 } });
const m = mockOpen((q) => reply(q));
await new Promise<void>((r) => m.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(m.server.address() as AddressInfo).port}`;
for (const id of ['openai', 'openrouter', 'deepseek', 'groq', 'mistral', 'tavily']) process.env['AI_BASE_' + id.toUpperCase()] = `${base}/${id}`;
process.env.AI_BASE_GEMINI = base + '/gemini/openai';
const { ask, checkReady, Fatal, listModels, readSettings, tryOut } = await import('../src/ai/index.ts');
const { findJson, mismatch } = await import('../src/ai/json.ts');
const { cleanBaseUrl } = await import('../src/ai/providers.ts');
const { untilStopped } = await import('../src/ai/tools.ts');
const { httpProblem } = await import('../src/ai/errors.ts');

const schema = { type: 'object', properties: { ok: { type: 'integer' } }, required: ['ok'], additionalProperties: false };
const set = (provider: string, o = {}) => ({ provider, model: 'mock-new', key: 'user-good', baseUrl: '', searchKey: 'tvly-good', ...o });
const go = (ai: any, o: any = {}, onUsage?: any) => ask({ system: 's', prompt: 'p', schema, web: true, ...o }, { ai, signal: new AbortController().signal, onUsage });
const fatal = (code: string) => (e: Error) => e instanceof Fatal && e.message === code;
beforeEach(() => { m.seen.length = 0; reply = () => ({ json: { ok: 1 } }); });
after(() => { m.server.closeAllConnections(); m.server.close(); });

for (const [id, searchPath] of [['deepseek', '/tavily/search'], ['openrouter', '/openrouter/responses'], ['gemini', '/gemini/interactions']] as const) {
  test(`${id}: searches, sends the results back and returns the answer`, async () => {
    reply = ({ turn }) => (turn ? { json: { ok: 2 } } : { calls: [{ name: 'web_search', args: { query: 'q' } }] });
    const events: string[] = [], used: any[] = [];
    assert.deepEqual(await go(set(id, id === 'gemini' ? { searchKey: '' } : {}), { onEvent: (k: string, v: string) => events.push(k + ':' + v) }, (u: any) => used.push(u)), { ok: 2 });
    assert.deepEqual(events, ['search:q']);
    assert.equal(used.reduce((n, u) => n + u.searches, 0), 1);
    assert.ok(m.seen.some((s) => s.path === searchPath));
    const last = m.seen.at(-1)!.body.messages;
    assert.equal(last.at(-1).role, 'tool');
    assert.match(last.at(-1).content, /example\.com/);
  });
}

test('each key goes only to its own service', async () => {
  reply = ({ turn }) => (turn ? { json: { ok: 1 } } : { calls: [{ name: 'web_search', args: { query: 'q' } }] });
  await go(set('groq'));
  for (const s of m.seen) assert.equal(s.key, s.path.startsWith('/tavily') ? 'tvly-good' : 'user-good');
});

test('openai: own search is counted and private addresses are refused', async () => {
  reply = ({ turn }) => (turn ? { json: { ok: 3 } } : { calls: [{ name: 'web_search', args: { query: 'q' } }, { name: 'read_page', args: { url: 'http://127.0.0.1/', from: 0 } }] });
  const used: any[] = [];
  assert.deepEqual(await go(set('openai'), {}, (u: any) => used.push(u)), { ok: 3 });
  assert.equal(used[0].searches, 1);
  const last = m.seen.at(-1)!.body;
  assert.match(last.input.at(-1).output, /cannot be opened/);
  assert.ok(last.input.some((i: any) => i.type === 'reasoning'), 'reasoning is sent back');
});

test('an answer in the wrong shape is sent back for repair, then given up', async () => {
  reply = ({ turn }) => (turn ? { json: { ok: 4 } } : { text: 'Here it is: {"ok": "four"}' });
  assert.deepEqual(await go(set('mistral')), { ok: 4 });
  assert.match(m.seen.at(-1)!.body.messages.at(-1).content, /answer\.ok must be integer/);
  reply = () => ({ text: 'no' });
  await assert.rejects(go(set('mistral')), fatal('bad-answers'));
});

test('a model that never stops using tools is told to finish', async () => {
  reply = ({ body }) => (/used all searches/.test(body.messages.at(-1).content) ? { json: { ok: 5 } } : { calls: [{ name: 'nothing', args: {} }] });
  assert.deepEqual(await go(set('groq')), { ok: 5 });
});

test('a stop does not wait for a slow page', { timeout: 2000 }, async () => {
  const c = new AbortController();
  setTimeout(() => c.abort(new Error('stop')), 20);
  await assert.rejects(untilStopped(new Promise(() => {}), c.signal), /stop/);
  await assert.rejects(untilStopped(Promise.resolve(1), c.signal), /stop/);
  assert.equal(await untilStopped(Promise.resolve(1), new AbortController().signal), 1);
});

test('problems get a clear reason', async () => {
  reply = ({ schema: s }) => ({ json: { ok: s.properties.ok.type === 'boolean' ? true : 1 } });
  await assert.rejects(go(set('deepseek', { key: 'user-bad' })), fatal('key-rejected'));
  await assert.rejects(go(set('deepseek', { key: 'user-empty' })), fatal('no-credit'));
  await assert.rejects(tryOut(set('deepseek', { key: 'user-notools' })), fatal('no-tools'));
  await assert.rejects(tryOut(set('deepseek', { searchKey: 'tvly-bad' })), fatal('search-key-rejected'));
  await assert.rejects(tryOut(set('deepseek', { searchKey: 'tvly-empty' })), fatal('search-quota'));
  await assert.rejects(checkReady(set('deepseek', { searchKey: '' })), fatal('search-needed'));
  await assert.rejects(checkReady(set('deepseek', { model: '' })), fatal('choose-model'));
  await tryOut(set('deepseek'));
  assert.equal(httpProblem(400, '[{"error":{"message":"Please pass a valid API key"}}]'), 'key-rejected');
  assert.equal(httpProblem(429, 'Rate limit reached. Upgrade at https://console.groq.com/settings/billing'), null);
  assert.equal(httpProblem(429, '{"error":{"type":"insufficient_quota"}}'), 'no-credit');
});

test('models: newest first, without embeddings, and OpenRouter keys are really checked', async () => {
  assert.deepEqual(await listModels(set('groq')), ['mock-new', 'mock-old']);
  assert.deepEqual(await listModels(set('openrouter')), ['maker/model-a']);
  await assert.rejects(listModels(set('openrouter', { key: 'user-bad' })), fatal('key-rejected'));
});

test('settings from the browser are checked', () => {
  assert.throws(() => readSettings({}, 'k', ''), fatal('choose-provider'));
  assert.throws(() => readSettings({ provider: 'openai' }, '', ''), fatal('key-rejected'));
  assert.throws(() => readSettings({ provider: 'custom', baseUrl: 'http://example.com/v1' }, 'k', ''), fatal('bad-address'));
  assert.equal(readSettings({ provider: 'openai', baseUrl: 'https://evil.example' }, 'k', '').baseUrl, '');
  assert.equal(cleanBaseUrl('http://localhost:1234/v1/'), 'http://localhost:1234/v1');
  assert.equal(cleanBaseUrl('http://192.168.1.5:8000/v1/chat/completions'), 'http://192.168.1.5:8000/v1');
  assert.equal(cleanBaseUrl('https://user:pw@api.example.com'), null);
  assert.equal(cleanBaseUrl('file:///c:/x'), null);
});

test('answers are found and compared with the schema', () => {
  assert.deepEqual(findJson('<think>{"a":0}</think>```json\n{"a":1}\n```'), { a: 1 });
  assert.equal(findJson('nothing'), undefined);
  const s = { type: 'object', properties: { l: { type: 'array', items: { type: 'object', properties: { y: { type: ['integer', 'null'] }, e: { type: 'string', enum: ['a'] } }, required: ['y'] } } }, required: ['l'] };
  assert.equal(mismatch({ l: [{ y: null, e: 'a' }] }, s), null);
  assert.equal(mismatch({ l: [{ y: 1, e: 'b' }] }, s), 'answer.l[0].e must be one of: a');
  assert.equal(mismatch({ l: [{}] }, s), 'answer.l[0].y is missing');
});
