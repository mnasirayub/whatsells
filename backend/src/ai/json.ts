/** Finds the JSON object in an answer, with or without a code fence or words around it. */
export function findJson(text: string): unknown {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(t)?.[1];
  for (const c of [t, fenced, t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)]) {
    if (!c) continue;
    try { const v = JSON.parse(c); if (v && typeof v === 'object') return v; } catch { /* try the next form */ }
  }
  return undefined;
}

/** Checks a value against the part of JSON Schema that prompts.ts uses. Returns the first problem, or null. */
export function mismatch(v: any, s: any, at = 'answer'): string | null {
  const types: string[] = Array.isArray(s.type) ? s.type : [s.type];
  const is = (t: string) => t === 'null' ? v === null : t === 'array' ? Array.isArray(v) : t === 'integer' ? Number.isInteger(v)
    : t === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v) : typeof v === t;
  if (!types.some(is)) return `${at} must be ${types.join(' or ')}`;
  if (s.enum && !s.enum.includes(v)) return `${at} must be one of: ${s.enum.join(', ')}`;
  if (Array.isArray(v) && s.items) for (const [i, x] of v.entries()) { const m = mismatch(x, s.items, `${at}[${i}]`); if (m) return m; }
  if (s.properties && v && !Array.isArray(v)) {
    for (const k of s.required ?? []) if (!(k in v)) return `${at}.${k} is missing`;
    for (const [k, sub] of Object.entries(s.properties)) if (k in v) { const m = mismatch(v[k], sub, `${at}.${k}`); if (m) return m; }
  }
  return null;
}
