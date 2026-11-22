// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: transport (sektor SDK Danaco Code).
// Odpowiedzialność: moduł prowadzi pętlę pojedynczego żądania do API: ustala adres oraz nagłówki,
//   wykonuje wywołanie fetch z limitem czasu do chwili odebrania nagłówków odpowiedzi, podejmuje
//   decyzję o ponowieniu na podstawie nagłówka retry-after albo opóźnienia wykładniczego,
//   klasyfikuje błędy oraz zapisuje w dzienniku każdą próbę, zachowując kolejność i semantykę
//   protokołu. Czas trwania każdej próby i zużycie tokenów odczytane z odpowiedzi są przekazywane
//   zarejestrowanym obserwatorom transportu, którzy nie wpływają na przebieg żądania.
// Zależności: sektor współdzielony, moduł nagłówków, hierarchia błędów, normalizacja błędów oraz
//   reguły ponawiania.

import { DanacoError, sleep, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { buildHeaders, headersToObject, platformHeaders } from "./headers.ts";
import type { AuthPath, HeaderEntries, RuntimeInfo } from "./headers.ts";
import { AbortError, ConnectionError, TimeoutError, generateError, isAbortLike } from "./errors.ts";
import { normalizeError } from "./error-normalize.ts";
import { gatewayAccessError, isGatewayAccessStatus } from "./gateway-access.ts";
import { newAuthFlags, shouldRetry } from "./retry.ts";
import type { AuthFlags } from "./retry.ts";
import { retryAfterMs } from "./retry-after.ts";
import { retryDelayMs } from "./retry-delay.ts";
import type { SectorKeys } from "./keys.ts";
import { pathKindForAuthKind, resolveWireContract } from "./auth-contract.ts";
import { correlationSuffix, maskHeaders, noopLogger, requestLogId, retryOfSuffix } from "./log.ts";
import type { Logger } from "./log.ts";
import { composeMiddleware, isFetchError, middlewareContext } from "./middleware.ts";
import type { FetchFunction, Middleware } from "./middleware.ts";
import { parseResponse } from "./response.ts";
import type { RequestResult } from "./response.ts";

/**
 * Typ dotyczy: źródło ścieżki logowania na każdą próbę. `usesTokenCache` włącza regułę jednorazowego
 * odświeżenia po 401, a `invalidate` unieważnia zapamiętany token.
 */
interface AuthSource {
  readonly usesTokenCache: boolean;
  path(): Promise<AuthPath>;
  invalidate(): void;
}

/** Typ dotyczy: treść żądania: napis JSON, bajty, strumień bajtów albo brak treści. */
type RequestBody = string | Uint8Array | ReadableStream<Uint8Array> | null | undefined;

/** Typ dotyczy: metoda HTTP zapisana małymi literami, zgodnie z wymaganiem protokołu. */
type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

/**
 * Typ dotyczy: opcje jednego żądania. `timeoutMs` równe 0 jest wartością jawną (nie zastępowaną domyślną);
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

/** Typ dotyczy: zależności transportu; wszystkie wstrzykiwalne, z systemowymi wartościami domyślnymi. */
interface TransportOptions {
  keys: SectorKeys;
  auth: AuthSource;
  /** Adres bazowy; bez niego transport użyje adresu API, a w jego braku adresu bramy. */
  baseUrl?: string;
  /** Prawda (domyślnie), gdy żądania idą przez bramę; fałsz wskazuje połączenie wprost. */
  viaGateway?: boolean;
  fetch?: FetchFunction;
  clock?: Clock;
  logger?: Logger;
  middleware?: readonly Middleware[];
  random?: () => number;
  defaultHeaders?: Record<string, string | null>;
  runtime?: RuntimeInfo;
}

/** Typ dotyczy: wynik żądania po parsowaniu: wartość i surowy rezultat próby. */
interface ParsedResult {
  data: unknown;
  result: RequestResult<RequestOptions>;
}

/**
 * Typ dotyczy: obserwacja pojedynczej próby żądania przekazywana obserwatorom transportu. Zawiera metodę, hosta
 * i ścieżkę adresu bez parametrów zapytania, kod odpowiedzi (nieobecny przy błędzie połączenia),
 * czas trwania próby do odebrania nagłówków, numer próby oraz wynik próby.
 */
interface TransportObservation {
  readonly method: string;
  readonly host: string;
  readonly path: string;
  readonly status?: number;
  readonly durationMs: number;
  readonly attempt: number;
  readonly outcome: "ok" | "http_error" | "network_error" | "timeout";
}

/** Typ dotyczy: zużycie tokenów odczytane z treści odpowiedzi na żądanie. */
interface TransportUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cacheReadTokens?: number;
  readonly cacheCreationTokens?: number;
}

/**
 * Typ dotyczy: obserwator transportu. Metoda `request` jest wywoływana po każdej próbie żądania, a `usage` po
 * sparsowaniu odpowiedzi zawierającej zużycie tokenów. Obserwator nie wpływa na przebieg żądania;
 * wyjątki zgłaszane przez obserwatora są pochłaniane.
 */
