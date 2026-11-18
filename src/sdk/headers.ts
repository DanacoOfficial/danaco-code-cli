// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł nagłówków żądania. Odpowiada za dwie ścieżki logowania (klucz API albo token Bearer),
// nagłówki wersji API i funkcji beta, agenta żądań oraz metadane sesji w nagłówkach x-danaco-*, w stałej kolejności.

// --- Ścieżka logowania i dane wejściowe nagłówków ---
type AuthPath = { kind: "token"; token: string } | { kind: "apiKey"; apiKey: string };

interface HeaderInput {
  auth: AuthPath;
  apiVersion: string;
  betas?: readonly string[];
  userAgent: string;
  parentSession?: string;
  requestId?: string;
}

type HeaderEntries = ReadonlyArray<readonly [string, string]>;

// --- Budowa listy nagłówków w stałej kolejności ---
function authEntry(auth: AuthPath): readonly [string, string] {
  return auth.kind === "apiKey" ? ["x-api-key", auth.apiKey] : ["authorization", `Bearer ${auth.token}`];
}

function buildHeaders(input: HeaderInput): HeaderEntries {
  const entries: Array<readonly [string, string]> = [
    ["accept", "application/json"],
    ["content-type", "application/json"],
    authEntry(input.auth),
    ["anthropic-version", input.apiVersion],
  ];
  const betas = (input.betas ?? []).filter((beta) => beta.length > 0);
  if (betas.length > 0) entries.push(["anthropic-beta", betas.join(",")]);
  entries.push(["user-agent", input.userAgent]);
  if (input.parentSession) entries.push(["x-danaco-parent-session", input.parentSession]);
  if (input.requestId) entries.push(["x-danaco-request-id", input.requestId]);
  return entries;
}

// --- Pomocnicze widoki listy nagłówków ---
function headersToObject(entries: HeaderEntries): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of entries) result[name] = value;
  return result;
}

function headerNames(entries: HeaderEntries): string[] {
  return entries.map(([name]) => name);
}

export type { AuthPath, HeaderInput, HeaderEntries };
export { buildHeaders, headersToObject, headerNames };
