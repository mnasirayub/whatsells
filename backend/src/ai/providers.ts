import ipaddr from 'ipaddr.js';

export interface Provider {
  id: string; name: string;
  /**
   * anthropic: official SDK. responses: OpenAI Responses API.
   * chat: the /chat/completions format that most other services share.
   */
  style: 'anthropic' | 'responses' | 'chat';
  baseUrl: string;
  /** own: built in. either: built in on paid plans, otherwise Tavily. tavily: always needs a Tavily key. */
  search: 'own' | 'either' | 'tavily';
  needsKey: boolean;
  keyUrl: string; usageUrl: string;
  suggested?: string;
}

const p = (id: string, name: string, style: Provider['style'], baseUrl: string, search: Provider['search'], keyUrl = '', usageUrl = '', more: Partial<Provider> = {}): Provider =>
  ({ id, name, style, baseUrl, search, needsKey: true, keyUrl, usageUrl, ...more });

export const PROVIDERS: Provider[] = [
  p('anthropic', 'Anthropic (Claude)', 'anthropic', 'https://api.anthropic.com', 'own', 'https://platform.claude.com/settings/keys', 'https://platform.claude.com/usage', { suggested: process.env.AI_MODEL || 'claude-opus-5-6' }),
  p('openai', 'OpenAI (GPT)', 'responses', 'https://api.openai.com/v1', 'own', 'https://platform.openai.com/api-keys', 'https://platform.openai.com/usage'),
  p('gemini', 'Google Gemini', 'chat', 'https://generativelanguage.googleapis.com/v1beta/openai', 'either', 'https://aistudio.google.com/apikey', 'https://aistudio.google.com/usage'),
  p('openrouter', 'OpenRouter', 'chat', 'https://openrouter.ai/api/v1', 'own', 'https://openrouter.ai/settings/keys', 'https://openrouter.ai/activity'),
  p('deepseek', 'DeepSeek', 'chat', 'https://api.deepseek.com', 'tavily', 'https://platform.deepseek.com/api_keys', 'https://platform.deepseek.com/usage'),
  p('groq', 'Groq', 'chat', 'https://api.groq.com/openai/v1', 'tavily', 'https://console.groq.com/keys', 'https://console.groq.com/settings/usage'),
  p('mistral', 'Mistral', 'chat', 'https://api.mistral.ai/v1', 'tavily', 'https://console.mistral.ai/api-keys', 'https://console.mistral.ai/usage'),
  p('ollama', 'Ollama', 'chat', 'http://localhost:11434/v1', 'tavily', '', '', { needsKey: false }),
  p('custom', 'Custom', 'chat', '', 'tavily', '', '', { needsKey: false }),
];
export const providerOf = (id: string) => PROVIDERS.find((x) => x.id === id);

/** Accepts https anywhere, and plain http only on this computer or its network, so a key never travels unprotected. */
export function cleanBaseUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.username || u.password || u.search || u.hash) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const nearby = host === 'localhost' || (ipaddr.isValid(host) && ['loopback', 'private', 'uniqueLocal'].includes(ipaddr.process(host).range()));
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && nearby)) return null;
  return u.href.replace(/\/+$/, '').replace(/\/(chat\/completions|models|responses)$/, '');
}
/** AI_BASE_<ID> lets tests point a provider at a stand-in server. */
export const baseUrlOf = (prov: Provider, custom: string) =>
  (process.env['AI_BASE_' + prov.id.toUpperCase()] || prov.baseUrl || custom).replace(/\/+$/, '');
