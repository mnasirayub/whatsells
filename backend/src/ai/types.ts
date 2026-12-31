export interface Usage { input: number; output: number; searches: number }

/** What the user chose. Keys live only in memory. */
export interface AiSettings {
  provider: string; model: string; key: string;
  /** Only for a custom service. */
  baseUrl: string;
  /** Tavily key, for services without their own web search. */
  searchKey: string;
}
export interface Session { ai: AiSettings; signal: AbortSignal; onUsage?: (u: Usage) => void; /** Tries per request; low for a quick check. */ tries?: number }

export interface Ask {
  system: string; prompt: string; schema: Record<string, unknown>;
  /** Allow live web search and page reading. */
  web: boolean;
  onEvent?: (k: 'search' | 'read', v: string) => void;
}

export const EFFORT = (['low', 'medium', 'high'] as const).find((e) => e === process.env.AI_EFFORT) ?? 'medium';
export const TIMEOUT = 15 * 60_000;