interface TransportObserver {
  request?(observation: TransportObservation): void;
  usage?(usage: TransportUsage): void;
}

/** Zarejestrowani obserwatorzy transportu; pusty zbiór oznacza brak jakiegokolwiek narzutu pomiaru. */
const observers = new Set<TransportObserver>();

/**
 * Rejestruje obserwatora wszystkich transportów procesu.
 *
 * @param observer Obserwator otrzymujący obserwacje prób żądań i zużycia tokenów.
 * @returns Funkcja wyrejestrowująca obserwatora; wielokrotne wywołanie nie ma dodatkowego skutku.
 */
function registerTransportObserver(observer: TransportObserver): () => void {
  observers.add(observer);
  return () => void observers.delete(observer);
}

/** Zamienia adres żądania na hosta i ścieżkę bez parametrów zapytania; adres niepoprawny daje puste pola. */
function splitUrl(url: string): { host: string; path: string } {
  try {
    const parsed = new URL(url);
    return { host: parsed.host, path: parsed.pathname };
  } catch {
    return { host: "", path: "" };
  }
}

/** Przekazuje obserwację próby żądania obserwatorom; bez obserwatorów nie wykonuje żadnej pracy. */
function observeAttempt(url: string, method: string, attempt: number, durationMs: number, outcome: TransportObservation["outcome"], status?: number): void {
  if (observers.size === 0) return;
  const observation: TransportObservation = { method, ...splitUrl(url), ...(status !== undefined ? { status } : {}), durationMs, attempt, outcome };
  for (const observer of observers) {
    try {
      observer.request?.(observation);
    } catch {}
  }
}

/** Odczytuje zużycie tokenów z sparsowanej odpowiedzi i przekazuje je obserwatorom. */
function observeUsage(data: unknown): void {
  if (observers.size === 0 || typeof data !== "object" || data === null) return;
  const usage = (data as { usage?: Record<string, unknown> }).usage;
  if (typeof usage !== "object" || usage === null) return;
  const count = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
  const inputTokens = count(usage["input_tokens"]);
  const outputTokens = count(usage["output_tokens"]);
  const cacheReadTokens = count(usage["cache_read_input_tokens"]);
  const cacheCreationTokens = count(usage["cache_creation_input_tokens"]);
  const reading: TransportUsage = {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheCreationTokens !== undefined ? { cacheCreationTokens } : {}),
  };
  for (const observer of observers) {
    try {
      observer.usage?.(reading);
    } catch {}
  }
}

/** Rozpoznaje adres bezwzględny po schemacie na początku. */
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

/** Stała dotyczy: wzorzec komunikatu błędu świadczącego o przekroczeniu limitu czasu. */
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

/** Zwraca prawdę dla treści będącej strumieniem bajtów (taka treść wyłącza ponowienia). */
function isStreamBody(body: RequestBody): body is ReadableStream<Uint8Array> {
  return typeof ReadableStream !== "undefined" && body instanceof ReadableStream;
}

/**
 * Funkcja scala warstwy nagłówków w kolejności podania. Późniejsza warstwa nadpisuje wcześniejszą,
 * wartość `null` usuwa nagłówek, a `undefined` jest pomijane. Nazwy są porównywane małymi literami.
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

/**
 * Klasa dotyczy: transport żądań do API. Jedna instancja obsługuje wiele żądań; stan ponowień i flagi
 * uwierzytelnienia są trzymane per obiekt opcji żądania i przeżywają kolejne próby.
 */
