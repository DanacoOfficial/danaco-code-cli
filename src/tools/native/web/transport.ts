// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/transport (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł stanowi warstwę transportową żądań HTTP i HTTPS: wysyła
//   pojedyncze żądanie do zatwierdzonych adresów IP, strumieniowo dekompresuje treść
//   odpowiedzi, scala nagłówki oraz mapuje błędy połączenia na kody błędów sieci.
// Zależności: moduły standardowe `node:http`, `node:https` i `node:zlib`, typ `Clock` z
//   sektora współdzielonego narzędzi natywnych oraz moduły `config` i `url` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import http from "node:http";
import https from "node:https";
import type { ClientRequest, IncomingMessage } from "node:http";
import zlib from "node:zlib";
import type { Clock } from "../core/index.ts";
import type { FetchConfig } from "./config.ts";
import { WebError } from "./url.ts";
import type { Resolver, Target } from "./url.ts";

/** Domyślna wartość nagłówka Accept wysyłanego w żądaniach pobierania. */
const DEFAULT_ACCEPT = "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5";
/** Kody odpowiedzi HTTP oznaczające przekierowanie. */
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
/** Kody odpowiedzi HTTP, po których żądanie może zostać ponowione. */
const RETRY_STATUSES = [429, 502, 503, 504];
/** Dostępne tryby korzystania z pamięci podręcznej: użycie, ponowna walidacja, pominięcie i wyłącznie pamięć. */
const CACHE_MODES = ["use", "revalidate", "bypass", "only"] as const;

/** Tryb korzystania z pamięci podręcznej. */
type CacheMode = (typeof CACHE_MODES)[number];

/** Odpowiedź HTTP po przekierowaniach; `cache` przyjmuje miss, hit, revalidated albo bypass. */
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

/** Parametry wspólne wszystkich kroków przekierowań i powtórzeń jednego pobrania. */
interface RequestPlan {
  method: string;
  headers: Record<string, string>;
  follow: boolean;
  maxBytes: number;
  conditional: Record<string, string>;
  deadline: number;
  clock: Clock;
  resolver: Resolver | undefined;
  onProgress: ((received: number, total: number | undefined) => void) | undefined;
  onRetry: ((attempt: number, attempts: number, reason: string) => void) | undefined;
  ca: string | undefined;
  signal: AbortSignal | undefined;
  /** Funkcja wysyłająca jedno żądanie; bez niej `singleRequest` (podmieniana w testach polityki sieci). */
  send?: Sender;
}

/** Wysyła jedno żądanie do adresów IP zatwierdzonych przez politykę sieci. */
type Sender = (target: Target, ips: string[], headers: Record<string, string>, plan: RequestPlan) => Promise<WebResponse>;

/** Milisekundy do końca łącznego limitu; po jego upływie błąd network bez powtórzenia. */
function remaining(plan: RequestPlan): number {
  const left = plan.deadline - plan.clock.monotonicNow();
  if (left <= 0) throw new WebError("network", "Przekroczono czas pobierania.");
  return left;
}

/** Wywołuje hak postępu; błąd haka nie przerywa pobierania. */
function notify<A extends unknown[]>(hook: ((...args: A) => void) | undefined, ...args: A): void {
  if (hook === undefined) return;
  try {
    hook(...args);
  } catch {
    return;
  }
}

/**
 * Łączy surowe nagłówki w mapę małymi literami; powtórzone przecinkiem, `set-cookie` nową linią.
 */
function mergeHeaders(raw: Array<[string, string]>): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const [name, value] of raw) {
    const lowered = name.toLowerCase();
    const separator = lowered === "set-cookie" ? "\n" : ", ";
    merged[lowered] = lowered in merged ? merged[lowered] + separator + value : value;
  }
  return merged;
}

/**
 * Nagłówki jednego kroku: domyślne, pole `headers` w zapisie Capitalized-Words i nagłówki
 * warunkowe.
 */
function chainHeaders(cfg: FetchConfig, custom: Record<string, string>, conditional: Record<string, string> | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": cfg.userAgent,
    Accept: DEFAULT_ACCEPT,
    Connection: "close",
    "Accept-Encoding": cfg.compression ? "gzip, deflate" : "identity",
  };
  for (const [name, value] of Object.entries(custom))
    headers[name.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("-")] = value;
  return { ...headers, ...(conditional ?? {}) };
}

/**
 * Dekoder strumieniowy dla Content-Encoding; `undefined` dla treści bez kompresji, a dla kodowania nieznanego
 * błąd `binary`.
 */
function decoder(encoding: string): zlib.Gunzip | zlib.Inflate | undefined {
  const name = encoding.trim().toLowerCase();
  if (name === "gzip" || name === "x-gzip") return zlib.createGunzip();
  if (name === "deflate") return zlib.createInflate();
  if (name === "" || name === "identity") return undefined;
  throw new WebError("binary", "Nieobsługiwane kodowanie treści (" + name + ").");
}

