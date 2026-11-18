// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł odczytu odpowiedzi. Odpowiada za zamianę surowej odpowiedzi HTTP na wartość: brak treści
// dla 204, surowa odpowiedź dla trybu binarnego i strumienia, JSON według typu treści z dopiskiem
// identyfikatorów żądania, w pozostałych przypadkach tekst.

// --- Wynik żądania przekazywany do parsowania ---
/** Opcje istotne dla parsowania: strumień i tryb binarny. */
interface ParseOptions {
  stream?: boolean;
  binaryResponse?: boolean;
}

/** Wynik udanego żądania: odpowiedź, opcje, kontroler, dane dziennika i numer próby od zera. */
interface RequestResult<O extends ParseOptions = ParseOptions> {
  response: Response;
  options: O;
  controller: AbortController;
  requestLogId: string;
  retryOfRequestLogId: string | undefined;
  startTime: number;
  attempt: number;
}

// --- Rozpoznanie typu treści i dopisanie identyfikatorów ---
/** Zwraca prawdę, gdy typ treści to JSON (`application/json` albo zakończony `+json`). */
function isJsonContentType(contentType: string | null): boolean {
  const base = contentType?.split(";")[0]?.trim() ?? "";
  return base.includes("application/json") || base.endsWith("+json");
}

/**
 * Dla obiektu niebędącego tablicą dopisuje nieenumerowalne pola `_request_id` i `_workspace_id`
 * z nagłówków odpowiedzi. Wartości puste, prymitywy i tablice wracają bez zmian.
 */
function attachResponseIds<T>(value: T, response: Response): T {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  Object.defineProperty(value, "_request_id", { value: response.headers.get("request-id"), enumerable: false, configurable: true });
  Object.defineProperty(value, "_workspace_id", {
    value: response.headers.get("anthropic-workspace-id"),
    enumerable: false,
    configurable: true,
  });
  return value;
}

// --- Parsowanie odpowiedzi ---
/**
 * Zamienia odpowiedź na wartość: dla strumienia i trybu binarnego zwraca odpowiedź bez odczytu,
 * dla 204 zwraca `null`, dla JSON z `content-length: 0` zwraca `undefined`, dla JSON parsuje
 * i dopisuje identyfikatory, w pozostałych przypadkach zwraca tekst.
 */
async function parseResponse(response: Response, options: ParseOptions): Promise<unknown> {
  if (options.stream || options.binaryResponse) return response;
  if (response.status === 204) return null;
  if (isJsonContentType(response.headers.get("content-type"))) {
    if (response.headers.get("content-length") === "0") return undefined;
    return attachResponseIds(await response.json(), response);
  }
  return response.text();
}

export type { ParseOptions, RequestResult };
export { isJsonContentType, attachResponseIds, parseResponse };
