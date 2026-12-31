import type { Layer, Ring, Unit } from './geo.ts';

/**
 * The boundary source gives Azad Jammu and Kashmir one single district, and puts a "Disputed Territory" unit,
 * eight times its size, among its tehsils. Here the source's own tehsils are grouped into the ten districts.
 */
const NAME = 'Azad Jammu and Kashmir';
const DISTRICTS: Record<string, string[]> = {
  Bagh: ['Bagh', 'Dheerkot'], Bhimber: ['Bhimber', 'Barnala', 'Samahni'], 'Hattian Bala': ['Hattian Bala'], Haveli: ['Haveli'],
  Kotli: ['Kotli', 'Nakial', 'Sehnsa'], Mirpur: ['Mirpur', 'Dudyal'], Muzaffarabad: ['Muzaffarabad'], Neelum: ['Athumqam'],
  Poonch: ['Rawalakot', 'Hajeera', 'Abbaspur'], Sudhnoti: ['Pallandari'],
};
/** Usual spellings, where the source has another one. */
const SPELLING: Record<string, string> = { Athumqam: 'Athmuqam', Hajeera: 'Hajira', Dudyal: 'Dadyal', Pallandari: 'Pallandri' };
const idOf = (district: string) => 'AJK-' + district.replace(' ', '-');

/** Joins neighbours into one shape: a border that two of them share is dropped, and the rest is one outline. */
export function join(polys: Ring[][]): Ring[][] {
  const key = (p: Ring[number]) => p.join(), edges = new Map<string, [Ring[number], Ring[number]]>();
  for (const ring of polys.flat()) for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1]!, b = ring[i]!, back = key(b) + ' ' + key(a);
    if (key(a) === key(b)) continue;
    if (!edges.delete(back)) edges.set(key(a) + ' ' + key(b), [a, b]);
  }
  const next = new Map<string, Ring[number][]>();
  for (const [a, b] of edges.values()) next.set(key(a), [...(next.get(key(a)) ?? []), b]);
  const area = (r: Ring) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const rings: Ring[] = [];
  for (const [a] of edges.values()) {
    const ring: Ring = [a];
    for (let at = next.get(key(a))?.pop(); at; at = next.get(key(at))?.pop()) { ring.push(at); if (key(at) === key(a)) break; }
    if (ring.length < 4) continue;
    if (key(ring.at(-1)!) !== key(a)) return polys; // The borders do not meet: keep the pieces as they are.
    rings.push(ring);
  }
  // Outlines run the way the source draws them; a ring that runs the other way is a hole or a sliver between neighbours.
  const way = Math.sign(area(polys[0]?.[0] ?? []));
  const outer = rings.filter((r) => Math.sign(area(r)) === way);
  return outer.length ? outer.map((r) => [r]) : polys;
}

export function fixAjk(level: number, l: Layer, need: (level: number) => Promise<Layer | null>): Promise<Layer> | Layer {
  const old = (u: Unit) => u.name === 'Azad Kashmir';
  const sorted = (units: Unit[]) => ({ ...l, units: units.sort((a, b) => a.name.localeCompare(b.name)) });
  if (level === 1) return sorted(l.units.map((u) => (old(u) ? { ...u, name: NAME } : u)));
  const one = (layer: Layer | null) => layer?.units.find(old);
  if (level === 2) return (async () => {
    const whole = one(l), parts = (await need(3))?.units.filter((u) => u.parent === whole?.id) ?? [];
    const made = Object.entries(DISTRICTS).map(([name, names]) => ({
      id: idOf(name), name, parent: whole?.parent ?? null, polys: join(parts.filter((p) => names.includes(p.name)).flatMap((p) => p.polys)),
    }));
    // If the source changes its tehsils one day, keep what it says.
    return !whole || made.some((d) => !d.polys.length) ? l : sorted([...l.units.filter((u) => u !== whole), ...made]);
  })();
  return (async () => {
    const whole = one(await need(2)), parts = l.units.filter((u) => u.parent === whole?.id);
    if (!whole || Object.values(DISTRICTS).flat().some((n) => !parts.some((p) => p.name === n))) return l;
    return sorted(l.units.flatMap((u) => {
      if (u.parent !== whole.id) return [u];
      const d = Object.keys(DISTRICTS).find((k) => DISTRICTS[k]!.includes(u.name));
      return d ? [{ ...u, name: SPELLING[u.name] ?? u.name, parent: idOf(d) }] : [];
    }));
  })();
}
