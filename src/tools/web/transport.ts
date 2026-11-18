// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pojedynczego żądania HTTP. Odpowiada za połączenie z zatwierdzonym adresem IP przez opcję
// `lookup` (nazwa hosta tylko w nagłówku Host i SNI), odczyt treści z dekompresją strumieniową
// i limitem bajtów, mapowanie błędów gniazda i TLS oraz łączny limit czasu jednego kroku.

import http from "node:http";
import https from "node:https";
import type { IncomingMessage } from "node:http";
import zlib from "node:zlib";
import type { Clock } from "../../shared/index.ts";
import type { FetchConfig } from "./config.ts";
import { WebError } from "./url.ts";
import type { Resolver, Target } from "./url.ts";
import { DEFAULT_ACCEPT, REDIRECT_STATUSES } from "./protocol.ts";
import type { WebResponse } from "./protocol.ts";

// --- Plan żądania ---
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
}

// --- Pomocnicze: czas, nagłówki, dekoder ---
/** Milisekundy do końca łącznego limitu; po jego upływie błąd network bez powtórzenia. */
function remaining(plan: RequestPlan): number {
  const left = plan.deadline - plan.clock.monotonicNow();
  if (left <= 0) throw new WebError("network", "Download timed out.");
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
 * Dekoder strumieniowy dla Content-Encoding; `undefined` dla treści bez kompresji; nieznane →
 * binary.
 */
function decoder(encoding: string): zlib.Gunzip | zlib.Inflate | undefined {
  const name = encoding.trim().toLowerCase();
  if (name === "gzip" || name === "x-gzip") return zlib.createGunzip();
  if (name === "deflate") return zlib.createInflate();
  if (name === "" || name === "identity") return undefined;
  throw new WebError("binary", "Unsupported content encoding (" + name + ").");
}

/** Zamienia błąd gniazda albo TLS na `WebError`; po upływie limitu każdy błąd oznacza timeout. */
function networkError(failure: unknown, plan: RequestPlan, phase: "connect" | "body"): WebError {
  const code = typeof failure === "object" && failure !== null && "code" in failure ? String((failure as { code: unknown }).code) : "";
  const expired = plan.clock.monotonicNow() >= plan.deadline;
  if (expired) return new WebError("network", phase === "body" ? "Download timed out." : "Timed out waiting for a response.", "", true);
  if (/^(ERR_TLS|CERT_|DEPTH_ZERO|UNABLE_TO_|SELF_SIGNED|EPROTO|HOSTNAME_MISMATCH|ERR_SSL)/.test(code))
    return new WebError("network", "TLS error (" + code + ").");
  if (code === "ECONNREFUSED" || code === "EHOSTUNREACH" || code === "ENETUNREACH")
    return new WebError("network", "No connection to the host (" + code + ").", "", true);
  if (code === "ETIMEDOUT") return new WebError("network", "Connection timed out.", "", true);
  if (phase === "body") return new WebError("network", "The connection was interrupted during download.", "", true);
  return new WebError("network", "Connection error (" + (code || (failure instanceof Error ? failure.message : "unknown")) + ").", "", true);
}

// --- Odczyt treści z dekompresją i limitem ---
/**
 * Czyta treść odpowiedzi porcjami, dekompresuje strumieniowo i gromadzi najwyżej `limit` + 1 bajtów
 * po dekompresji; zwraca (treść, czy ucięto). Uszkodzona kompresja bez odebranej treści to błąd
 * binary, po części treści — treść częściowa.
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
      inflater.on("error", () => (size > 0 ? finish() : fail(new WebError("binary", "The content has invalid compression."))));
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

// --- Jedno żądanie ---
/**
 * Wysyła jedno żądanie do zatwierdzonych adresów IP w granicach pozostałego limitu czasu; czyta
 * nagłówki i (poza HEAD, 204, 304 i podążanym przekierowaniem) treść. Zegar wymusza zamknięcie
 * zawieszonego połączenia po upływie limitu.
 */
function singleRequest(target: Target, ips: string[], headers: Record<string, string>, plan: RequestPlan): Promise<WebResponse> {
  const left = remaining(plan);
  const started = plan.clock.monotonicNow();
  const transport = target.scheme === "https" ? https : http;
  const timeout = (): WebError => new WebError("network", "Download timed out.", "", true);
  return new Promise((resolve, reject) => {
    let settled = false;
    let aborted = false;
    const req = transport.request({
      host: target.host,
      port: target.port,
      path: target.pathQuery,
      method: plan.method,
      headers,
      ...(plan.ca !== undefined ? { ca: plan.ca } : {}),
      lookup: (_host, _options, callback) => {
        const records = ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
        (callback as (error: null, addresses: Array<{ address: string; family: number }>) => void)(null, records);
      },
    });
    const abort = (): void => {
      aborted = true;
      req.destroy();
    };
    const cancel = plan.clock.setTimeout(abort, left, { unref: true });
    const settle = (action: () => void): void => {
      if (settled) return;
      settled = true;
      cancel();
      action();
    };
    req.on("error", (error) => settle(() => reject(aborted ? timeout() : networkError(error, plan, "connect"))));
    req.on("response", (res) => {
      const rawList = res.rawHeaders;
      const raw: Array<[string, string]> = [];
      for (let index = 0; index + 1 < rawList.length; index += 2) raw.push([rawList[index]!, rawList[index + 1]!]);
      const merged = mergeHeaders(raw);
      const status = res.statusCode ?? 0;
      const redirecting = REDIRECT_STATUSES.includes(status) && "location" in merged;
      const hasBody = plan.method !== "HEAD" && status !== 204 && status !== 304 && !(redirecting && plan.follow);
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
        elapsedMs: Math.round(plan.clock.monotonicNow() - started),
        version: res.httpVersion || "1.1",
      });
      if (!hasBody) {
        res.resume();
        settle(() => resolve(build(new Uint8Array(0), false)));
        return;
      }
      let reading: Promise<[Uint8Array, boolean]>;
      try {
        reading = readBody(res, merged["content-encoding"] ?? "", plan, abort);
      } catch (failure) {
        res.resume();
        settle(() => reject(failure instanceof WebError ? failure : networkError(failure, plan, "body")));
        return;
      }
      reading.then(
        ([body, truncated]) => settle(() => resolve(build(body, truncated))),
        (error: WebError) => settle(() => reject(aborted ? timeout() : error)),
      );
    });
    req.end();
  });
}


export { remaining, notify, mergeHeaders, chainHeaders, singleRequest, networkError };
export type { RequestPlan };
