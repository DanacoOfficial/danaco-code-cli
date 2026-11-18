// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł transportu żądań. Odpowiada za pętlę jednego żądania do API: budowę adresu i nagłówków,
// wywołanie fetch z limitem czasu do nagłówków odpowiedzi, decyzję o ponowieniu z odczytem
// retry-after albo opóźnieniem wykładniczym, klasyfikację błędów połączenia i odpowiedzi oraz
// dziennik każdej próby. Zachowuje kolejność i semantykę pierwowzoru na drucie.

import { sleep, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { buildHeaders, headersToObject, platformHeaders } from "./headers.ts";
import type { AuthPath, HeaderEntries, RuntimeInfo } from "./headers.ts";
import { AbortError, ConnectionError, TimeoutError, generateError, isAbortLike } from "./errors.ts";
import { normalizeError } from "./error-normalize.ts";
import { newAuthFlags, shouldRetry } from "./retry.ts";
import type { AuthFlags } from "./retry.ts";
import { retryAfterMs } from "./retry-after.ts";
import { retryDelayMs } from "./retry-delay.ts";
import type { SectorKeys } from "./keys.ts";
import { correlationSuffix, maskHeaders, noopLogger, requestLogId, retryOfSuffix } from "./log.ts";
import type { Logger } from "./log.ts";
import { composeMiddleware, isFetchError, middlewareContext } from "./middleware.ts";
import type { FetchFunction, Middleware } from "./middleware.ts";
import { parseResponse } from "./response.ts";
import type { RequestResult } from "./response.ts";

// --- Źródło logowania, treść i opcje żądania ---
/**
 * Źródło ścieżki logowania na każdą próbę. `usesTokenCache` włącza regułę jednorazowego
 * odświeżenia po 401, a `invalidate` unieważnia zapamiętany token.
 */
interface AuthSource {
  readonly usesTokenCache: boolean;
  path(): Promise<AuthPath>;
  invalidate(): void;
}

/** Treść żądania: napis JSON, bajty, strumień bajtów albo brak treści. */
type RequestBody = string | Uint8Array | ReadableStream<Uint8Array> | null | undefined;

/** Metoda HTTP zapisana małymi literami, jak w pierwowzorze. */
type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

/**
 * Opcje jednego żądania. `timeoutMs` równe 0 jest wartością jawną (nie zastępowaną domyślną);
 * `stream` oznacza odpowiedź strumieniową, `binaryResponse` zwrot surowej odpowiedzi.
 */
interface RequestOptions {
  method: HttpMethod;
  path: string;
  body?: RequestBody;
  bodyContentType?: string;
  query?: Record<string, unknown>;
  headers?: Record<string, string | null>;
  betas?: readonly string[];
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
  stream?: boolean;
  binaryResponse?: boolean;
  requestId?: string;
  parentSession?: string;
}

/** Zależności transportu; wszystkie wstrzykiwalne, z systemowymi wartościami domyślnymi. */
interface TransportOptions {
  keys: SectorKeys;
  auth: AuthSource;
  baseUrl?: string;
  fetch?: FetchFunction;
  clock?: Clock;
  logger?: Logger;
  middleware?: readonly Middleware[];
  random?: () => number;
  defaultHeaders?: Record<string, string | null>;
  runtime?: RuntimeInfo;
}

/** Wynik żądania po parsowaniu: wartość i surowy rezultat próby. */
interface ParsedResult {
  data: unknown;
  result: RequestResult<RequestOptions>;
}

// --- Adres: sklejanie bazy ze ścieżką i parametry zapytania ---
/** Rozpoznaje adres bezwzględny po schemacie na początku. */
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

/** Wzorzec komunikatu błędu świadczącego o przekroczeniu limitu czasu. */
const TIMED_OUT = /timed? ?out/i;

/**
 * Skleja bazę i ścieżkę. Ścieżka bezwzględna omija bazę; gdy baza kończy się ukośnikiem, a
 * ścieżka się nim zaczyna, jeden ukośnik jest ucinany; gdy go brak po obu stronach, separator
 * nie jest dodawany.
 */
function joinUrl(baseUrl: string, path: string): URL {
  if (ABSOLUTE_URL.test(path)) return new URL(path);
  const joined = baseUrl.endsWith("/") && path.startsWith("/") ? baseUrl + path.slice(1) : baseUrl + path;
  return new URL(joined);
}

/**
 * Dopisuje parametry zapytania do adresu w formacie nawiasowym: tablica jako `klucz[]=wartość`,
 * `null` jako `klucz=`, `undefined` pomijane, pozostałe jako tekst. Parametry z adresu zostają.
 */
function applyQuery(url: URL, query: Record<string, unknown> | undefined): URL {
  if (!query) return url;
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const item of value) url.searchParams.append(`${name}[]`, String(item));
    else url.searchParams.append(name, value === null ? "" : String(value));
  }
  return url;
}