/** Błąd zatrzymania zadania sygnałem anulowania; bez powtórzeń. */
function stoppedError(): WebError {
  return new WebError("stopped", "Pobieranie zatrzymane.");
}

/**
 * Przekształca awarię połączenia w błąd warstwy sieciowej, rozróżniając przekroczenie czasu, błąd TLS i pozostałe błędy.
 *
 * @param failure Przechwycona awaria.
 * @param plan Plan żądania wraz z zegarem i terminem.
 * @param phase Faza pobierania: nawiązanie połączenia albo odczyt treści.
 * @returns Błąd warstwy sieciowej opisujący awarię.
 */
function networkError(failure: unknown, plan: RequestPlan, phase: "connect" | "body"): WebError {
  const code = typeof failure === "object" && failure !== null && "code" in failure ? String((failure as { code: unknown }).code) : "";
  const expired = plan.clock.monotonicNow() >= plan.deadline;
  if (expired) return new WebError("network", phase === "body" ? "Przekroczono czas pobierania." : "Przekroczono czas oczekiwania na odpowiedź.", "", true);
  if (/^(ERR_TLS|CERT_|DEPTH_ZERO|UNABLE_TO_|SELF_SIGNED|EPROTO|HOSTNAME_MISMATCH|ERR_SSL)/.test(code))
    return new WebError("network", "Błąd TLS (" + code + ").");
  if (code === "ECONNREFUSED" || code === "EHOSTUNREACH" || code === "ENETUNREACH")
    return new WebError("network", "Brak połączenia z hostem (" + code + ").", "", true);
  if (code === "ETIMEDOUT") return new WebError("network", "Przekroczono czas połączenia.", "", true);
  if (phase === "body") return new WebError("network", "Połączenie zostało przerwane w trakcie pobierania.", "", true);
  return new WebError("network", "Błąd połączenia (" + (code || (failure instanceof Error ? failure.message : "nieznany")) + ").", "", true);
}

/**
 * Czyta treść odpowiedzi porcjami, dekompresuje strumieniowo i gromadzi najwyżej `limit` + 1
 * bajtów po dekompresji; zwraca (treść, czy ucięto). Uszkodzona kompresja bez odebranej treści to
 * błąd binary, po części treści — treść częściowa.
 */
function readBody(res: IncomingMessage, encoding: string, plan: RequestPlan, abort: () => void): Promise<[Uint8Array, boolean]> {
  const limit = plan.maxBytes;
  const inflater = decoder(encoding);
  const parts: Uint8Array[] = [];
  let size = 0;
  let received = 0;
  const declared = res.headers["content-length"];
  const total = declared !== undefined && /^\d+$/.test(declared) ? Number(declared) : undefined;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      const truncated = size > limit;
      const body = Buffer.concat(parts.map((part) => Buffer.from(part)), size).subarray(0, Math.min(size, limit));
      resolve([new Uint8Array(body), truncated]);
    };
    const fail = (error: WebError): void => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const push = (chunk: Uint8Array): void => {
      if (size > limit) return;
      parts.push(chunk);
      size += chunk.length;
      if (size > limit) {
        abort();
        if (inflater) inflater.destroy();
        finish();
      }
    };
    if (inflater) {
      inflater.on("data", (chunk: Uint8Array) => push(chunk));
      inflater.on("error", () => (size > 0 ? finish() : fail(new WebError("binary", "Treść ma uszkodzoną kompresję."))));
      inflater.on("end", finish);
    }
    res.on("data", (chunk: Uint8Array) => {
      received += chunk.length;
      notify(plan.onProgress, received, total);
      if (inflater) inflater.write(chunk);
      else push(chunk);
    });
    res.on("end", () => (inflater ? inflater.end() : finish()));
    res.on("aborted", () => fail(networkError({ code: "ECONNRESET" }, plan, "body")));
    res.on("error", (error) => (size > 0 && plan.clock.monotonicNow() < plan.deadline ? finish() : fail(networkError(error, plan, "body"))));
  });
}

/**
 * Funkcja `lookup` połączenia: zwraca wyłącznie adresy zatwierdzone przez politykę sieci, więc
 * połączenie nie rozwiązuje nazwy ponownie (ochrona przed zmianą adresu po kontroli).
 */
function pinnedLookup(ips: string[]): (host: string, options: unknown, callback: unknown) => void {
  return (_host, _options, callback) => {
    const records = ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    (callback as (error: null, addresses: Array<{ address: string; family: number }>) => void)(null, records);
  };
}

/** Rozstrzygnięcie jednego żądania: wykonywane raz, z zegarem limitu czasu i sygnałem zatrzymania. */
interface Exchange {
  settle(action: () => void): void;
  abort(): void;
  failure(error: unknown, phase: "connect" | "body"): WebError;
}

