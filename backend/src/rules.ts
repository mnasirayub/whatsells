import type { Candidate, Fact, Scope, Strength } from './types.ts';
import { tokens } from './sources.ts';

export const MIN_FACTS = 3;
export const MIN_SITES = 2;
const ORDER: Scope[] = ['locality', 'tehsil', 'district', 'region', 'country'];

export function site(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

/** "Local" means the district or smaller. For a region-wide search it means the region or smaller. */
export function isLocal(f: Fact, chosenLevel: number): boolean {
  return f.kind === 'web' && ORDER.indexOf(f.scope) <= (chosenLevel === 1 ? 3 : 2);
}

export type RuleFailure = 'too-few-facts' | 'one-source' | 'nothing-local';

const pageKey = (url: string) => {
  try { const u = new URL(url); return u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + u.search; } catch { return url; }
};
/** Two facts are the same evidence when they quote largely the same words of the same page. */
export function sameEvidence(a: { url: string; quote: string }, b: { url: string; quote: string }): boolean {
  if (pageKey(a.url) !== pageKey(b.url)) return false;
  const x = new Set(tokens(a.quote).map((t) => t.w)), y = new Set(tokens(b.quote).map((t) => t.w));
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.max(1, Math.min(x.size, y.size)) >= 0.6;
}

/**
 * Facts that show a market. Loan schemes and national datasets fit any town, so they never count,
 * and population-type facts count once at most.
 */
export function marketFacts(used: Fact[]): Fact[] {
  let people = 0;
  const distinct = used.filter((f, i) => !used.slice(0, i).some((g) => sameEvidence(f, g)));
  return distinct.filter((f) => f.kind === 'web' && f.topic !== 'support' && (f.topic !== 'people' || people++ < 1));
}

/** Applies the evidence rules. Unknown and repeated fact IDs do not count. */
export function checkIdea(c: Candidate, facts: Fact[], level: number): { used: Fact[]; failure: RuleFailure | null } {
  const used = facts.filter((f) => c.factIds.includes(f.id));
  const proof = marketFacts(used);
  const failure = proof.length < MIN_FACTS ? 'too-few-facts'
    : new Set(proof.map((f) => site(f.url))).size < MIN_SITES ? 'one-source'
    : !proof.some((f) => isLocal(f, level)) ? 'nothing-local' : null;
  return { used, failure };
}

/** How well supported an idea is. It is not a chance of success. */
export function strength(used: Fact[], level: number, now = new Date().getFullYear()): Strength {
  const web = marketFacts(used);
  const sites = new Set(web.map((f) => site(f.url))).size;
  const local = web.filter((f) => isLocal(f, level)).length;
  const recent = web.filter((f) => f.year !== null && f.year >= now - 3).length;
  const score = Math.round((Math.min(web.reduce((n, f) => n + (f.reader ? 0.5 : 1), 0), 6) / 6) * 35 + (Math.min(sites, 4) / 4) * 25
    + (Math.min(local, 3) / 3) * 25 + (web.length ? recent / web.length : 0) * 15);
  return { score, level: score >= 70 ? 'strong' : score >= 50 ? 'fair' : 'thin', facts: web.length, sites, local, recent };
}

/** Every figure in an amount must appear in the page text it is said to come from. */
export function amountInExcerpt(amount: string, excerpt: string): boolean {
  const nums = (s: string) => tokens(s).map((t) => t.w).filter((w) => /^\p{N}/u.test(w)).map((w) => String(Number(w)));
  const want = nums(amount), have = new Set(nums(excerpt));
  return want.length > 0 && want.every((n) => have.has(n));
}

const MONEY = /(?:\b(?:rs|pkr|inr|usd|eur|gbp|rupees?|dollars?)\b|[₨₹$€£]|روپے|روپیہ)\.?\s*\p{N}|\p{N}[\p{N}.,]*\s*(?:-|to|se|سے)?\s*(?:\b(?:rs|pkr|inr|usd|eur|rupees?|rupay|rupaye|dollars?|lakhs?|lac|crores?|hazaa?r)\b|[₨₹€]|روپے|لاکھ|کروڑ|ہزار)/iu;

/** Removes sentences that state a money figure, because only checked costs may carry one. */
export function withoutMoney(text: string): string {
  return text.split(/(?<=[.!?۔])(?<!\bRs\.)\s+/i).filter((s) => !MONEY.test(s)).join(' ').trim();
}
