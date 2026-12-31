import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixAjk, join } from '../src/ajk.ts';
import type { Layer, Unit } from '../src/geo.ts';

const TEHSILS = ['Abbaspur', 'Athumqam', 'Bagh', 'Barnala', 'Bhimber', 'Dheerkot', 'Disputed Territory', 'Dudyal', 'Hajeera', 'Hattian Bala', 'Haveli', 'Kotli', 'Mirpur', 'Muzaffarabad', 'Nakial', 'Pallandari', 'Rawalakot', 'Samahni', 'Sehnsa'];
const unit = (id: string, name: string, parent: string | null): Unit => ({ id, name, parent, polys: [[[[0, 0], [1, 0], [1, 1]]]] });
const make = (names: string[]) => {
  const of = (level: number, units: Unit[]): Layer => ({ level, label: '', year: '', source: '', units });
  const all: Record<number, Layer> = {
    1: of(1, [unit('r', 'Azad Kashmir', null), unit('p', 'Punjab', null)]),
    2: of(2, [unit('d', 'Azad Kashmir', 'r'), unit('l', 'Lahore', 'p')]),
    3: of(3, [...names.map((n) => unit('t-' + n, n, 'd')), unit('x', 'Mirpur', 'l')]),
  };
  return (n: number) => fixAjk(n, all[n]!, async (k) => all[k]!);
};

test('AJK gets its ten districts, and each has its own tehsils', async () => {
  const at = make(TEHSILS);
  assert.ok((await at(1)).units.some((u) => u.name === 'Azad Jammu and Kashmir'));
  const districts = (await at(2)).units.filter((u) => u.parent === 'r');
  assert.equal(districts.length, 10);
  const tehsils = (await at(3)).units;
  assert.deepEqual(tehsils.filter((u) => u.parent === 'AJK-Poonch').map((u) => u.name), ['Abbaspur', 'Hajira', 'Rawalakot']);
  assert.equal(tehsils.length, 19);
  assert.ok(districts.every((d) => tehsils.some((u) => u.parent === d.id)));
  assert.ok(!tehsils.some((u) => u.name === 'Disputed Territory'));
  assert.equal(tehsils.find((u) => u.id === 'x')!.parent, 'l');
});
test('if the source changes its tehsils, both layers stay as published', async () => {
  const at = make(['Kotli']);
  assert.ok((await at(2)).units.some((u) => u.id === 'd'));
  assert.equal((await at(3)).units.find((u) => u.name === 'Kotli')!.parent, 'd');
});

test('neighbours become one outline without the border between them', () => {
  const left: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]], right: [number, number][] = [[1, 0], [2, 0], [2, 1], [1, 1], [1, 0]];
  const joined = join([[left], [right]]);
  assert.equal(joined.length, 1);
  assert.equal(joined[0]![0]!.length, 7);
  const apart = join([[left], [right.map(([x, y]): [number, number] => [x + 5, y])]]);
  assert.equal(apart.length, 2);
});
