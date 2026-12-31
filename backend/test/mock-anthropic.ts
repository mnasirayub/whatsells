/**
 * A stand-in for the Anthropic API, for tests without a real key.
 * To replay a saved report, see mock-all.ts.
 * Keys: *good works, *empty has no credit, *nomodel may not use the model, anything else is refused.
 */
import { createServer, type Server } from 'node:http';

export interface Seen { key: string | undefined; auth: string | undefined; path: string; body: any }
export type Answer = (body: any, call: number) => { json?: unknown; text?: string; stop?: string };

export function mock(answer: Answer, delay = 0): { server: Server; seen: Seen[] } {
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    // The SDK sends the key as a bearer token.
    const key = req.headers.authorization?.replace(/^Bearer /, '');
    seen.push({ key, auth: req.headers['x-api-key'] as string | undefined, path: req.url ?? '', body });
    const fail = (status: number, type: string, message: string) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type, message } }));
    };
    if (!/(good|empty|nomodel)$/.test(key ?? '')) return fail(401, 'authentication_error', 'invalid x-api-key');
    if (key!.endsWith('nomodel')) return fail(404, 'not_found_error', 'model not found');
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return void res.end(JSON.stringify({ data: ['claude-opus-5-6', 'claude-haiku-4-5'].map((id) => ({ type: 'model', id })), has_more: false })); }
    if (key!.endsWith('empty')) return fail(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.');
    const a = answer(body, seen.filter((s) => s.body).length);
    await new Promise((r) => setTimeout(r, delay));
    if (res.destroyed) return;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: body.tools ? 1 : 0, web_fetch_requests: 0 } };
    send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } });
    let i = 0;
    if (body.tools) {
      send('content_block_start', { index: i, content_block: { type: 'server_tool_use', id: 'srvtoolu_' + i, name: 'web_search', input: {} } });
      send('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: '{"query":"mock search"}' } });
      send('content_block_stop', { index: i++ });
    }
    if (a.stop !== 'pause_turn') {
      send('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
      send('content_block_delta', { index: i, delta: { type: 'text_delta', text: a.text ?? JSON.stringify(a.json) } });
      send('content_block_stop', { index: i });
    }
    send('message_delta', { delta: { stop_reason: a.stop ?? 'end_turn', stop_sequence: null, container: { id: 'cont_1', expires_at: '2030-01-01T00:00:00Z' } }, usage });
    send('message_stop', {});
    res.end();
  });
  return { server, seen };
}
