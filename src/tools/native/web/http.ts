// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/http (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł realizuje pobranie zasobu protokołem HTTP z obsługą pamięci
//   podręcznej, rewalidacji warunkowej, ręcznego podążania za przekierowaniami oraz
//   powtórzeń po błędach przejściowych w granicach łącznego limitu czasu.
// Zależności: moduł standardowy `node:fs`, zegar systemowy oraz typ `Clock` z sektora
//   współdzielonego narzędzi natywnych, a także moduły `config`, `cache`, `transport` i
//   `url` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { systemClock } from "../core/index.ts";
import type { Clock } from "../core/index.ts";
import type { FetchConfig } from "./config.ts";
import { DiskCache, cacheKey, cacheTtl } from "./cache.ts";
import type { CacheMeta } from "./cache.ts";
import { DEFAULT_ACCEPT, CACHE_MODES, REDIRECT_STATUSES, RETRY_STATUSES, chainHeaders, notify, remaining, singleRequest } from "./transport.ts";
import type { CacheMode, RequestPlan, Sender, WebResponse } from "./transport.ts";
import { WebError, parseUrl, precheckHost, resolveHost, sanitizeHeaders, sleep } from "./url.ts";
import type { Resolver, Target } from "./url.ts";

/** Opcje jednego pobrania; `cfg` jest wymagane, pozostałe mają wartości domyślne oryginału. */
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
  signal?: AbortSignal;
  /** Funkcja wysyłająca jedno żądanie; podmieniana w testach polityki sieci. */
  send?: Sender;
}

/** Adres celu przekierowania po kontroli; niepoprawna wartość Location to błąd sieci bez powtórzenia. */
function redirectTarget(location: string, current: Target, cfg: FetchConfig): Target {
  let absolute: string;
  try {
    absolute = new URL(location.trim(), current.url).href;
  } catch {
    throw new WebError("network", "Serwer wskazał niepoprawny adres przekierowania.", "Status i nagłówki: result_format=headers z follow_redirects=false.");
  }
  return parseUrl(absolute, cfg.urlMaxLength);
}

/** Nagłówki bez `referer` i `range`, gdy przekierowanie zmienia host albo schemat. */
function headersAcross(headers: Record<string, string>, current: Target, next: Target): Record<string, string> {
  if (next.host === current.host && next.scheme === current.scheme) return headers;
  return Object.fromEntries(Object.entries(headers).filter(([name]) => name !== "referer" && name !== "range"));
}

/**
 * Wykonuje żądanie z ręcznym podążaniem za przekierowaniami; adres i host każdego celu są
 * sprawdzane od nowa, nagłówki warunkowe idą tylko w pierwszym kroku, a `referer` i `range`
 * znikają po zmianie hosta lub schematu. Przekroczenie liczby przekierowań to błąd `loop`.
 */
async function requestChain(url: string, plan: RequestPlan, cfg: FetchConfig, firstIps: string[] | undefined): Promise<WebResponse> {
  let current = parseUrl(url, cfg.urlMaxLength);
  const redirects: Array<[number, string]> = [];
  let baseHeaders = { ...plan.headers };
  for (let hop = 0; hop <= cfg.maxRedirects; hop++) {
    const ips = hop === 0 && firstIps ? firstIps : await resolveHost(current.host, current.port, cfg, remaining(plan), plan.clock, plan.resolver);
    const resp = await (plan.send ?? singleRequest)(current, ips, chainHeaders(cfg, baseHeaders, hop === 0 ? plan.conditional : undefined), plan);
    resp.redirects = redirects;
    const location = resp.headers["location"];
    if (!REDIRECT_STATUSES.includes(resp.status) || !location) {
      resp.url = current.url;
      return resp;
    }
    if (!plan.follow) return resp;
    if (hop >= cfg.maxRedirects) break;
    const next = redirectTarget(location, current, cfg);
    redirects.push([resp.status, next.url]);
    baseHeaders = headersAcross(baseHeaders, current, next);
    current = next;
  }
  throw new WebError("loop", "Przekroczono limit przekierowań (" + cfg.maxRedirects + ").");
}

/** Przerwa między powtórzeniami, nie dłuższa niż pozostały łączny limit czasu. */
async function pause(plan: RequestPlan, seconds: number): Promise<void> {
  const ms = Math.max(0, Math.min(seconds * 1000, plan.deadline - plan.clock.monotonicNow()));
  if (ms > 0) await sleep(ms, plan.clock, plan.signal).catch(() => undefined);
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
        notify(plan.onRetry, attempt + 2, attempts, "błąd sieci");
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
  if (resp === undefined) throw new WebError("network", "Nie uzyskano odpowiedzi.");
  return resp;
}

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
  if (!cfg.cacheDir || cfg.cacheTtlS <= 0 || method !== "GET" || hasCustom || mode === "bypass") return undefined;
  const store = new DiskCache(cfg.cacheDir, cfg.cacheMaxBytes, cfg.cachePruneShare);
  return store.usable ? store : undefined;
}

/**
 * Zapisuje odpowiedź 200 w pamięci podręcznej (bez `set-cookie`), o ile nagłówek
 * Cache-Control tego nie zabrania.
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

/**
 * Wpis pamięci podręcznej zdatny dla żądania: wpis ucięty nie służy żądaniu z większym limitem.
 */
