import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import express from 'express';
import { DATA } from './data.ts';
import { areaKm2, centre, countries, layer, type Unit } from './geo.ts';
import { checkReady, Fatal, listModels, readSettings, tryOut, type AiSettings } from './ai/index.ts';
import { PROVIDERS } from './ai/providers.ts';
import { run } from './pipeline.ts';
import type { AreaRef, Lang, Report } from './types.ts';

const PORT = Number(process.env.PORT) || 4310;
const DIR = process.env.REPORTS_DIR || join(DATA, 'reports');
const WEB = join(import.meta.dirname, '..', '..', 'frontend', 'dist', 'frontend', 'browser');
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
await mkdir(DIR, { recursive: true });

const live = new Map<string, Report>();
const stops = new Map<string, AbortController>();
const chains = new Map<string, Promise<void>>();
/** Writes one at a time per report, through a temporary file, so a crash cannot leave half a report. */
function save(r: Report): Promise<void> {
  const next = (chains.get(r.id) ?? Promise.resolve()).then(async () => {
    const f = join(DIR, r.id + '.json');
    await writeFile(f + '.tmp', JSON.stringify(r));
    await rename(f + '.tmp', f);
  });
  chains.set(r.id, next.catch(() => {}));
  return next;
}
async function load(id: string): Promise<Report | null> {
  if (!UUID.test(id)) return null;
  const r = live.get(id);
  if (r) return r;
  try {
    const saved = JSON.parse(await readFile(join(DIR, id + '.json'), 'utf8')) as Report;
    // Only this process runs reports, so "running" on disk means the server was stopped.
    if (saved.status === 'running') { saved.status = 'failed'; saved.error = 'interrupted'; }
    return saved;
  } catch { return null; }
}
function start(r: Report, ai: AiSettings): void {
  r.provider = ai.provider; r.model = ai.model;
  const stop = new AbortController();
  stops.set(r.id, stop);
  r.status = 'running'; r.error = null;
  live.set(r.id, r);
  void (async () => {
    try { await run(r, () => save(r), { ai, signal: stop.signal }); r.status = 'done'; }
    catch (e) {
      r.status = 'failed';
      // Only the message is kept, with the key cut out in case a service ever repeats it.
      r.error = [ai.key, ai.searchKey].filter(Boolean).reduce((m, k) => m.replaceAll(k, '[key]'), e instanceof Error ? e.message : String(e)).slice(0, 400);
      console.error(`[${r.id}] ${r.error}`);
    }
    r.finishedAt = new Date().toISOString();
    await save(r).catch((e) => console.error('Could not save the report', e));
    live.delete(r.id);
    stops.delete(r.id);
  })();
}

