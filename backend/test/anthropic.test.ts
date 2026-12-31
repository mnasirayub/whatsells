import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mock, type Answer } from './mock-anthropic.ts';

let answer: Answer = () => ({ json: { ok: 1 } });
const m = mock((b, n) => answer(b, n), 30);
await new Promise<void>((r) => m.server.listen(0, '127.0.0.1', r));
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(m.server.address() as AddressInfo).port}`;
// The computer owner's own credentials must never be used, even when they are set.
process.env.ANTHROPIC_API_KEY = 'sk-ant-owner-good';
process.env.ANTHROPIC_AUTH_TOKEN = 'owner-token';
const { ask, Fatal, listModels, tryOut } = await import('../src/ai/index.ts');
const set = (key: string) => ({ provider: 'anthropic', model: 'claude-opus-5-6', key, baseUrl: '', searchKey: '' });
const q = { system: 's', prompt: 'p', schema: { type: 'object', properties: { ok: { type: 'integer' } } }, web: false };
const go = (key: string, over = {}, signal = new AbortController().signal, onUsage?: any) => ask({ ...q, ...over }, { ai: set(key), signal, onUsage });
before(() => { m.seen.length = 0; });
after(() => { m.server.closeAllConnections(); m.server.close(); });

test('keys are checked, with a clear reason when refused', async () => {
  const code = (c: string) => (e: Error) => e instanceof Fatal && e.message === c;
  assert.deepEqual(await listModels(set('sk-ant-user-good')), ['claude-opus-5-6'], 'models without the needed tools are left out');
  await tryOut(set('sk-ant-user-good'));
  await assert.rejects(tryOut(set('sk-ant-user-wrong')), code('key-rejected'));
  await assert.rejects(tryOut(set('sk-ant-user-nomodel')), code('no-model'));
  await assert.rejects(tryOut(set('sk-ant-user-empty')), code('no-credit'));
});

test('only the user key is sent', async () => {
  m.seen.length = 0;
  assert.deepEqual(await go('sk-ant-user-good'), { ok: 1 });
  assert.deepEqual(m.seen.map((s) => [s.key, s.auth]), [['sk-ant-user-good', undefined]]);
});

test('no credit stops at once, without a second try', async () => {
  m.seen.length = 0;
  await assert.rejects(go('sk-ant-user-empty'), (e: Error) => e instanceof Fatal && e.message === 'no-credit');
  assert.equal(m.seen.length, 1);
});

test('a paused turn continues, and all usage is counted', async () => {
  m.seen.length = 0;
  answer = (b) => (b.messages.length < 3 ? { stop: 'pause_turn' } : { json: { ok: 2 } });
  const used: any[] = [], events: string[] = [];
  assert.deepEqual(await go('sk-ant-user-good', { web: true, onEvent: (k: string, v: string) => events.push(k + ':' + v) }, undefined, (u: any) => used.push(u)), { ok: 2 });
  assert.equal(used.length, 3);
  assert.deepEqual(used[0], { input: 1000, output: 200, searches: 1 });
  assert.equal(events[0], 'search:mock search');
  assert.deepEqual(m.seen[2]!.body.messages.map((x: any) => x.role), ['user', 'assistant', 'assistant']);
});

test('a broken answer is tried once more', async () => {
  let n = 0;
  answer = () => (n++ ? { json: { ok: 3 } } : { text: '{"ok":' });
  assert.deepEqual(await go('sk-ant-user-good'), { ok: 3 });
});

test('stopping ends running and waiting calls', async () => {
  answer = () => ({ json: { ok: 1 } });
  m.seen.length = 0;
  const c = new AbortController();
  const runs = Array.from({ length: 9 }, () => go('sk-ant-user-good', {}, c.signal).then(() => 'ok', (e: Error) => e.message));
  setTimeout(() => c.abort(), 10);
  assert.deepEqual(new Set(await Promise.all(runs)), new Set(['stopped']));
  assert.ok(m.seen.length <= 4, 'waiting calls never reach the API');
});