function openExchange(req: ClientRequest, plan: RequestPlan, left: number): Exchange {
  let settled = false;
  let aborted = false;
  let stopped = false;
  const abort = (): void => {
    aborted = true;
    req.destroy();
  };
  const cancel = plan.clock.setTimeout(abort, left, { unref: true });
  const onStop = (): void => {
    stopped = true;
    req.destroy();
  };
  plan.signal?.addEventListener("abort", onStop, { once: true });
  return {
    abort,
    settle(action) {
      if (settled) return;
      settled = true;
      cancel();
      plan.signal?.removeEventListener("abort", onStop);
      action();
    },
    failure(error, phase) {
      if (stopped) return stoppedError();
      if (aborted) return new WebError("network", "Przekroczono czas pobierania.", "", true);
      return error instanceof WebError ? error : networkError(error, plan, phase);
    },
  };
}

function headerPairs(res: IncomingMessage): Array<[string, string]> {
  const rawList = res.rawHeaders;
  const raw: Array<[string, string]> = [];
  for (let index = 0; index + 1 < rawList.length; index += 2) raw.push([rawList[index]!, rawList[index + 1]!]);
  return raw;
}

/** Czy odpowiedź ma treść do odczytu: nie dla HEAD, 204, 304 i przekierowania, za którym żądanie podąża. */
function expectsBody(plan: RequestPlan, status: number, headers: Record<string, string>): boolean {
  if (plan.method === "HEAD" || status === 204 || status === 304) return false;
  return !(REDIRECT_STATUSES.includes(status) && "location" in headers && plan.follow);
}

/** Dane jednego żądania potrzebne przy odbiorze odpowiedzi. */
interface Reception {
  target: Target;
  plan: RequestPlan;
  started: number;
  exchange: Exchange;
  resolve: (response: WebResponse) => void;
  reject: (error: WebError) => void;
}

/** Odbiera odpowiedź: nagłówki, a gdy odpowiedź ma treść, także treść w granicach limitu bajtów. */
function receive(res: IncomingMessage, reception: Reception): void {
  const { target, plan, exchange, resolve, reject } = reception;
  const raw = headerPairs(res);
  const merged = mergeHeaders(raw);
  const status = res.statusCode ?? 0;
  const build = (body: Uint8Array, truncated: boolean): WebResponse => ({
    status,
    reason: res.statusMessage ?? "",
    url: target.url,
    headers: merged,
    rawHeaders: raw,
    body,
    truncated,
    redirects: [],
    cache: "miss",
    elapsedMs: Math.round(plan.clock.monotonicNow() - reception.started),
    version: res.httpVersion || "1.1",
  });
  if (!expectsBody(plan, status, merged)) {
    res.resume();
    exchange.settle(() => resolve(build(new Uint8Array(0), false)));
    return;
  }
  let reading: Promise<[Uint8Array, boolean]>;
  try {
    reading = readBody(res, merged["content-encoding"] ?? "", plan, exchange.abort);
  } catch (failure) {
    res.resume();
    exchange.settle(() => reject(failure instanceof WebError ? failure : networkError(failure, plan, "body")));
    return;
  }
  reading.then(
    ([body, truncated]) => exchange.settle(() => resolve(build(body, truncated))),
    (error: WebError) => exchange.settle(() => reject(exchange.failure(error, "body"))),
  );
}

/**
 * Wysyła jedno żądanie do zatwierdzonych adresów IP w granicach pozostałego limitu czasu; czyta
 * nagłówki i (poza HEAD, 204, 304 i podążanym przekierowaniem) treść. Zegar wymusza zamknięcie
 * zawieszonego połączenia po upływie limitu.
 */
function singleRequest(target: Target, ips: string[], headers: Record<string, string>, plan: RequestPlan): Promise<WebResponse> {
  const left = remaining(plan);
  const started = plan.clock.monotonicNow();
  if (plan.signal?.aborted) return Promise.reject(stoppedError());
  const transport = target.scheme === "https" ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request({
      host: target.host,
      port: target.port,
      path: target.pathQuery,
      method: plan.method,
      headers,
      ...(plan.ca !== undefined ? { ca: plan.ca } : {}),
      lookup: pinnedLookup(ips) as never,
      // Bez puli połączeń: połączenie z puli omija `lookup` i bywa już zamknięte przez serwer.
      agent: false,
    });
    const exchange = openExchange(req, plan, left);
    req.on("error", (error) => exchange.settle(() => reject(exchange.failure(error, "connect"))));
    req.on("response", (res) => receive(res, { target, plan, started, exchange, resolve, reject }));
    req.end();
  });
}

export { DEFAULT_ACCEPT, REDIRECT_STATUSES, RETRY_STATUSES, CACHE_MODES, remaining, notify, mergeHeaders, chainHeaders, singleRequest, networkError };
export type { RequestPlan, CacheMode, WebResponse, Sender };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
