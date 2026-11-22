// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: response (sektor SDK Danaco Code).
// Odpowiedzialność: moduł zamienia odpowiedź HTTP na wartość wyniku: zwraca wartość pustą dla kodu
//   stanu 204, surową odpowiedź dla trybu binarnego oraz strumienia, dokument JSON wraz
//   z identyfikatorami żądania, a w pozostałych przypadkach treść tekstową.
// Zależności: brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.

/** Opcje parsowania odpowiedzi: tryb strumienia oraz odpowiedź binarna. */
interface ParseOptions {
  stream?: boolean;
  binaryResponse?: boolean;
}

/** Wynik udanego żądania; numer próby liczony od zera. */
interface RequestResult<O extends ParseOptions = ParseOptions> {
  response: Response;
  options: O;
  controller: AbortController;
  requestLogId: string;
  retryOfRequestLogId: string | undefined;
  startTime: number;
  attempt: number;
}

/** Sprawdza, czy typ zawartości oznacza dane JSON. */
function isJsonContentType(contentType: string | null): boolean {
  const base = contentType?.split(";")[0]?.trim() ?? "";
  return base.includes("application/json") || base.endsWith("+json");
}

/** Dopisuje nieenumerowalne `_request_id` i `_workspace_id` do obiektów (nie tablic). */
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

/**
 * Parsuje odpowiedź zależnie od opcji i typu zawartości: strumień lub dane binarne zwraca bez
 * zmian, status 204 daje `null`, JSON jest dekodowany, pozostałe odpowiedzi są zwracane jako
 * tekst.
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
