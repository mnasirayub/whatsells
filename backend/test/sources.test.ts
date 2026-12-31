import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eightAtOnce } from '../src/sources.ts';

test('no more than eight pages open at once, and a failed one frees its place', async () => {
  let now = 0, most = 0;
  const all = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => eightAtOnce(async () => {
    most = Math.max(most, ++now);
    await new Promise((ok) => setTimeout(ok, 2));
    now--;
    if (i % 5 === 0) throw new Error('closed');
    return i;
  })));
  assert.equal(most, 8);
  assert.equal(all.filter((r) => r.status === 'fulfilled').length, 32);
  assert.equal(await eightAtOnce(async () => 'free'), 'free');
});