function usableEntry(entry: [CacheMeta, Uint8Array] | undefined, limit: number): [CacheMeta, Uint8Array] | undefined {
  if (!entry) return undefined;
  return entry[0].truncated && (entry[0].limit ?? 0) < limit ? undefined : entry;
}

/** Parametry pobrania po kontroli pól i zastosowaniu wartości domyślnych. */
interface Prepared {
  method: string;
  mode: CacheMode;
  custom: Record<string, string>;
  timeoutMs: number;
  limit: number;
  follow: boolean;
}

function prepare(options: FetchOptions): Prepared {
  const cfg = options.cfg;
  const method = options.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") throw new WebError("invalid_argument", "Pole method przyjmuje GET albo HEAD.");
  const mode = options.cacheMode ?? "use";
  if (!(CACHE_MODES as readonly string[]).includes(mode)) throw new WebError("invalid_argument", "Pole cache przyjmuje: use, revalidate, bypass, only.");
  return {
    method,
    mode: mode as CacheMode,
    custom: sanitizeHeaders(options.headers, cfg.headerValueMax),
    timeoutMs: (options.timeoutS ?? cfg.timeoutS) * 1000,
    limit: Math.max(1, Math.min(options.maxBytes ?? cfg.maxBytes, cfg.maxBytes)),
    follow: options.followRedirects ?? true,
  };
}

/** Znacznik list hostów Operatora w kluczu pamięci podręcznej; pusty, gdy list nie ma. */
function policyMark(cfg: FetchConfig): string {
  return cfg.hostsDenied.length + cfg.hostsAllowed.length === 0 ? "" : cfg.hostsDenied.join(",") + "|" + cfg.hostsAllowed.join(",");
}

/** Czy wpis służy bez sieci: zawsze w trybie only, w trybie use do upływu terminu ważności. */
function isFresh(meta: CacheMeta, mode: CacheMode, cfg: FetchConfig, now: number): boolean {
  return mode === "only" || (mode === "use" && now - (meta.fetched_at ?? 0) <= (meta.ttl ?? cfg.cacheTtlS));
}

/** Nagłówki warunkowego GET z wpisu po terminie ważności; puste bez wpisu i przy wyłączonej rewalidacji. */
function conditionalHeaders(meta: CacheMeta | undefined, cfg: FetchConfig): Record<string, string> {
  const conditional: Record<string, string> = {};
  if (!meta || !cfg.revalidate) return conditional;
  if (meta.etag) conditional["If-None-Match"] = meta.etag;
  if (meta.last_modified) conditional["If-Modified-Since"] = meta.last_modified;
  return conditional;
}

/**
 * Pobiera adres z ochroną SSRF, pamięcią podręczną (TTL, warunkowy GET) i powtórzeniami. Listy
 * hostów i adres IP podany wprost są sprawdzane przed odczytem z pamięci podręcznej; trafienie
 * nie rozwiązuje nazwy. Połączenie idzie wyłącznie do adresów sprawdzonych po rozwiązaniu nazwy.
 */
async function fetchUrl(url: string, options: FetchOptions): Promise<WebResponse> {
  const cfg = options.cfg;
  const clock = options.clock ?? systemClock;
  const prepared = prepare(options);
  const deadline = clock.monotonicNow() + prepared.timeoutMs;
  const target = parseUrl(url, cfg.urlMaxLength);
  precheckHost(target.host, cfg);
  const store = prepared.follow ? activeStore(cfg, prepared.method, Object.keys(prepared.custom).length > 0, prepared.mode) : undefined;
  const key = cacheKey(prepared.method, target.url, cfg.allowLocal, DEFAULT_ACCEPT, policyMark(cfg));
  const now = clock.now() / 1000;
  const entry = usableEntry(store?.get(key), prepared.limit);
  if (entry && isFresh(entry[0], prepared.mode, cfg, now)) return fromCache(entry[0], entry[1], "hit");
  if (prepared.mode === "only") throw new WebError("not_found", "Adresu nie ma w pamięci podręcznej.", 'Użyj cache="use" albo cache="bypass".');
  const firstIps = await resolveHost(target.host, target.port, cfg, prepared.timeoutMs, clock, options.resolver);
  const plan: RequestPlan = {
    method: prepared.method,
    headers: prepared.custom,
    follow: prepared.follow,
    maxBytes: prepared.limit,
    conditional: conditionalHeaders(entry?.[0], cfg),
    deadline,
    clock,
    resolver: options.resolver,
    onProgress: options.onProgress,
    onRetry: options.onRetry,
    ca: trustedCa(cfg),
    signal: options.signal,
    ...(options.send ? { send: options.send } : {}),
  };
  const resp = await requestWithRetries(url, plan, cfg, firstIps, options.retries ?? cfg.retries);
  if (resp.status === 304 && entry && store) {
    const meta = { ...entry[0], fetched_at: now };
    store.touch(key, meta);
    return fromCache(meta, entry[1], "revalidated", resp.redirects);
  }
  resp.cache = store ? "miss" : "bypass";
  if (store && resp.status === 200) storeResponse(store, key, resp, cfg, prepared.limit, now);
  return resp;
}

export { DEFAULT_ACCEPT, REDIRECT_STATUSES, RETRY_STATUSES, CACHE_MODES, fetchUrl };
export type { WebResponse, FetchOptions, CacheMode, Sender };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
