import Anthropic from '@anthropic-ai/sdk';
import { Fatal } from './errors.ts';
import { EFFORT, type Ask, type Session } from './types.ts';

function clientFor(key: string): Anthropic {
  // With a key passed in, the SDK ignores any key or sign-in on this computer. Only the user's key is used.
  return new Anthropic({ apiKey: key, maxRetries: 4 });
}

/** Turns an API error into a code the app can explain, or null when it may be temporary. */
function problemOf(e: unknown): string | null {
  if (e instanceof Anthropic.AuthenticationError) return 'key-rejected';
  if (e instanceof Anthropic.APIError && /credit balance|billing/i.test(e.message)) return 'no-credit';
  if (e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.NotFoundError) return 'no-model';
  if (e instanceof Anthropic.RateLimitError) return 'rate-limit';
  return null;
}

/** Models without the web tools or the thinking mode used here. */
const TOO_OLD = /^claude-(\d|instant|(opus|sonnet|haiku)-4-(\d{8}|[0-5])(-|$))/;
/** Models that may hand a declined request to another model. */
const FALLBACK = /fable-5-|opus-5|sonnet-5-[5-9]/;

/** Free: only reads the list of models this key may use. */
export async function anthropicModels(key: string): Promise<string[]> {
  try {
    const out: string[] = [];
    for await (const m of clientFor(key).models.list({ limit: 100 }, { timeout: 20_000, maxRetries: 1 })) if (!TOO_OLD.test(m.id)) out.push(m.id);
    return out;
  } catch (e) { throw new Fatal(problemOf(e) ?? 'ai-unreachable'); }
}

export async function viaAnthropic(a: Ask, s: Session): Promise<unknown> {
  const client = clientFor(s.ai.key);
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: a.prompt }];
  let container: string | undefined;
  try {
    for (let turn = 0; turn < 8; turn++) {
      const stream = client.beta.messages.stream({
        model: s.ai.model, max_tokens: 64_000, system: a.system, messages,
        thinking: { type: 'adaptive' },
        output_config: { effort: EFFORT, format: { type: 'json_schema', schema: a.schema } },
        ...(FALLBACK.test(s.ai.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        ...(container ? { container } : {}),
        ...(a.web ? { tools: [
          { type: 'web_search_20260318', name: 'web_search', max_uses: 12 },
          { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 12, max_content_tokens: 30_000 },
        ] } : {}),
      }, { signal: s.signal });
      const m = await stream.finalMessage();
      const u = m.usage;
      s.onUsage?.({
        input: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
        output: u.output_tokens, searches: u.server_tool_use?.web_search_requests ?? 0,
      });
      container = m.container?.id ?? container;
      for (const b of m.content) if (b.type === 'server_tool_use') {
        const i = b.input as { query?: string; url?: string };
        if (b.name === 'web_search') a.onEvent?.('search', i.query ?? '');
        if (b.name === 'web_fetch') a.onEvent?.('read', i.url ?? '');
      }
      if (m.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: m.content }); continue; }
      if (m.stop_reason !== 'end_turn') throw new Error(`The AI stopped early (${m.stop_reason})`);
      return JSON.parse(m.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
    }
  } catch (e) {
    const problem = problemOf(e);
    if (problem) throw new Fatal(problem);
    throw e;
  }
  throw new Error('The AI did not finish its research');
}