// --- Treść i nagłówki jednej próby ---
/** Zwraca prawdę dla treści będącej strumieniem bajtów (taka treść wyłącza ponowienia). */
function isStreamBody(body: RequestBody): body is ReadableStream<Uint8Array> {
  return typeof ReadableStream !== "undefined" && body instanceof ReadableStream;
}

/**
 * Scala warstwy nagłówków w kolejności podania: późniejsza warstwa nadpisuje wcześniejszą,
 * wartość `null` usuwa nagłówek, `undefined` jest pomijane. Nazwy porównywane małymi literami.
 */
function mergeHeaderLayers(...layers: Array<Record<string, string | null | undefined> | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [name, value] of Object.entries(layer)) {
      const key = name.toLowerCase();
      if (value === undefined) continue;
      if (value === null) delete result[key];
      else result[key] = value;
    }
  }
  return result;
}

/** Próbuje sparsować JSON; przy błędzie zwraca `undefined`. */
function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Zrzuca ciało odpowiedzi przed ponowieniem, aby zwolnić połączenie; błędy pomija. */
async function drainBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {}
}

// --- Transport: pętla żądania z ponowieniami, limitem czasu i dziennikiem ---
/**
 * Transport żądań do API. Jedna instancja obsługuje wiele żądań; stan ponowień i flagi
 * uwierzytelnienia są trzymane per obiekt opcji żądania i przeżywają kolejne próby.
 */
class Transport {
  readonly #keys: SectorKeys;
  readonly #auth: AuthSource;
  readonly #baseUrl: string;
  readonly #fetch: FetchFunction;
  readonly #clock: Clock;
  readonly #logger: Logger;
  readonly #middleware: readonly Middleware[];
  readonly #random: () => number;
  readonly #defaultHeaders: Record<string, string | null>;
  readonly #platform: HeaderEntries;
  readonly #flags = new WeakMap<RequestOptions, AuthFlags>();
  constructor(options: TransportOptions) {
    this.#keys = options.keys;
    this.#auth = options.auth;
    this.#baseUrl = options.baseUrl ?? options.keys.apiUrl ?? options.keys.gatewayUrl;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#clock = options.clock ?? systemClock;
    this.#logger = options.logger ?? noopLogger;
    this.#middleware = options.middleware ?? [];
    this.#random = options.random ?? Math.random;
    this.#defaultHeaders = options.defaultHeaders ?? {};
    const runtime = options.runtime ?? { platform: globalThis.process?.platform ?? "", arch: globalThis.process?.arch ?? "", version: globalThis.process?.version ?? "" };
    this.#platform = platformHeaders(runtime, options.keys.packageVersion);
  }

  /** Domyślny limit czasu żądania w milisekundach, z ustawień sektora. */
  get defaultTimeoutMs(): number {
    return this.#keys.requestTimeoutSeconds * 1000;
  }

  /** Buduje pełny adres żądania: baza, ścieżka i parametry zapytania. */
  buildUrl(options: RequestOptions): string {
    return applyQuery(joinUrl(this.#baseUrl, options.path), options.query).toString();
  }

  /** Wykonuje żądanie i parsuje odpowiedź według typu treści i opcji. */
  async request(options: RequestOptions): Promise<ParsedResult> {
    const result = await this.makeRequest(options, null, undefined);
    const data = await parseResponse(result.response, options);
    this.#logger.debug(`[${result.requestLogId}] response parsed`, {
      retryOfRequestLogID: result.retryOfRequestLogId,
      url: result.response.url,
      status: result.response.status,
      body: data,
      durationMs: this.#clock.now() - result.startTime,
    });
    return { data, result };
  }

