// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Stałe protokołu HTTP i kształt odpowiedzi.

const DEFAULT_ACCEPT = "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5";
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
const RETRY_STATUSES = [429, 502, 503, 504];
const CACHE_MODES = ["use", "revalidate", "bypass", "only"] as const;

type CacheMode = (typeof CACHE_MODES)[number];

interface WebResponse {
  status: number;
  reason: string;
  url: string;
  headers: Record<string, string>;
  rawHeaders: Array<[string, string]>;
  body: Uint8Array;
  truncated: boolean;
  redirects: Array<[number, string]>;
  cache: string;
  elapsedMs: number;
  version: string;
}

export { DEFAULT_ACCEPT, REDIRECT_STATUSES, RETRY_STATUSES, CACHE_MODES };
export type { CacheMode, WebResponse };
