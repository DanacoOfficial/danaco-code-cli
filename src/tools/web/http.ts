// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pobierania HTTP narzędzi web. Odpowiada za łańcuch przekierowań z ponowną kontrolą hosta,
// powtórzenia po błędach przejściowych w jednym łącznym limicie czasu oraz pamięć podręczną
// z warunkowym GET; pojedyncze żądanie wykonuje moduł transport.

import { readFileSync } from "node:fs";
import { sleep, systemClock } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import type { FetchConfig } from "./config.ts";
import { DiskCache, cacheKey, cacheTtl } from "./cache.ts";
import type { CacheMeta } from "./cache.ts";
import { DEFAULT_ACCEPT, CACHE_MODES, REDIRECT_STATUSES, RETRY_STATUSES } from "./protocol.ts";
import type { CacheMode, WebResponse } from "./protocol.ts";
import { chainHeaders, notify, remaining, singleRequest } from "./transport.ts";
import type { RequestPlan } from "./transport.ts";
import { WebError, parseUrl, resolveHost, sanitizeHeaders } from "./url.ts";
import type { Resolver } from "./url.ts";

// --- Opcje pobrania ---
/** Opcje jednego pobrania; `cfg` jest wymagane, pozostałe mają wartości domyślne pierwowzoru. */
interface FetchOptions {
  cfg: FetchConfig;
  method?: string;
  headers?: unknown;
  cacheMode?: string;
  followRedirects?: boolean;
  timeoutS?: number;
  maxBytes?: number;
  retries?: number;
  onProgress?: (received: number, total: number | undefined) => void;
  onRetry?: (attempt: number, attempts: number, reason: string) => void;
  clock?: Clock;
  resolver?: Resolver;
}

// --- Łańcuch przekierowań ---
/**
 * Wykonuje żądanie z ręcznym podążaniem za przekierowaniami; adres i host każdego celu są
 * sprawdzane
 * od nowa, nagłówki warunkowe idą tylko w pierwszym kroku, a `referer` i `range` znikają po zmianie
 * hosta lub schematu. Przekroczenie liczby przekierowań to błąd `loop`.
 */
async function requestChain(url: string, plan: RequestPlan, cfg: FetchConfig, firstIps: string[] | undefined): Promise<WebResponse> {
  let current = parseUrl(url, cfg.urlMaxLength);
  const redirects: Array<[number, string]> = [];
  let baseHeaders = { ...plan.headers };
  for (let hop = 0; hop <= cfg.maxRedirects; hop++) {
    const ips = hop === 0 && firstIps ? firstIps : await resolveHost(current.host, current.port, cfg, remaining(plan), plan.clock, plan.resolver);
    const resp = await singleRequest(current, ips, chainHeaders(cfg, baseHeaders, hop === 0 ? plan.conditional : undefined), plan);
    resp.redirects = redirects;
    const location = resp.headers["location"];
    if (!REDIRECT_STATUSES.includes(resp.status) || !location) {
      resp.url = current.url;
      return resp;
    }
    if (!plan.follow) return resp;
    if (hop >= cfg.maxRedirects) break;
    const next = parseUrl(new URL(location.trim(), current.url).href, cfg.urlMaxLength);
    redirects.push([resp.status, next.url]);
    if (next.host !== current.host || next.scheme !== current.scheme)
      baseHeaders = Object.fromEntries(Object.entries(baseHeaders).filter(([name]) => name !== "referer" && name !== "range"));
    current = next;
  }
  throw new WebError("loop", "Redirect limit exceeded (" + cfg.maxRedirects + ").");
}

/** Przerwa między powtórzeniami, nie dłuższa niż pozostały łączny limit czasu. */
async function pause(plan: RequestPlan, seconds: number): Promise<void> {
  const ms = Math.max(0, Math.min(seconds * 1000, plan.deadline - plan.clock.monotonicNow()));
  if (ms > 0) await sleep(ms, plan.clock);
}

