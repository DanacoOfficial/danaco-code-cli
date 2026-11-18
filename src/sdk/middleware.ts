// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł middleware potoku. Odpowiada za kompozycję łańcucha funkcji wokół wywołania fetch
// (pierwszy element jest najbardziej zewnętrzny), kontekst z leniwym parsowaniem odpowiedzi
// i ochronę przed zużyciem ciała odpowiedzi przez middleware.

import { normalizeError } from "./error-normalize.ts";

// --- Kształt żądania, kontekstu i funkcji middleware ---
/** Żądanie przekazywane przez łańcuch: adres i parametry wywołania fetch. */
interface MiddlewareRequest {
  url: string;
  init: RequestInit;
}

/** Kontekst łańcucha: opcje żądania, dziennik i leniwe parsowanie odpowiedzi. */
interface MiddlewareContext {
  options: unknown;
  logger: { debug(message: string, ...rest: unknown[]): void };
  parse(response: Response): Promise<unknown>;
}

/** Funkcja middleware: dostaje żądanie, kolejny element łańcucha i kontekst; zwraca odpowiedź. */
type Middleware = (
  request: MiddlewareRequest,
  next: (request: MiddlewareRequest) => Promise<Response>,
  context: MiddlewareContext,
) => Promise<Response>;

/** Funkcja wykonująca właściwe wywołanie sieciowe. */
type FetchFunction = (url: string, init: RequestInit) => Promise<Response>;

// --- Oznaczanie błędów pochodzących z wywołania sieciowego ---
/** Zbiór błędów rzuconych przez samo wywołanie fetch wewnątrz łańcucha. */
const fetchErrors = new WeakSet<object>();

/** Sprawdza, czy błąd (albo którakolwiek z jego przyczyn) pochodzi z wywołania fetch. */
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

// --- Kompozycja łańcucha i ochrona ciała odpowiedzi ---
/** Komunikat błędu, gdy middleware zużyło ciało odpowiedzi zamiast zwrócić je dalej. */
const CONSUMED_BODY_MESSAGE =
  "middleware consumed the response body; use response.clone() to inspect it, or return new Response(body, response) to consume and replace it";

/** Komunikat błędu, gdy `ctx.parse` dostaje odpowiedź o zużytym ciele. */
const PARSE_CONSUMED_MESSAGE =
  "cannot ctx.parse() a response whose body was already consumed; call ctx.parse() instead of reading the body, or read via response.clone()";

/** Zwraca prawdę, gdy ciało odpowiedzi zostało odczytane albo strumień jest zablokowany. */
function bodyConsumed(response: Response): boolean {
  return response.bodyUsed || (response.body?.locked ?? false);
}

/**
 * Składa łańcuch middleware wokół fetch. Bez middleware zwraca fetch bez zmian. Pierwszy element
 * listy jest zewnętrzny, ostatni najbliżej sieci. Błąd z fetch zostaje znormalizowany i oznaczony,
 * a odpowiedź o zużytym ciele po przejściu łańcucha zgłasza błąd z dosłownym komunikatem.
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

/**
 * Buduje kontekst z leniwym parsowaniem: wynik parsowania jest zapamiętany per odpowiedź, a
 * parsowanie pracuje na klonie, więc oryginalne ciało pozostaje nietknięte. Odpowiedź o zużytym
 * ciele zgłasza błąd z dosłownym komunikatem.
 */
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
