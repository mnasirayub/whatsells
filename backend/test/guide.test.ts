import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGuide, checkSources, type RawGuide } from '../src/pipeline.ts';
import { reread } from '../src/prompts.ts';

test('a guide keeps only prices that its source shows', async () => {
  const src = { url: 'https://a.pk/x', quote: 'q' };
  const g: RawGuide = {
    smallestStart: 'Test with one stall. Spend Rs 5,000.', groundChecks: [], steps: [{ title: 'a', detail: 'Ask 10 shops. Pay Rs 900.', when: 'Week 1' }],
    costs: [{ item: 'ok', amount: 'Rs 45,000', note: '', ...src }, { item: 'invented', amount: 'Rs 99,000', note: '', ...src }, { item: 'none', amount: 'Rs 5', note: '', url: '', quote: '' }],
    licences: [{ name: 'n', detail: 'd', url: 'https://gone.pk/', quote: 'q' }], support: [], firstCustomers: [], risks: [],
  };
  const out = await checkGuide(g, async (qs) => qs.map((q) => !q.url || q.url.includes('gone') ? 'unreachable' : { excerpt: 'price Rs 45,000 each' }));
  assert.deepEqual(out.costs.map((c) => [c.amount, c.verified]), [['Rs 45,000', true], ['', false], ['', false]]);
  assert.equal(out.licences[0]!.verified, false);
  assert.equal(out.steps[0]!.detail, 'Ask 10 shops.');
  assert.equal(out.smallestStart, 'Test with one stall.');
});

test('the second reader never sees the figures, and must find the same ones', async () => {
  const quote = 'The city has 1,200 looms and 45 dyeing units';
  assert.ok(!/1,200|45/.test(reread([{ id: '0', url: 'https://x.pk', quote }]).prompt));
  const qs = [1, 2, 3].map((n) => ({ url: `https://blocked.pk/${n}`, quote }));
  const hits = await checkSources(qs, async () => ({ results: [
    { id: '0', passage: 'The city has 1,200 looms and 45 dyeing units.' }, { id: '1', passage: 'The city has 900 looms and 45 dyeing units.' }, { id: '2', passage: '' },
  ] }) as any, async () => 'unreachable');
  assert.equal((hits[0] as any).reader, true);
  assert.deepEqual(hits.slice(1), ['unreachable', 'unreachable']);
});