  /**
   * Jedna próba żądania z pełną obsługą ponowień. Pierwsza próba (`retriesRemaining` równe
   * null) ustala liczbę ponowień: z opcji albo ustawień, zero dla treści strumieniowej, i zeruje
   * flagi uwierzytelnienia. Każda próba ma nowy kontroler i nowy identyfikator dziennika.
   */
  async makeRequest(options: RequestOptions, retriesRemaining: number | null, retryOf: string | undefined): Promise<RequestResult<RequestOptions>> {
    if (retriesRemaining === null) {
      retriesRemaining = isStreamBody(options.body) ? 0 : (options.maxRetries ?? this.#maxRetriesFor(options));
      this.#flags.set(options, newAuthFlags());
    }
    const flags = this.#flags.get(options) ?? newAuthFlags();
    const maxRetries = isStreamBody(options.body) ? 0 : (options.maxRetries ?? this.#maxRetriesFor(options));
    const { url, init, headers } = await this.#buildRequest(options, flags, maxRetries - retriesRemaining);
    const requestLogId_ = requestLogId(this.#random);
    const startTime = this.#clock.now();
    const method = options.method;
    this.#logger.debug(`[${requestLogId_}${retryOfSuffix(retryOf)}] sending request`, {
      retryOfRequestLogID: retryOf,
      method,
      url,
      retryCount: maxRetries - retriesRemaining,
      headers: maskHeaders(headers),
    });
    if (options.signal?.aborted) throw new AbortError();
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    let response: Response;
    try {
      response = await this.#fetchWithTimeout(url, init, options.timeoutMs ?? this.defaultTimeoutMs, controller, options);
    } catch (raw) {
      options.signal?.removeEventListener("abort", onAbort);
      const error = normalizeError(raw);
      if (options.signal?.aborted) throw new AbortError();
      const timedOut = isAbortLike(error) || TIMED_OUT.test(String(error) + ("cause" in error ? String(error.cause) : ""));
      const middlewareError = this.#middleware.length > 0 && !timedOut && !isFetchError(error) && !(error instanceof ConnectionError);
      if (middlewareError) {
        this.#logger.info(`[${requestLogId_}${retryOfSuffix(retryOf)}] middleware error (not retryable)`);
        throw error;
      }
      const verb = timedOut ? "timed out" : "failed";
      if (retriesRemaining) {
        this.#logger.info(`[${requestLogId_}${retryOfSuffix(retryOf)}] connection ${verb} - retrying, ${retriesRemaining} attempts remaining`);
        return this.#retryRequest(options, retriesRemaining, retryOf ?? requestLogId_, undefined);
      }
      this.#logger.info(`[${requestLogId_}${retryOfSuffix(retryOf)}] connection ${verb} - error; no more retries left`);
      throw timedOut ? new TimeoutError() : new ConnectionError("Connection error.", error);
    }
    const durationMs = this.#clock.now() - startTime;
    const outcome = response.ok ? "succeeded" : "failed";
    const prefix = `[${requestLogId_}${retryOfSuffix(retryOf)}${correlationSuffix(response.headers)}] ${method} ${response.url || url} ${outcome} with status ${response.status} in ${durationMs}ms`;
    if (!response.ok) {
      const decision = shouldRetry(response.status, response.headers, flags);
      if (decision.invalidateToken) this.#auth.invalidate();
      if (retriesRemaining && decision.retry) {
        await drainBody(response);
        this.#logger.info(`${prefix} - retrying, ${retriesRemaining} attempts remaining`);
        return this.#retryRequest(options, retriesRemaining, retryOf ?? requestLogId_, response.headers);
      }
      let text: string;
      try {
        text = await response.text();
      } catch (readError) {
        text = normalizeError(readError).message;
      }
      const errorJson = safeJson(text);
      const reason = retriesRemaining ? "not retryable" : "no more retries left";
      this.#logger.info(`${prefix} - error; ${reason}`);
      this.#logger.debug(`[${requestLogId_}] response error (${reason})`, {
        retryOfRequestLogID: retryOf,
        url: response.url,
        status: response.status,
        headers: maskHeaders(response.headers),
        message: errorJson === undefined ? text : undefined,
        durationMs,
      });
      throw generateError(response.status, errorJson ?? text, response.headers);
    }
    this.#logger.info(prefix);
    this.#logger.debug(`[${requestLogId_}] response start`, {
      retryOfRequestLogID: retryOf,
      url: response.url,
      status: response.status,
      headers: maskHeaders(response.headers),
      durationMs,
    });
    return {
      response,
      options,
      controller,
      requestLogId: requestLogId_,
      retryOfRequestLogId: retryOf,
      startTime,
      attempt: maxRetries - retriesRemaining,
    };
  }

  /** Liczba ponowień z ustawień klienta; żądanie może ją nadpisać własną opcją. */
  #maxRetriesFor(_options: RequestOptions): number {
    return this.#keys.maxRetries;
  }

  /**
   * Buduje adres, nagłówki i parametry fetch jednej próby. Warstwy nagłówków w kolejności
   * pierwowzoru: bazowa ze ścieżką logowania, domyślne klienta, typ treści, flagi beta i nagłówki
   * żądania, na końcu metadane sesji; późniejsza warstwa wygrywa. Nagłówek limitu czasu pojawia
   * się tylko, gdy żądanie niesie własny limit. Treść strumieniowa dostaje `duplex: "half"`.
   */
  async #buildRequest(options: RequestOptions, flags: AuthFlags, retryCount: number): Promise<{ url: string; init: RequestInit; headers: Record<string, string> }> {
    const auth = await this.#auth.path();
    if (this.#auth.usesTokenCache && auth.kind === "token") flags.usedTokenCache = true;
    const base = headersToObject(
      buildHeaders({
        auth,
        apiVersion: this.#keys.apiVersion,
        userAgent: this.#keys.requestAgent,
        retryCount,
        ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
        platform: this.#platform,
      }),
    );
    const bodyHeaders = typeof options.body === "string" ? { "content-type": options.bodyContentType ?? "application/json" } : undefined;
    const betas = (options.betas ?? this.#keys.apiBetas).filter((beta) => beta.length > 0);
    const betaHeaders = betas.length > 0 ? { "anthropic-beta": betas.join(",") } : undefined;
    const sessionHeaders: Record<string, string> = {};
    if (options.parentSession) sessionHeaders["x-danaco-parent-session"] = options.parentSession;
    if (options.requestId) sessionHeaders["x-danaco-request-id"] = options.requestId;
    const headers = mergeHeaderLayers(base, this.#defaultHeaders, bodyHeaders, betaHeaders, options.headers, sessionHeaders);
    const init: RequestInit = { method: options.method.toUpperCase(), headers };
    if (options.body) init.body = options.body;
    if (isStreamBody(options.body)) (init as RequestInit & { duplex: "half" }).duplex = "half";
    return { url: this.buildUrl(options), init, headers };
  }

  /**
   * Wywołuje fetch przez łańcuch middleware z licznikiem czasu obejmującym wyłącznie czas do
   * nagłówków odpowiedzi; licznik jest zawsze czyszczony po zakończeniu.
   */
  async #fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, controller: AbortController, options: RequestOptions): Promise<Response> {
    const context = middlewareContext(options, this.#logger, (response) => parseResponse(response, options));
    const fetchFunction = composeMiddleware(this.#fetch, this.#middleware, context);
    const cancel = this.#clock.setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchFunction(url, { ...init, signal: controller.signal });
    } finally {
      cancel();
    }
  }

  /**
   * Odczekuje czas z nagłówków retry-after (gdy w dopuszczalnym zakresie) albo opóźnienie
   * domyślne, po czym wykonuje kolejną próbę z liczbą ponowień zmniejszoną o jeden. Przerwanie
   * oczekiwania sygnałem użytkownika kończy się błędem przerwania.
   */
  async #retryRequest(options: RequestOptions, retriesRemaining: number, retryOf: string, headers: Headers | undefined): Promise<RequestResult<RequestOptions>> {
    const maxRetries = options.maxRetries ?? this.#maxRetriesFor(options);
    const delay =
      retryAfterMs(headers, this.#clock.now()) ??
      retryDelayMs({
        retriesRemaining,
        maxRetries,
        baseSeconds: this.#keys.backoffBaseSeconds,
        capSeconds: this.#keys.backoffCapSeconds,
        jitterMin: this.#keys.jitterMin,
        jitterMax: this.#keys.jitterMax,
        random: this.#random,
      });
    try {
      await sleep(delay, this.#clock, options.signal);
    } catch {
      throw new AbortError();
    }
    return this.makeRequest(options, retriesRemaining - 1, retryOf);
  }
}

export type { AuthSource, RequestBody, HttpMethod, RequestOptions, TransportOptions, ParsedResult };
export { Transport, joinUrl, applyQuery, isStreamBody, mergeHeaderLayers, safeJson, TIMED_OUT, ABSOLUTE_URL };