/**
 * Żądanie z powtórzeniami po błędach przejściowych i statusach z `RETRY_STATUSES`; odstęp rośnie
 * wykładniczo (albo według Retry-After), a wszystkie próby dzielą jeden łączny limit czasu.
 */
async function requestWithRetries(url: string, plan: RequestPlan, cfg: FetchConfig, firstIps: string[], retries: number): Promise<WebResponse> {
  const attempts = 1 + Math.max(0, retries);
  let resp: WebResponse | undefined;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      resp = await requestChain(url, plan, cfg, attempt === 0 ? firstIps : undefined);
    } catch (failure) {
      if (failure instanceof WebError && failure.retryable && attempt + 1 < attempts) {
        notify(plan.onRetry, attempt + 2, attempts, "network error");
        await pause(plan, Math.min(cfg.retryMaxPauseS, cfg.retryBaseS * 2 ** attempt));
        continue;
      }
      throw failure;
    }
    if (RETRY_STATUSES.includes(resp.status) && attempt + 1 < attempts) {
      notify(plan.onRetry, attempt + 2, attempts, String(resp.status));
      const after = resp.headers["retry-after"] ?? "";
      await pause(plan, /^\d+$/.test(after) ? Math.min(cfg.retryAfterMaxS, Number(after)) : Math.min(cfg.retryMaxPauseS, cfg.retryBaseS * 2 ** attempt));
      continue;
    }
    break;
  }
  if (resp === undefined) throw new WebError("network", "No response was obtained.");
  return resp;
}

// --- Pamięć podręczna w pobraniu ---
/** Odpowiedź odtworzona z wpisu pamięci podręcznej w podanym stanie. */
function fromCache(meta: CacheMeta, body: Uint8Array, state: string, redirects: Array<[number, string]> = []): WebResponse {
  return {
    status: meta.status ?? 200,
    reason: meta.reason ?? "",
    url: meta.url ?? "",
    headers: { ...(meta.headers ?? {}) },
    rawHeaders: (meta.raw_headers ?? []).map(([name, value]) => [name, value]),
    body,
    truncated: Boolean(meta.truncated),
    redirects,
    cache: state,
    elapsedMs: 0,
    version: meta.version ?? "1.1",
  };
}

/**
 * Pamięć podręczna dla żądania albo `undefined` (wyłączona, niedostępna, HEAD, własne nagłówki,
 * bypass).
 */
function activeStore(cfg: FetchConfig, method: string, hasCustom: boolean, mode: CacheMode): DiskCache | undefined {
  if (!cfg.cacheDir || cfg.cacheTtlS <= 0) return undefined;
  const store = new DiskCache(cfg.cacheDir, cfg.cacheMaxBytes, cfg.cachePruneShare);
  return store.usable && method === "GET" && !hasCustom && mode !== "bypass" ? store : undefined;
}

/**
 * Zapisuje odpowiedź 200 w pamięci podręcznej (bez `set-cookie`), chyba że Cache-Control zabrania.
 */
function storeResponse(store: DiskCache, key: string, resp: WebResponse, cfg: FetchConfig, limit: number, now: number): void {
  const ttl = cacheTtl(resp.headers, cfg.cacheTtlS);
  if (ttl === undefined) return;
  const headers = Object.fromEntries(Object.entries(resp.headers).filter(([name]) => name !== "set-cookie"));
  store.put(key, {
    fetched_at: now,
    ttl,
    status: resp.status,
    reason: resp.reason,
    url: resp.url,
    headers,
    raw_headers: resp.rawHeaders.filter(([name]) => name.toLowerCase() !== "set-cookie"),
    etag: resp.headers["etag"] ?? "",
    last_modified: resp.headers["last-modified"] ?? "",
    truncated: resp.truncated,
    limit,
    version: resp.version,
  }, resp.body);
}

/**
 * Treść dodatkowego certyfikatu CA z pliku `TLS_CA_FILE`; brak pliku albo błąd odczytu daje
 * `undefined`.
 */
