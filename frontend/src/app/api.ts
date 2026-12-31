export type Ring = [number, number][];
export interface Unit { id: string; name: string; parent: string | null; polys: Ring[][] }
export interface Layer { level: number; label: string; year: string; source: string; units: Unit[] }
export interface Country { iso: string; name: string }
export interface Fact { id: string; kind: 'web' | 'data'; topic: string; claim: string; scope: string; year: number | null; url: string; excerpt: string; archived?: boolean; reader?: boolean }
interface Sourced { url: string; excerpt: string; verified: boolean; reader?: boolean }
export interface Named extends Sourced { name: string; detail: string }
export interface Guide {
  smallestStart: string; groundChecks: { check: string; how: string; goSign: string; stopSign: string }[];
  steps: { title: string; detail: string; when: string }[]; costs: (Sourced & { item: string; amount: string; note: string })[];
  licences: Named[]; support: Named[]; firstCustomers: string[]; risks: string[];
}
export interface Idea {
  title: string; oneLiner: string; whyHere: string; customers: string; competition: string; factIds: string[]; unknowns: string[]; verdict: string;
  strength: { level: string; facts: number; sites: number; local: number }; guide: Guide | null;
}
export interface Report {
  id: string; createdAt: string; status: 'running' | 'done' | 'failed'; stage: string; error: string | null; provider?: string; model: string;
  area: { iso: string; country: string; path: { level: number; id: string; name: string }[]; areaKm2: number };
  data: {
    indicators: { code: string; value: number; year: number; url: string }[];
    climate: { temp: number[]; rain: number[]; annualRainMm: number; url: string } | null;
    mapped: { counts: { tag: string; n: number }[]; total: number; url: string } | null; gaps: string[];
  } | null;
  facts: Fact[] | null; failed: { claim: string; url: string; reason: string }[]; dropped: { title: string; reason: string }[];
  ideas: Idea[] | null; log: { t: number; k: string; v: string }[]; collected: number; topicsDone: string[]; usage?: { input: number; output: number; searches: number };
}
/** The service the user chose, with their own keys. */
export interface AiSettings { provider: string; model: string; key: string; baseUrl: string; searchKey: string }
export interface Provider { id: string; name: string; search: 'own' | 'either' | 'tavily'; needsKey: boolean; keyUrl: string; usageUrl: string; suggested?: string }
export interface Summary { id: string; createdAt: string; status: string; country: string; iso: string; path: string[]; ids: string[]; ideas: number }

export class ApiError extends Error { constructor(readonly code: string, readonly id?: string) { super(code); } }
async function call<T>(path: string, body?: object, ai?: AiSettings | null): Promise<T> {
  // Keys go in headers, so they never sit next to the data that is saved.
  const keys = { ...(ai?.key ? { 'X-AI-Key': ai.key } : {}), ...(ai?.searchKey ? { 'X-Search-Key': ai.searchKey } : {}) };
  const full = ai ? { ...body, ai: { provider: ai.provider, model: ai.model, baseUrl: ai.baseUrl } } : body;
  const r = await fetch('/api' + path, full === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', ...keys }, body: JSON.stringify(full) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(j.error ?? 'server', j.id);
  return j as T;
}
export const api = {
  countries: () => call<Country[]>('/countries'),
  areas: (iso: string, level: number, parent?: string) => call<Layer | null>(`/areas/${iso}/${level}${parent ? '?parent=' + parent : ''}`),
  reports: () => call<Summary[]>('/reports'),
  report: (id: string) => call<Report>('/reports/' + id),
  config: () => call<{ providers: Provider[] }>('/config'),
  models: (ai: AiSettings) => call<string[]>('/ai/models', {}, ai),
  checkAi: (ai: AiSettings) => call<{ ok: true }>('/ai/check', {}, ai),
  create: (b: object, ai: AiSettings | null) => call<{ id: string }>('/reports', b, ai),
  resume: (id: string, ai: AiSettings | null) => call<{ id: string }>(`/reports/${id}/resume`, {}, ai),
  stop: (id: string) => call<{ id: string }>(`/reports/${id}/stop`, {}),
};
export const site = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
