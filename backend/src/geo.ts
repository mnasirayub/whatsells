import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA } from './data.ts';
import { fixAjk } from './ajk.ts';

const CACHE = join(DATA, 'geo');
const API = 'https://www.geoboundaries.org/api/current/gbOpen';

export type Ring = [number, number][];
export interface Unit {
  id: string; name: string; parent: string | null;
  /** [polygon][ring][point] in lon/lat */
  polys: Ring[][];
}
export interface Layer { level: number; label: string; year: string; source: string; units: Unit[] }

async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  if (!r.ok) throw Object.assign(new Error(`${url} answered ${r.status}`), { status: r.status });
  return r.json();
}

const inflight = new Map<string, Promise<any>>();
async function cached<T>(name: string, make: () => Promise<T>): Promise<T> {
  const running = inflight.get(name);
  if (running) return running;
  const p = (async () => {
    const file = join(CACHE, name + '.json');
    try { return JSON.parse(await readFile(file, 'utf8')) as T; } catch { /* not cached yet */ }
    const value = await make();
    await mkdir(CACHE, { recursive: true });
    await writeFile(file, JSON.stringify(value));
    return value;
  })();
  inflight.set(name, p);
  p.catch(() => inflight.delete(name));
  return p;
}

export function countries(): Promise<{ iso: string; name: string }[]> {
  return cached('countries', async () => {
    const all = await getJson(`${API}/ALL/ADM0/`);
    return all
      .map((c: any) => ({ iso: c.boundaryISO as string, name: c.boundaryName as string }))
      .sort((a: any, b: any) => a.name.localeCompare(b.name));
  });
}

export function inRing([x, y]: [number, number], ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function inPolys(p: [number, number], polys: Ring[][]): boolean {
  return polys.some(([outer, ...holes]) => !!outer && inRing(p, outer) && !holes.some((h) => inRing(p, h)));
}
export function bbox(polys: Ring[][]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const poly of polys) for (const [x, y] of poly[0] ?? []) {
    if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y;
  }
  return [a, b, c, d];
}
/** A grid of points inside the shape, used to decide which parent it mostly lies in. */
export function samplePoints(polys: Ring[][], n = 7): [number, number][] {
  const [a, b, c, d] = bbox(polys);
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const p: [number, number] = [a + ((i + 0.5) * (c - a)) / n, b + ((j + 0.5) * (d - b)) / n];
    if (inPolys(p, polys)) out.push(p);
  }
  return out.length ? out : [polys[0]?.[0]?.[0] ?? [0, 0]];
}
export function centre(polys: Ring[][]): [number, number] {
  const pts = samplePoints(polys, 15);
  const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  // The closest inside point to the average, so the result is never outside a curved shape.
  return pts.reduce((best, p) =>
    Math.hypot(p[0] - mx, p[1] - my) < Math.hypot(best[0] - mx, best[1] - my) ? p : best);
}
export function areaKm2(polys: Ring[][]): number {
  const rad = Math.PI / 180, R = 6371.0088;
  const ringArea = (r: Ring) => {
    let s = 0;
    for (let i = 0; i < r.length; i++) {
      const [x1, y1] = r[i]!, [x2, y2] = r[(i + 1) % r.length]!;
      s += (x2 - x1) * rad * (2 + Math.sin(y1 * rad) + Math.sin(y2 * rad));
    }
    return Math.abs((s * R * R) / 2);
  };
  return polys.reduce((sum, [o, ...h]) => sum + (o ? ringArea(o) : 0) - h.reduce((x, r) => x + ringArea(r), 0), 0);
}

export function findParent(polys: Ring[][], parents: { id: string; polys: Ring[][]; box: number[] }[]): string | null {
  const votes = new Map<string, number>();
  const pts = samplePoints(polys);
  for (const p of pts) for (const u of parents) {
    const [a, b, c, d] = u.box as [number, number, number, number];
    if (p[0] < a || p[0] > c || p[1] < b || p[1] > d) continue;
    if (inPolys(p, u.polys)) { votes.set(u.id, (votes.get(u.id) ?? 0) + 1); break; }
  }
  if (votes.size) return [...votes].sort((x, y) => y[1] - x[1])[0]![0];
  // Small islands and coast slivers: fall back to the nearest parent.
  let best: string | null = null, min = Infinity;
  for (const u of parents) for (const poly of u.polys) for (const q of poly[0] ?? []) {
    const dist = Math.hypot(q[0] - pts[0]![0], q[1] - pts[0]![1]);
    if (dist < min) { min = dist; best = u.id; }
  }
  return best;
}

export function tidyName(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s\-(./])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : t;
}

/** Administrative layer 1 to 3 of a country, or null when no boundary data is published for it. */
export async function layer(iso: string, level: number): Promise<Layer | null> {
  const l = await published(iso, level);
  return l && iso === 'PAK' ? fixAjk(level, l, (n) => published(iso, n)) : l;
}
/** The layer exactly as its source gives it. */
async function published(iso: string, level: number): Promise<Layer | null> {
  if (!/^[A-Z]{3}$/.test(iso) || ![1, 2, 3].includes(level)) return null;
  return cached<Layer | null>(`${iso}-${level}`, async () => {
    let meta: any;
    try { meta = await getJson(`${API}/${iso}/ADM${level}/`); }
    catch (e: any) { if (e.status === 404) return null; throw e; }
    const gj = await getJson(meta.simplifiedGeometryGeoJSON);
    const round = (p: number[]): [number, number] => [Math.round(p[0]! * 1e4) / 1e4, Math.round(p[1]! * 1e4) / 1e4];
    const units: Unit[] = gj.features.filter((f: any) => f.geometry && f.properties.shapeName).map((f: any) => {
      const mp = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      return {
        id: f.properties.shapeID, name: tidyName(f.properties.shapeName), parent: null,
        polys: mp.map((poly: number[][][]) => poly.map((r) => r.map(round))),
      };
    });
    if (level > 1) {
      const up = await published(iso, level - 1);
      const parents = (up?.units ?? []).map((u) => ({ id: u.id, polys: u.polys, box: bbox(u.polys) }));
      for (const u of units) u.parent = findParent(u.polys, parents);
    }
    units.sort((a, b) => a.name.localeCompare(b.name));
    return { level, label: meta.boundaryCanonical || '', year: String(meta.boundaryYearRepresented ?? ''), source: meta.boundarySource || '', units };
  });
}