class Transport {
  readonly #keys: SectorKeys;
  readonly #auth: AuthSource;
  readonly #baseUrl: string;
  readonly #viaGateway: boolean;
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
    const base = options.baseUrl;
    // Brak adresu bazowego jest błędem konfiguracji z instrukcją; transport nie wywodzi adresu z niczego innego.
    if (!base) throw new DanacoError("MISSING_BASE_URL", "No API base URL is configured: the address of the danaco-code interface is missing.");
    this.#baseUrl = base;
    this.#viaGateway = options.viaGateway ?? true;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#clock = options.clock ?? systemClock;
    this.#logger = options.logger ?? noopLogger;
    this.#middleware = options.middleware ?? [];
    this.#random = options.random ?? Math.random;
    this.#defaultHeaders = options.defaultHeaders ?? {};
    const runtime = options.runtime ?? { platform: globalThis.process?.platform ?? "", arch: globalThis.process?.arch ?? "", version: globalThis.process?.version ?? "" };
    this.#platform = platformHeaders(runtime, options.keys.packageVersion);
  }

  /** Metoda dotyczy: adres bazowy żądań, rozstrzygnięty przy tworzeniu transportu. */
  get baseUrl(): string {
    return this.#baseUrl;
  }

  /**
   * Prawda, gdy żądania idą przez bramę: nazwa modelu zostaje wtedy aliasem klienta, a przedrostek
   * dostawcy ustala brama. Fałsz oznacza połączenie wprost, w którym przedrostek ustawia klient.
   */
  get viaGateway(): boolean {
    return this.#viaGateway;
  }

  /** Metoda dotyczy: domyślny limit czasu żądania w milisekundach, z ustawień sektora. */
  get defaultTimeoutMs(): number {
    return this.#keys.requestTimeoutSeconds * 1000;
  }

  buildUrl(options: RequestOptions): string {
    return applyQuery(joinUrl(this.#baseUrl, options.path), options.query).toString();
  }

  /** Wykonuje żądanie i parsuje odpowiedź według typu treści i opcji. */
  async request(options: RequestOptions): Promise<ParsedResult> {
    const result = await this.makeRequest(options, null, undefined);
    const data = await parseResponse(result.response, options);
    observeUsage(data);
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
    const { url, init, headers, accessKey } = await this.#buildRequest(options, flags, maxRetries - retriesRemaining);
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
      observeAttempt(url, method, maxRetries - retriesRemaining, this.#clock.now() - startTime, timedOut ? "timeout" : "network_error");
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
    observeAttempt(response.url || url, method, maxRetries - retriesRemaining, durationMs, response.ok ? "ok" : "http_error", response.status);
    const outcome = response.ok ? "succeeded" : "failed";
    const prefix = `[${requestLogId_}${retryOfSuffix(retryOf)}${correlationSuffix(response.headers)}] ${method} ${response.url || url} ${outcome} with status ${response.status} in ${durationMs}ms`;
    if (!response.ok) {
      // Odmowa dostępu konta przez interfejs (401, 402, 403) nie jest ponawiana: ten sam klucz daje ten sam wynik; wyjątkiem jest pierwszy 401 przy odnawialnym tokenie logowania.
      const refreshable = response.status === 401 && flags.usedTokenCache && !flags.didRefreshFor401;
      const accessDenied = accessKey !== undefined && isGatewayAccessStatus(response.status) && !refreshable;
      const decision = accessDenied ? { retry: false, invalidateToken: false } : shouldRetry(response.status, response.headers, flags);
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
      throw accessDenied ? gatewayAccessError(response.status, errorJson ?? text, response.headers, accessKey) : generateError(response.status, errorJson ?? text, response.headers);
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
   * Buduje adres, nagłówki i parametry fetch jednej próby; późniejsza warstwa nagłówków wygrywa.
   * Wersję API i wymuszone flagi beta wyznacza tor z rodzaju poświadczenia próby.
   */
  async #buildRequest(
    options: RequestOptions,
    flags: AuthFlags,
    retryCount: number,
  ): Promise<{ url: string; init: RequestInit; headers: Record<string, string>; accessKey: string | undefined }> {
    const auth = await this.#auth.path();
    if (this.#auth.usesTokenCache && (auth.kind === "token" || auth.kind === "danacoUser")) flags.usedTokenCache = true;
    const requestBetas = (options.betas ?? this.#keys.apiBetas).filter((beta) => beta.length > 0);
    const contract = resolveWireContract({
      pathKind: pathKindForAuthKind(auth.kind),
      apiVersion: this.#keys.apiVersion,
      configuredBetas: requestBetas,
      subscriptionBetas: (this.#keys as SectorKeys & { subscriptionBetas?: string[] }).subscriptionBetas ?? [],
    });
    const base = headersToObject(
      buildHeaders({
        auth,
        apiVersion: contract.apiVersion,
        userAgent: this.#keys.requestAgent,
        retryCount,
        ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
        platform: this.#platform,
      }),
    );
    const bodyHeaders = typeof options.body === "string" ? { "content-type": options.bodyContentType ?? "application/json" } : undefined;
    const betas = [...new Set([...contract.requiredBetas, ...requestBetas])];
    const betaHeaders = betas.length > 0 ? { "anthropic-beta": betas.join(",") } : undefined;
    const sessionHeaders: Record<string, string> = {};
    if (options.parentSession) sessionHeaders["x-danaco-parent-session"] = options.parentSession;
    if (options.requestId) sessionHeaders["x-danaco-request-id"] = options.requestId;
    const headers = mergeHeaderLayers(base, this.#defaultHeaders, bodyHeaders, betaHeaders, options.headers, sessionHeaders);
    const init: RequestInit = { method: options.method.toUpperCase(), headers };
    if (options.body) init.body = options.body;
    if (isStreamBody(options.body)) (init as RequestInit & { duplex: "half" }).duplex = "half";
    return { url: this.buildUrl(options), init, headers, accessKey: auth.kind === "danacoUser" ? auth.token : undefined };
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

export type { AuthSource, RequestBody, HttpMethod, RequestOptions, TransportOptions, ParsedResult, TransportObservation, TransportUsage, TransportObserver };
export { Transport, registerTransportObserver, joinUrl, applyQuery, isStreamBody, mergeHeaderLayers, safeJson, TIMED_OUT, ABSOLUTE_URL };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
