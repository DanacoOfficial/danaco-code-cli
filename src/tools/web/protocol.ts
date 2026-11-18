// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kontraktu transportu HTTP podsystemu web. Odpowiada za stałe protokołu (nagłówek Accept,
// statusy przekierowań i powtórzeń, tryby pamięci podręcznej) oraz kształt odpowiedzi.

// --- Stałe protokołu ---
/** Nagłówek Accept wysyłany z każdym żądaniem (część klucza pamięci podręcznej). */
const DEFAULT_ACCEPT = "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5";
/** Statusy przekierowań podążanych ręcznie. */
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
/** Statusy, po których żądanie jest powtarzane. */
const RETRY_STATUSES = [429, 502, 503, 504];
/** Tryby pamięci podręcznej przyjmowane w polu `cache`. */
const CACHE_MODES = ["use", "revalidate", "bypass", "only"] as const;

/** Tryb pamięci podręcznej żądania. */
type CacheMode = (typeof CACHE_MODES)[number];

// --- Odpowiedź ---
/**
 * Odpowiedź HTTP po przekierowaniach: nagłówki małymi literami (powtórzone łączone przecinkiem,
 * `set-cookie` nową linią), surowa lista nagłówków, treść po dekompresji, znacznik ucięcia limitem,
 * lista przekierowań, stan pamięci podręcznej (miss, hit, revalidated, bypass) i czas trwania.
 */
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
