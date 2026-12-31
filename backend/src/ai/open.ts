/** Every service except Anthropic: the OpenAI Responses API, and the /chat/completions format the others share. */
import { Fatal } from './errors.ts';
import { callJson } from './http.ts';
import { findJson, mismatch } from './json.ts';
import { baseUrlOf, providerOf } from './providers.ts';
import { MAX_USES, READ_TOOL, SEARCH_TOOL, useTool } from './tools.ts';
import type { AiSettings, Ask, Session } from './types.ts';

const NOT_CHAT = /embed|whisper|tts|audio|image|moderation|dall-e|sora|realtime|transcri|rerank|guard|ocr|aqa|veo|imagen|speech|lyria|robotics|live|orpheus/i;

/** The models this key can use, newest first when the service says when they were made. */
export async function openModels(ai: AiSettings): Promise<string[]> {
  const prov = providerOf(ai.provider)!, base = baseUrlOf(prov, ai.baseUrl), signal = AbortSignal.timeout(25_000);
  const get = (path: string) => callJson(base + path, { key: ai.key, signal, tries: 1 });
  try {
    // OpenRouter shows its list to everyone, so the key is checked separately.
    if (prov.id === 'openrouter') await get('/key');
    const j = await get(prov.id === 'openrouter' ? '/models?supported_parameters=tools' : '/models');
    const list: any[] = Array.isArray(j) ? j : j.data ?? [];
    return list.filter((m) => m?.id && !(m.shutdown_date && Date.parse(m.shutdown_date) < Date.now()))
      .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
      .map((m) => String(m.id).replace(/^models\//, '')).filter((id) => !NOT_CHAT.test(id));
  } catch (e) { throw e instanceof Fatal ? e : new Fatal('ai-unreachable'); }
}

const shape = (schema: unknown) => `\n\nWhen you are finished, answer with one JSON object and nothing else. It must follow this JSON Schema:\n${JSON.stringify(schema)}`;
const LIMIT_TEXT = 'You have used all searches and page reads. Write the final answer now from what you already read.';

export async function viaOpen(a: Ask, s: Session): Promise<unknown> {
  const style = providerOf(s.ai.provider)!.style === 'responses' ? responses(a, s) : chat(a, s);
  let uses = 0, repairs = 0;
  for (let turn = 0; turn < MAX_USES + 6; turn++) {
    const r = await style.next();
    if (r.calls.length) {
      const results = await Promise.all(r.calls.map(async (c) => ({ id: c.id, text: ++uses > MAX_USES ? LIMIT_TEXT : await useTool(c.name, c.args, a, s) })));
      style.results(results);
      continue;
    }
    const value = findJson(r.text);
    const problem = value === undefined ? 'the answer was not valid JSON' : mismatch(value, a.schema);
    if (!problem) return value;
    if (repairs++ >= 2) throw new Fatal('bad-answers');
    style.say(`Your answer could not be used: ${problem}. Send the complete JSON object again, and nothing else.`);
  }
  throw new Error('The AI did not finish its research');
}

interface Turn { text: string; calls: { id: string; name: string; args: unknown }[] }
interface Style { next(): Promise<Turn>; results(r: { id: string; text: string }[]): void; say(t: string): void }

function chat(a: Ask, s: Session): Style {
  const url = baseUrlOf(providerOf(s.ai.provider)!, s.ai.baseUrl) + '/chat/completions';
  const messages: any[] = [{ role: 'system', content: a.system }, { role: 'user', content: a.prompt + shape(a.schema) }];
  return {
    async next() {
      const j = await callJson(url, { key: s.ai.key, signal: s.signal, tries: s.tries, body: {
        model: s.ai.model, messages, stream: false,
        ...(a.web ? { tools: [SEARCH_TOOL, READ_TOOL].map((f) => ({ type: 'function', function: f })) } : {}),
      } });
      s.onUsage?.({ input: j.usage?.prompt_tokens ?? 0, output: j.usage?.completion_tokens ?? 0, searches: 0 });
      const c = j.choices?.[0];
      if (!c?.message || c.error) throw new Error('The AI service sent an empty answer');
      if (c.finish_reason === 'length') throw new Error('The AI ran out of room for its answer');
      // Sent back exactly as received: DeepSeek and Gemini keep data in extra fields and refuse the next turn without it.
      messages.push(c.message);
      const calls = (c.message.tool_calls ?? []).map((t: any) => ({ id: t.id, name: t.function?.name, args: t.function?.arguments }));
      const text = Array.isArray(c.message.content) ? c.message.content.map((x: any) => x.text ?? '').join('') : c.message.content ?? '';
      return { text, calls };
    },
    results(r) { for (const x of r) messages.push({ role: 'tool', tool_call_id: x.id, content: x.text }); },
    say(t) { messages.push({ role: 'user', content: t }); },
  };
}

function responses(a: Ask, s: Session): Style {
  const url = baseUrlOf(providerOf(s.ai.provider)!, s.ai.baseUrl) + '/responses';
  const input: any[] = [{ role: 'user', content: a.prompt }];
  return {
    async next() {
      const j = await callJson(url, { key: s.ai.key, signal: s.signal, tries: s.tries, body: {
        model: s.ai.model, instructions: a.system, input,
        text: { format: { type: 'json_schema', name: 'answer', strict: true, schema: a.schema } },
        ...(a.web ? { tools: [{ type: 'web_search' }, { type: 'function', ...READ_TOOL, strict: true }] } : {}),
      } });
      if (j.status === 'failed' || j.status === 'incomplete') throw new Error(`The AI stopped early (${j.incomplete_details?.reason ?? j.error?.message ?? j.status})`);
      const out: any[] = j.output ?? [];
      const searched = out.filter((o) => o.type === 'web_search_call' && (o.action?.type ?? 'search') === 'search');
      for (const o of searched) a.onEvent?.('search', String(o.action?.queries?.[0] ?? o.action?.query ?? ''));
      s.onUsage?.({ input: j.usage?.input_tokens ?? 0, output: j.usage?.output_tokens ?? 0, searches: searched.length });
      input.push(...out);
      const text = out.filter((o) => o.type === 'message').flatMap((o) => o.content ?? []).map((c: any) => c.text ?? '').join('');
      return { text, calls: out.filter((o) => o.type === 'function_call').map((o) => ({ id: o.call_id, name: o.name, args: o.arguments })) };
    },
    results(r) { for (const x of r) input.push({ type: 'function_call_output', call_id: x.id, output: x.text }); },
    say(t) { input.push({ role: 'user', content: t }); },
  };
}
