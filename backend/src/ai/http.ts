import { Agent, fetch } from 'undici';
import { Fatal, httpProblem } from './errors.ts';

// Reasoning models can stay silent for minutes before they answer.
const patient = new Agent({ headersTimeout: 14 * 60_000, bodyTimeout: 14 * 60_000 });
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, no) => {
  const stop = () => { clearTimeout(t); no(signal.reason); };
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});

/** One JSON request. Waits and retries when a service is busy; turns lasting problems into a Fatal code. */
export async function callJson(url: string, o: { key: string; body?: unknown; signal: AbortSignal; headers?: Record<string, string>; tries?: number }): Promise<any> {
  const tries = o.tries ?? 5;
  for (let n = 1; ; n++) {
    let status = 0, text = '', wait = 0;
    try {
      o.signal.throwIfAborted();
      const r = await fetch(url, {
        method: o.body === undefined ? 'GET' : 'POST', dispatcher: patient, signal: o.signal, redirect: 'error',
        headers: { 'Content-Type': 'application/json', ...(o.key ? { Authorization: `Bearer ${o.key}` } : {}), ...o.headers },
        ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
      });
      status = r.status;
      wait = Number(r.headers.get('retry-after')) * 1000 || 0;
      text = await r.text();
      wait ||= Number(/"retryDelay":\s*"(\d+)/.exec(text)?.[1] ?? 0) * 1000;
    } catch (e) {
      if (o.signal.aborted) throw e;
      if (n >= tries) throw new Fatal('ai-unreachable');
      await sleep(1000 * 2 ** n, o.signal);
      continue;
    }
    let j: any = null;
    try { j = JSON.parse(text); } catch { /* handled below */ }
    // Some services answer 200 and put the error in the body.
    const inner = j && !Array.isArray(j) && j.error ? j.error : null;
    if (status < 400 && j && !inner) return j;
    if (status < 400 && inner) status = Number(inner.code) || 502;
    const problem = httpProblem(status, text);
    if (problem) throw new Fatal(problem);
    const temporary = status === 408 || status === 429 || status >= 500 || status < 400;
    if (!temporary) throw new Error(`The AI service refused the request (${status}): ${String(inner?.message ?? text).slice(0, 200)}`);
    if (n >= tries || wait > 90_000) throw status === 429 ? new Fatal('rate-limit') : new Error(`The AI service failed (${status})`);
    await sleep(wait || Math.min(30_000, 1500 * 2 ** n), o.signal);
  }
}
