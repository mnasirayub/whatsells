import test from 'node:test';
import assert from 'node:assert/strict';
import { amountInExcerpt, checkIdea, sameEvidence, strength, withoutMoney } from '../src/rules.ts';
import { allowedUrl, findQuote, htmlToText, isPublicIp } from '../src/sources.ts';
import { areaKm2, centre, findParent, inPolys, tidyName, bbox, type Ring } from '../src/geo.ts';
import type { Candidate, Fact, Scope } from '../src/types.ts';

const fact = (id: string, url: string, scope: Scope, kind: 'web' | 'data' = 'web', year = 2026): Fact =>
  ({ id, kind, topic: 't', claim: 'c', scope, year, url, quote: 'quote ' + id, excerpt: 'e' });
const idea = (...factIds: string[]): Candidate =>
  ({ title: 'x', oneLiner: '', whyHere: '', customers: '', competition: '', factIds, unknowns: [] });

test('idea rules', () => {
  const f = [fact('F1', 'https://a.pk/1', 'tehsil'), fact('F2', 'https://a.pk/2', 'district'), fact('F3', 'https://a.pk/3', 'country'),
    fact('F4', 'https://b.pk', 'country'), fact('F5', 'https://c.pk', 'region'), fact('D1', 'https://osm.org', 'tehsil', 'data')];
  assert.equal(checkIdea(idea('F1', 'F2', 'F4'), f, 3).failure, null);
  assert.equal(checkIdea(idea('F1', 'F4', 'F99', 'F1'), f, 3).failure, 'too-few-facts');
  assert.equal(checkIdea(idea('F1', 'F2', 'F3'), f, 3).failure, 'one-source');
  assert.equal(checkIdea(idea('F3', 'F4', 'F5'), f, 3).failure, 'nothing-local');
  assert.equal(checkIdea(idea('F1', 'F4', 'D1'), f, 3).failure, 'too-few-facts', 'map data is not proof');
  assert.equal(checkIdea(idea('F3', 'F4', 'F5'), f, 1).failure, null);
});

test('padding does not count as evidence', () => {
  const as = (id: string, topic: string) => ({ ...fact(id, `https://${id}.pk`, 'tehsil' as const), topic });
  const f = [as('F1', 'land'), as('F2', 'people'), as('F3', 'people'), as('F4', 'support'), as('F5', 'gaps')];
  assert.equal(checkIdea(idea('F1', 'F2', 'F3', 'F4'), f, 3).failure, 'too-few-facts');
  assert.equal(checkIdea(idea('F1', 'F2', 'F5'), f, 3).failure, null);
});

test('one news story is one piece of evidence', () => {
  const a = { ...fact('F1', 'https://www.dawn.com/news/1', 'district'), quote: 'the district is a hub of livestock, especially Kamalia and Gojra tehsils' };
  const b = { ...a, id: 'F2', url: 'https://dawn.com/news/1/', quote: 'district is a hub of livestock, especially Kamalia and Gojra' };
  const c = { ...a, id: 'F3', quote: 'traders asked for a new cattle market near the motorway' };
  const d = fact('F4', 'https://x.pk', 'tehsil');
  assert.equal(sameEvidence(a, b), true);
  assert.equal(sameEvidence(a, c), false);
  assert.equal(checkIdea(idea('F1', 'F2', 'F4'), [a, b, c, d], 3).failure, 'too-few-facts');
  assert.equal(checkIdea(idea('F1', 'F3', 'F4'), [a, b, c, d], 3).failure, null);
});

test('strength grows with better evidence', () => {
  const weak = strength([fact('1', 'https://a.pk', 'country', 'web', 2010)], 3, 2026);
  const good = strength([1, 2, 3, 4, 5, 6].map((n) => fact('' + n, `https://${n}.pk`, 'tehsil')), 3, 2026);
  assert.equal(weak.level, 'thin');
  assert.equal(good.score, 100);
});

test('quotes are matched against the page', () => {
  const page = htmlToText('<script>999 lies here now</script><tr><td>Gojra</td><td>Tehsil</td><td>495,096</td><td>755,579</td></tr><p>Farmers do not have access to cold storage in the district, officials said.</p>');
  assert.match(findQuote('Gojra | Tehsil | 495,096 | 755,579', page)!, /755,579/);
  assert.equal(findQuote('Gojra | Tehsil | 495,096 | 765,579', page), null, 'a changed number fails');
  assert.equal(findQuote('999 lies here now', page), null, 'scripts are not page text');
  assert.equal(findQuote('Farmers have excellent roads and new cold storage', page), null);
  assert.equal(findQuote('Gojra Tehsil', page), null, 'too short to prove anything');
  assert.match(findQuote('Farmers do have access to cold storage in the district', page)!, /do not have/, 'the real wording is returned for the audit');
  assert.ok(findQuote('Gojra Tehsil … officials said', page));
});

test('private addresses are refused', () => {
  for (const u of ['http://127.0.0.1/', 'http://[::1]/', 'http://192.168.1.1/', 'http://2130706433/', 'http://[::ffff:10.0.0.1]/', 'file:///c:/x', 'http://a.com:8080/', 'http://169.254.169.254/'])
    assert.equal(allowedUrl(u), null, u);
  assert.ok(allowedUrl('https://www.pbs.gov.pk/x'));
  assert.equal(isPublicIp('10.1.1.1'), false);
  assert.equal(isPublicIp('8.8.8.8'), true);
});

test('money needs a source', () => {
  assert.equal(amountInExcerpt('Rs 45,000', 'machine price is Rs. 45000 only'), true);
  assert.equal(amountInExcerpt('Rs 45,000 - 60,000', 'price Rs 45,000'), false);
  assert.equal(amountInExcerpt('cheap', 'cheap'), false);
  assert.equal(withoutMoney('Rent a shop. It costs Rs. 20,000 a month. Paint it.'), 'Rent a shop. Paint it.');
  assert.equal(withoutMoney('Dukan lein. Kharcha 2 lakh hoga. 10 logon se baat karein.'), 'Dukan lein. 10 logon se baat karein.');
});

test('geometry', () => {
  const sq = (x: number, y: number, s: number): Ring[][] => [[[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]];
  const parents = [sq(0, 0, 1), sq(1, 0, 1)].map((polys, i) => ({ id: 'p' + i, polys, box: bbox(polys) }));
  assert.equal(findParent(sq(0.9, 0.2, 0.5), parents), 'p1');
  assert.equal(findParent(sq(5, 0, 0.1), parents), 'p1', 'nearest parent for islands');
  assert.ok(Math.abs(areaKm2(sq(0, 0, 1)) - 12364) < 60);
  const u: Ring[][] = [[[[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3], [0, 0]]]];
  assert.ok(inPolys(centre(u), u));
  assert.equal(tidyName('TOBA TEK SINGH'), 'Toba Tek Singh');
});
