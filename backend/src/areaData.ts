import type { Area, AreaData, Fact, Indicator } from './types.ts';
import { bbox, type Ring } from './geo.ts';

const UA = { 'User-Agent': 'WhatSells/1.0' };
const INDICATORS: Record<string, string> = {
  'NY.GDP.PCAP.CD': 'GDP per person (current US$)',
  'FP.CPI.TOTL.ZG': 'consumer price inflation (% a year)',
  'SL.UEM.TOTL.ZS': 'unemployment (% of labour force, ILO estimate)',
  'NV.AGR.TOTL.ZS': 'agriculture (% of GDP)',
  'BX.TRF.PWKR.DT.GD.ZS': 'personal remittances received (% of GDP)',
  'IT.NET.USER.ZS': 'people using the internet (% of population)',
  'SP.URB.TOTL.IN.ZS': 'urban population (% of total)',
};

async function indicators(iso: string): Promise<Indicator[]> {
  const got = await Promise.all(Object.keys(INDICATORS).map(async (code) => {
    try {
      const r = await fetch(`https://api.worldbank.org/v2/country/${iso}/indicator/${code}?format=json&mrnev=1`, { signal: AbortSignal.timeout(30_000) });
      const row = ((await r.json()) as any)?.[1]?.[0];
      return row && typeof row.value === 'number'
        ? { code, value: row.value, year: Number(row.date), url: `https://data.worldbank.org/indicator/${code}?locations=${row.country.id}` } : null;
    } catch { return null; }
  }));
  return got.filter((x) => x !== null);
}

async function climate(area: Area): Promise<AreaData['climate']> {
  const url = `https://power.larc.nasa.gov/api/temporal/climatology/point?parameters=T2M,PRECTOTCORR&community=AG&longitude=${area.lon.toFixed(3)}&latitude=${area.lat.toFixed(3)}&format=JSON`;
  const r = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  const p = ((await r.json()) as any).properties.parameter;
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const days = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const temp = months.map((m) => p.T2M[m] as number);
  const rain = months.map((m, i) => Math.round(p.PRECTOTCORR[m] * days[i]!));
  if ([...temp, ...rain].some((n) => !Number.isFinite(n) || n < -200)) return null;
  return { temp, rain, annualRainMm: rain.reduce((a, b) => a + b, 0), url };
}

/** Largest outer ring, thinned so the query stays small. */
export function queryRing(polys: Ring[][], max = 120): Ring {
  const ring = polys.map((p) => p[0]!).sort((a, b) => b.length - a.length)[0]!;
  const step = Math.ceil(ring.length / max);
  return ring.filter((_, i) => i % step === 0);
}

async function mapped(area: Area, polys: Ring[][]): Promise<AreaData['mapped']> {
  const poly = queryRing(polys).map(([x, y]) => `${y} ${x}`).join(' ');
  const q = `[out:json][timeout:60];nwr[~"^(shop|amenity|craft|industrial|healthcare|tourism)$"~"."](poly:"${poly}");out tags 40000;`;
  let last: unknown;
  for (const host of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']) {
    try {
      const r = await fetch(host, { method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(75_000) });
      if (!r.ok) throw new Error(`OpenStreetMap answered ${r.status}`);
      const els = ((await r.json()) as any).elements as { tags?: Record<string, string> }[];
      const n = new Map<string, number>();
      for (const { tags = {} } of els) for (const k of ['shop', 'amenity', 'craft', 'industrial', 'healthcare', 'tourism']) {
        const v = tags[k];
        if (!v || v === 'yes' || ['bench', 'parking', 'waste_basket', 'grave_yard', 'shelter', 'place_of_worship', 'information'].includes(v)) continue;
        n.set(v, (n.get(v) ?? 0) + 1);
        break;
      }
      const counts = [...n].map(([tag, c]) => ({ tag: tag.replaceAll('_', ' '), n: c })).sort((a, b) => b.n - a.n);
      return { counts: counts.slice(0, 40), total: counts.reduce((s, c) => s + c.n, 0), url: `https://www.openstreetmap.org/#map=11/${area.lat.toFixed(4)}/${area.lon.toFixed(4)}` };
    } catch (e) { last = e; }
  }
  throw last;
}

export async function collectAreaData(area: Area, polys: Ring[][]): Promise<AreaData> {
  const gaps: string[] = [];
  const [a, b, c, d] = bbox(polys);
  const small = area.areaKm2 < 40_000 && c - a < 6 && d - b < 6;
  const [ind, cli, map] = await Promise.all([
    indicators(area.iso),
    climate(area).catch(() => null),
    small ? mapped(area, polys).catch(() => null) : null,
  ]);
  if (!ind.length) gaps.push('economy');
  if (!cli) gaps.push('climate');
  if (!map) gaps.push(small ? 'map' : 'map-too-large');
  return { indicators: ind, climate: cli, mapped: map, gaps };
}

export function dataFacts(d: AreaData, area: Area): Fact[] {
  const base = { kind: 'data' as const, quote: '' };
  const out: Omit<Fact, 'id'>[] = d.indicators.map((i) => ({
    ...base, topic: 'economy', scope: 'country' as const, year: i.year, url: i.url,
    claim: `${area.country}: ${INDICATORS[i.code]} was ${Math.round(i.value * 100) / 100} in ${i.year}.`,
    excerpt: 'World Bank open data',
  }));
  const scope = (['region', 'district', 'tehsil'] as const)[(area.path.at(-1)?.level ?? 1) - 1]!;
  if (d.climate) out.push({
    ...base, topic: 'climate', scope, year: null, url: d.climate.url, excerpt: 'NASA POWER climatology',
    claim: `Monthly average temperature Jan-Dec (°C): ${d.climate.temp.join(', ')}. Monthly rain Jan-Dec (mm): ${d.climate.rain.join(', ')}. About ${d.climate.annualRainMm} mm a year.`,
  });
  if (d.mapped?.total) out.push({
    ...base, topic: 'map', scope, year: null, url: d.mapped.url, excerpt: 'OpenStreetMap contributors',
    claim: `Places volunteers have mapped here (INCOMPLETE; a low or missing count does NOT show that a business is absent): ${d.mapped.counts.map((c) => `${c.tag} ${c.n}`).join(', ')}.`,
  });
  return out.map((f, i) => ({ ...f, id: `D${i + 1}` }));
}
