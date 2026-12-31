/** Trying again will not help (key refused, no credit, stopped by the user). The message is a code the app translates. */
export class Fatal extends Error {}

/** Explains a failed HTTP answer from an AI service, or returns null when it may be temporary. */
export function httpProblem(status: number, body: string): string | null {
  if (status === 401 || /api[ _-]?key[^"]{0,20}(not valid|invalid)|valid API key|invalid[ _]api[ _]key|API_KEY_INVALID/i.test(body)) return 'key-rejected';
  // Groq and Google mention billing in ordinary speed limits, which pass after a wait.
  if (status === 402 || /insufficient[_ ](quota|balance|credit|funds)|credit balance/i.test(body) || (status !== 429 && /billing/i.test(body))) return 'no-credit';
  if (/(tool|function)[^"]{0,60}(not support|unsupported)|(not support|unsupported)[^"]{0,60}(tool|function)|no endpoints found that support tool/i.test(body)) return 'no-tools';
  if (status === 413 || /context[_ ]length|maximum context|too many tokens|prompt is too long/i.test(body)) return 'too-small';
  if (status === 403 || status === 404) return 'no-model';
  return null;
}
