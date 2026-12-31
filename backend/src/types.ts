export type Lang = 'en' | 'ur-Latn' | 'ur';
export type Scope = 'locality' | 'tehsil' | 'district' | 'region' | 'country';

export interface AreaRef { level: number; id: string; name: string }
export interface Area {
  iso: string;
  country: string;
  /** Chosen units from region downwards. The last one is the area being researched. */
  path: AreaRef[];
  lat: number;
  lon: number;
  areaKm2: number;
}

export interface ReportInput {
  iso: string; region?: string; district?: string; tehsil?: string;
  locality: string; budget: string; skills: string; lang: Lang;
}

export interface Fact {
  id: string;
  kind: 'web' | 'data';
  topic: string;
  claim: string;
  scope: Scope;
  year: number | null;
  url: string;
  quote: string;
  /** Text taken by the server from the page itself, not from the AI. */
  excerpt: string;
  /** The page's title area and the text around the quote, so the audit can see which place it is about. */
  context?: string;
  archived?: boolean;
  /** The site blocks our server, so a second AI reader confirmed it instead of code reading the page. */
  reader?: boolean;
}

export interface RawFact { claim: string; scope: Scope; year: number | null; url: string; quote: string }
export interface FailedFact { claim: string; url: string; reason: 'unreachable' | 'quote-missing' | 'claim-unsupported' }

export interface Candidate {
  title: string; oneLiner: string; whyHere: string; customers: string; competition: string;
  factIds: string[]; unknowns: string[];
}

export interface Sourced { url: string; excerpt: string; verified: boolean; reader?: boolean }
export interface Cost extends Sourced { item: string; amount: string; note: string }
export interface Named extends Sourced { name: string; detail: string }
export interface Guide {
  smallestStart: string;
  groundChecks: { check: string; how: string; goSign: string; stopSign: string }[];
  steps: { title: string; detail: string; when: string }[];
  costs: Cost[]; licences: Named[]; support: Named[];
  firstCustomers: string[]; risks: string[];
}

export interface Strength {
  score: number; level: 'strong' | 'fair' | 'thin';
  facts: number; sites: number; local: number; recent: number;
}
export interface Idea extends Candidate { verdict: string; strength: Strength; guide: Guide | null }

export interface Indicator { code: string; value: number; year: number; url: string }
export interface AreaData {
  indicators: Indicator[];
  climate: { temp: number[]; rain: number[]; annualRainMm: number; url: string } | null;
  mapped: { counts: { tag: string; n: number }[]; total: number; url: string } | null;
  gaps: string[];
}

export type Stage = 'data' | 'research' | 'check' | 'ideas' | 'sceptic' | 'guides' | 'done';
export interface LogEntry { t: number; k: 'search' | 'read' | 'ok' | 'bad' | 'note'; v: string }

export interface Report {
  id: string; createdAt: string; finishedAt: string | null;
  status: 'running' | 'done' | 'failed'; stage: Stage; error: string | null;
  input: ReportInput; area: Area; provider?: string; model: string;
  data: AreaData | null;
  raw: Record<string, RawFact[]>;
  facts: Fact[] | null; failed: FailedFact[];
  candidates: Candidate[] | null;
  dropped: { title: string; reason: string }[];
  ideas: Idea[] | null;
  log: LogEntry[];
  /** What the user's key was charged for. Absent in older reports. */
  usage?: { input: number; output: number; searches: number };
}
