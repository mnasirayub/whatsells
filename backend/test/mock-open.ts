/**
 * A stand-in for the other AI services: /chat/completions, OpenAI /responses, Gemini /interactions and Tavily /search.
 * Keys: *good works, *empty has no credit, *notools has models without tools, *nosearch has no Google Search. Others are refused.
 */
import { createServer, type Server } from 'node:http';

export interface OpenSeen { method: string; path: string; key: string; body: any }
/** What the pretend model does with a request. `turn` counts the model's earlier turns in this conversation. */
export type Reply = (q: { schema: any; prompt: string; turn: number; web: boolean; body: any }) => { json?: unknown; text?: string; calls?: { name: string; args: unknown }[] };

export function mockOpen(reply: Reply, delay = 0): { server: Server; seen: OpenSeen[] } {
  const seen: OpenSeen[] = [];
  let ids = 0;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null, path = new URL(req.url!, 'http://x').pathname;
    const key = String(req.headers['x-goog-api-key'] ?? req.headers.authorization?.replace(/^Bearer /, '') ?? '');
    seen.push({ method: req.method!, path, key, body });
    const send = (status: number, j: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    const fail = (status: number, message: string) => send(status, { error: { code: status, message } });
    // Like the real OpenRouter, the list of models is open to everyone.
    if (path.endsWith('/models') && body === null && path.startsWith('/openrouter')) return send(200, { data: [{ id: 'maker/model-a', created: 5 }] });
    if (!/(good|empty|notools|nosearch)$/.test(key) && !path.startsWith('/local')) return fail(401, 'Invalid API Key');
    if (req.method === 'GET') return send(200, { object: 'list', data: [{ id: 'mock-old', created: 1 }, { id: 'models/mock-new', created: 9 }, { id: 'mock-embedding', created: 10 }] });
    if (path.endsWith('/search')) return key.endsWith('empty') ? fail(432, 'Plan Limit exceeded') : send(200, { results: [{ title: 'Example', url: 'https://example.com/', content: 'Example text' }] });
    if (key.endsWith('empty')) return fail(402, 'Insufficient Balance');
    if (path.endsWith('/interactions')) return key.endsWith('nosearch') ? fail(429, 'RESOURCE_EXHAUSTED')
      : send(200, { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Found one page.', annotations: [{ type: 'url_citation', url: 'https://example.com/', title: 'Example' }] }] }] });
    if (key.endsWith('notools') && body.tools) return fail(400, 'This model does not support tools');
    await new Promise((r) => setTimeout(r, delay));
    if (res.destroyed) return;
    if (path.endsWith('/responses')) {
      if (body.tools?.[0]?.type === 'openrouter:web_search') return send(200, { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Found.', annotations: [{ type: 'url_citation', url: 'https://example.com/', title: 'Example' }] }] }] });
      const turn = body.input.filter((i: any) => i.type === 'function_call' || i.type === 'message').length;
      const a = reply({ schema: body.text.format.schema, prompt: body.input[0].content, turn, web: !!body.tools, body });
      return send(200, {
        status: 'completed', usage: { input_tokens: 1000, output_tokens: 200 },
        output: [{ type: 'reasoning', id: 'rs_' + ++ids, summary: [] }, ...(a.calls
          ? a.calls.map((c) => c.name === 'web_search' ? { type: 'web_search_call', id: 'ws_' + ++ids, status: 'completed', action: { type: 'search', queries: [(c.args as any).query] } }
            : { type: 'function_call', id: 'fc_' + ++ids, call_id: 'call_' + ids, name: c.name, arguments: JSON.stringify(c.args) })
          : [{ type: 'message', id: 'msg_' + ++ids, role: 'assistant', content: [{ type: 'output_text', text: a.text ?? JSON.stringify(a.json) }] }])],
      });
    }
    // DeepSeek refuses the next turn when its reasoning is not sent back.
    if (body.messages.some((m: any) => m.role === 'assistant' && m.reasoning_content !== 'thoughts')) return fail(400, 'reasoning_content must be passed back');
    const prompt: string = body.messages[1].content;
    const a = reply({ schema: JSON.parse(prompt.slice(prompt.lastIndexOf('JSON Schema:\n') + 13)), prompt, turn: body.messages.filter((m: any) => m.role === 'assistant').length, web: !!body.tools, body });
    send(200, {
      usage: { prompt_tokens: 1000, completion_tokens: 200 },
      choices: [{ finish_reason: a.calls ? 'tool_calls' : 'stop', message: {
        role: 'assistant', reasoning_content: 'thoughts', content: a.calls ? null : a.text ?? '```json\n' + JSON.stringify(a.json) + '\n```',
        ...(a.calls ? { tool_calls: a.calls.map((c) => ({ id: 'call_' + ++ids, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}),
      } }],
    });
  });
  return { server, seen };
}