const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const app = express();
app.disable('x-powered-by');
// This server spends the owner's AI usage, so only pages opened from this machine may use it.
app.use((req, res, next) => {
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return void res.status(403).end();
  if (req.method === 'POST' && !req.is('application/json')) return void res.status(415).end();
  // The page can hold a key, so it runs only its own code and no other site can show it in a frame.
  res.set({ 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  next();
});
app.use(express.json({ limit: '20kb' }));

/** Keys travel in headers, the other settings in the body. */
const settingsOf = (req: express.Request): AiSettings =>
  readSettings(req.body?.ai, (req.get('x-ai-key') ?? '').trim(), (req.get('x-search-key') ?? '').trim());
app.get('/api/config', (_q, res) => {
  res.json({ app: 'whatsells', providers: PROVIDERS.map(({ id, name, search, needsKey, keyUrl, usageUrl, suggested }) => ({ id, name, search, needsKey, keyUrl, usageUrl, suggested })) });
});
app.post('/api/ai/models', async (req, res) => { res.json(await listModels(settingsOf(req))); });
app.post('/api/ai/check', async (req, res) => { await tryOut(settingsOf(req)); res.json({ ok: true }); });

app.get('/api/countries', async (_q, res) => { res.json(await countries()); });
app.get('/api/areas/:iso/:level', async (req, res) => {
  const l = await layer(req.params.iso, Number(req.params.level));
  // Fetch the deeper layers ahead of time, so the next choice opens quickly.
  if (l?.level === 1) layer(req.params.iso, 3).catch(() => {});
  if (!l) return void res.json(null);
  const parent = req.query.parent;
  res.json({ ...l, units: typeof parent === 'string' ? l.units.filter((u) => u.parent === parent) : l.units });
});

app.get('/api/reports', async (_q, res) => {
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.json'));
  const all = (await Promise.all(files.map((f) => load(f.slice(0, -5))))).filter((r) => r !== null);
  res.json(all.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((r) => ({
    id: r.id, createdAt: r.createdAt, status: r.status, country: r.area.country, iso: r.area.iso, path: r.area.path.map((p) => p.name), ids: r.area.path.map((p) => p.id), ideas: r.ideas?.length ?? 0,
  })));
});
app.get('/api/reports/:id', async (req, res) => {
  const r = await load(req.params.id);
  if (!r) return void res.status(404).json({ error: 'not-found' });
  const { raw, ...rest } = r;
  res.json({ ...rest, collected: Object.values(raw).reduce((n, f) => n + f.length, 0), topicsDone: Object.keys(raw) });
});

app.post('/api/reports', async (req, res) => {
  const b = req.body ?? {};
  const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 300) : '');
  const country = (await countries()).find((c) => c.iso === b.iso);
  if (!country) return void res.status(400).json({ error: 'choose-area' });
  if (live.size) return void res.status(409).json({ error: 'busy', id: [...live.keys()][0] });
  const ai = settingsOf(req);
  await checkReady(ai);
  const path: AreaRef[] = [];
  let unit: Unit | undefined;
  for (const [i, id] of [b.region, b.district, b.tehsil].entries()) {
    if (!id) break;
    const u = (await layer(country.iso, i + 1))?.units.find((x) => x.id === id);
    if (!u || (unit && u.parent !== unit.id)) return void res.status(400).json({ error: 'choose-area' });
    unit = u;
    path.push({ level: i + 1, id: u.id, name: u.name });
  }
  if (!unit) return void res.status(400).json({ error: 'choose-area' });
  const [lon, lat] = centre(unit.polys);
  const lang: Lang = b.lang === 'ur' || b.lang === 'ur-Latn' ? b.lang : 'en';
  const r: Report = {
    id: randomUUID(), createdAt: new Date().toISOString(), finishedAt: null, status: 'running', stage: 'data', error: null, model: ai.model,
    input: { iso: country.iso, region: b.region, district: b.district, tehsil: b.tehsil, locality: text(b.locality), budget: text(b.budget), skills: text(b.skills), lang },
    area: { iso: country.iso, country: country.name, path, lat, lon, areaKm2: areaKm2(unit.polys) },
    data: null, raw: {}, facts: null, failed: [], candidates: null, dropped: [], ideas: null, log: [],
  };
  if (live.size) return void res.status(409).json({ error: 'busy', id: [...live.keys()][0] });
  start(r, ai);
  res.status(201).json({ id: r.id });
});
app.post('/api/reports/:id/resume', async (req, res) => {
  const r = await load(req.params.id);
  if (!r) return void res.status(404).json({ error: 'not-found' });
  if (r.status === 'running') return void res.json({ id: r.id });
  if (live.size) return void res.status(409).json({ error: 'busy', id: [...live.keys()][0] });
  if (r.status === 'failed') {
    const ai = settingsOf(req);
    await checkReady(ai);
    if (live.size) return void res.status(409).json({ error: 'busy', id: [...live.keys()][0] });
    // Stopped for lack of evidence: only new research can change the outcome.
    if (r.error === 'not-enough-evidence') { r.raw = {}; r.facts = null; }
    if (r.error === 'no-idea-passed') { r.candidates = null; r.ideas = null; }
    start(r, ai);
  }
  res.json({ id: r.id });
});
app.post('/api/reports/:id/stop', (req, res) => {
  stops.get(req.params.id)?.abort();
  res.json({ id: req.params.id });
});
app.use('/api', (_q, res) => { res.status(404).json({ error: 'not-found' }); });

if (existsSync(WEB)) {
  app.use(express.static(WEB));
  app.get('/{*any}', (_q, res) => { res.sendFile(join(WEB, 'index.html')); });
}
app.use((e: any, _q: express.Request, res: express.Response, _n: express.NextFunction) => {
  if (e instanceof Fatal) return void res.status(400).json({ error: e.message });
  if (!(e.status < 500)) console.error(e instanceof Error ? e.message : e);
  res.status(e.status < 500 ? e.status : 502).json({ error: 'server' });
});
await new Promise<void>((ok) => app.listen(PORT, '127.0.0.1', (e?: Error) => {
  if (!e) { console.log(`WhatSells is running at http://localhost:${PORT}`); return ok(); }
  console.error((e as NodeJS.ErrnoException).code === 'EADDRINUSE'
    ? `Port ${PORT} is used by another program. Choose another one, for example --port ${PORT + 1}`
    : `Could not start: ${e.message}`);
  process.exit(1);
}));
