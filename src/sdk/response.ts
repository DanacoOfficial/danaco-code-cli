// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zamiana odpowiedzi HTTP na wartość: null dla 204, surowa odpowiedź dla trybu binarnego i
// strumienia, JSON z identyfikatorami żądania, inaczej tekst.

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
