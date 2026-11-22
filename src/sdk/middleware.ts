// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: middleware (sektor SDK Danaco Code).
// Odpowiedzialność: moduł buduje łańcuch warstw pośrednich wokół wywołania fetch wraz z kontekstem
//   leniwie parsującym odpowiedź.
// Zależności: procedura normalizacji błędów z modułu error-normalize.

import { normalizeError } from "./error-normalize.ts";

/** Żądanie w łańcuchu: adres i parametry fetch. */
interface MiddlewareRequest {
  url: string;
  init: RequestInit;
}

/**
 * Kontekst przekazywany warstwie pośredniej: opcje żądania, dziennik oraz funkcja parsowania
 * odpowiedzi.
 */
interface MiddlewareContext {
  options: unknown;
  logger: { debug(message: string, ...rest: unknown[]): void };
  parse(response: Response): Promise<unknown>;
}

/** Element łańcucha: dostaje żądanie, następny element i kontekst. */
type Middleware = (
  request: MiddlewareRequest,
  next: (request: MiddlewareRequest) => Promise<Response>,
  context: MiddlewareContext,
) => Promise<Response>;

/** Sygnatura funkcji wykonującej żądanie sieciowe. */
type FetchFunction = (url: string, init: RequestInit) => Promise<Response>;

/** Błędy rzucone przez samo wywołanie fetch. */
const fetchErrors = new WeakSet<object>();

/**
 * Sprawdza, czy błąd, także w łańcuchu przyczyn, pochodzi z samego wywołania funkcji sieciowej.
 */
function isFetchError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    if (fetchErrors.has(current)) return true;
    seen.add(current);
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Komunikat błędu zgłaszanego, gdy warstwa pośrednia zużyła treść odpowiedzi. */
const CONSUMED_BODY_MESSAGE =
  "middleware consumed the response body; use response.clone() to inspect it, or return new Response(body, response) to consume and replace it";

/** Komunikat błędu zgłaszanego przy próbie parsowania odpowiedzi o zużytej treści. */
const PARSE_CONSUMED_MESSAGE =
  "cannot ctx.parse() a response whose body was already consumed; call ctx.parse() instead of reading the body, or read via response.clone()";

/** Sprawdza, czy treść odpowiedzi została już zużyta albo jest zablokowana do odczytu. */
function bodyConsumed(response: Response): boolean {
  return response.bodyUsed || (response.body?.locked ?? false);
}

/**
 * Składa łańcuch wokół fetch (pierwszy element jest zewnętrzny); błąd z fetch jest normalizowany
 * i oznaczany, a odpowiedź o zużytym ciele po przejściu łańcucha zgłasza błąd.
 */
function composeMiddleware(fetchFunction: FetchFunction, middleware: readonly Middleware[], context: MiddlewareContext): FetchFunction {
  if (middleware.length === 0) return fetchFunction;
  const innermost = async (request: MiddlewareRequest): Promise<Response> => {
    try {
      return await fetchFunction(request.url, request.init);
    } catch (error) {
      const normalized = normalizeError(error);
      fetchErrors.add(normalized);
      throw normalized;
    }
  };
  let chain = innermost;
  for (let index = middleware.length - 1; index >= 0; index -= 1) {
    const current = middleware[index] as Middleware;
    const next = chain;
    chain = (request) => current(request, next, context);
  }
  return async (url, init) => {
    const response = await chain({ url, init });
    if (bodyConsumed(response)) throw new Error(CONSUMED_BODY_MESSAGE);
    return response;
  };
}

/** Buduje kontekst z leniwym parsowaniem na klonie odpowiedzi; wynik jest zapamiętany per odpowiedź. */
function middlewareContext(
  options: unknown,
  logger: MiddlewareContext["logger"],
  parser: (response: Response) => Promise<unknown>,
): MiddlewareContext {
  const cache = new WeakMap<Response, Promise<unknown>>();
  return {
    options,
    logger,
    parse(response) {
      if (bodyConsumed(response)) return Promise.reject(new Error(PARSE_CONSUMED_MESSAGE));
      const cached = cache.get(response);
      if (cached) return cached;
      const parsed = parser(response.clone() as unknown as Response);
      cache.set(response, parsed);
      return parsed;
    },
  };
}

export type { Middleware, MiddlewareRequest, MiddlewareContext, FetchFunction };
export { CONSUMED_BODY_MESSAGE, PARSE_CONSUMED_MESSAGE, composeMiddleware, middlewareContext, isFetchError, bodyConsumed };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