function trustedCa(cfg: FetchConfig): string | undefined {
  if (!cfg.tlsCaFile) return undefined;
  try {
    return readFileSync(cfg.tlsCaFile, "utf-8");
  } catch {
    return undefined;
  }
}

/** Wpis pamięci podręcznej zdatny dla żądania: wpis ucięty nie służy żądaniu z większym limitem. */
function usableEntry(entry: [CacheMeta, Uint8Array] | undefined, limit: number): [CacheMeta, Uint8Array] | undefined {
  if (!entry) return undefined;
  return entry[0].truncated && (entry[0].limit ?? 0) < limit ? undefined : entry;
}

/**
 * Pobiera adres z ochroną SSRF, pamięcią podręczną (TTL, warunkowy GET) i powtórzeniami. Polityka
 * sieci jest sprawdzana także przed trafieniem z pamięci podręcznej.
 */
async function fetchUrl(url: string, options: FetchOptions): Promise<WebResponse> {
  const cfg = options.cfg;
  const clock = options.clock ?? systemClock;
  const method = options.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") throw new WebError("invalid_argument", "Method must be GET or HEAD.");
  const mode = options.cacheMode ?? "use";
  if (!(CACHE_MODES as readonly string[]).includes(mode)) throw new WebError("invalid_argument", "Field cache accepts: use, revalidate, bypass, only.");
  const custom = sanitizeHeaders(options.headers, cfg.headerValueMax);
  const timeoutMs = (options.timeoutS ?? cfg.timeoutS) * 1000;
  const limit = Math.max(1, Math.min(options.maxBytes ?? cfg.maxBytes, cfg.maxBytes));
  const deadline = clock.monotonicNow() + timeoutMs;
  const target = parseUrl(url, cfg.urlMaxLength);
  const firstIps = await resolveHost(target.host, target.port, cfg, timeoutMs, clock, options.resolver);
  const store = activeStore(cfg, method, Object.keys(custom).length > 0, mode as CacheMode);
  const key = cacheKey(method, target.url, cfg.allowLocal, DEFAULT_ACCEPT);
  const conditional: Record<string, string> = {};
  const now = clock.now() / 1000;
  const entry = usableEntry(store?.get(key), limit);
  if (entry) {
    const [meta, body] = entry;
    const age = now - (meta.fetched_at ?? 0);
    if (mode === "only" || (mode === "use" && age <= (meta.ttl ?? cfg.cacheTtlS))) return fromCache(meta, body, "hit");
    if (cfg.revalidate) {
      if (meta.etag) conditional["If-None-Match"] = meta.etag;
      if (meta.last_modified) conditional["If-Modified-Since"] = meta.last_modified;
    }
  }
  if (mode === "only" && !entry) throw new WebError("not_found", "The address is not in the cache.", 'Use cache="use" or cache="bypass".');
  const plan: RequestPlan = {
    method,
    headers: custom,
    follow: options.followRedirects ?? true,
    maxBytes: limit,
    conditional,
    deadline,
    clock,
    resolver: options.resolver,
    onProgress: options.onProgress,
    onRetry: options.onRetry,
    ca: trustedCa(cfg),
  };
  const resp = await requestWithRetries(url, plan, cfg, firstIps, options.retries ?? cfg.retries);
  if (resp.status === 304 && entry && store) {
    const meta = { ...entry[0], fetched_at: now };
    store.touch(key, meta);
    return fromCache(meta, entry[1], "revalidated", resp.redirects);
  }
  resp.cache = store ? "miss" : "bypass";
  if (store && resp.status === 200) storeResponse(store, key, resp, cfg, limit, now);
  return resp;
}

export { DEFAULT_ACCEPT, REDIRECT_STATUSES, RETRY_STATUSES, CACHE_MODES, fetchUrl };
export type { WebResponse, FetchOptions, CacheMode };
