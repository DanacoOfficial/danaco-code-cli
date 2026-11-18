// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł nagłówków bramy. Odpowiada za przygotowanie nagłówków żądania przekazywanego do
// dostawcy (usunięcie nagłówków wewnętrznych, uwierzytelnienia klienta i połączenia) oraz
// nagłówków odpowiedzi zwracanej klientowi (wyłącznie lista dozwolona, bez organizacji).

// --- Typy i stałe ---
/** Para nazwa–wartość nagłówka w kolejności odebrania. */
type HeaderPair = [name: string, value: string];

/** Nagłówki połączenia, które nigdy nie są przekazywane dalej. */
const CONNECTION_HEADERS: ReadonlySet<string> = new Set([
  "connection",
  "proxy-connection",
  "keep-alive",
  "upgrade",
  "te",
  "trailer",
  "transfer-encoding",
]);

/** Nagłówki usuwane z żądania klienta: połączenia oraz uwierzytelnienie, adres i długość. */
const REMOVED_FROM_REQUEST: ReadonlySet<string> = new Set([
  ...CONNECTION_HEADERS,
  "authorization",
  "x-api-key",
  "proxy-authorization",
  "host",
  "content-length",
  "expect",
  "cookie",
]);

/** Kodowania treści, które można rozpakować przy odczycie zużycia tokenów. */
const SCANNABLE_CODINGS: readonly string[] = ["gzip", "deflate", "identity"];

// --- Rozpoznawanie nagłówków ---
/** Zwraca true dla nagłówka niosącego identyfikator organizacji dostawcy. */
function organizationHeader(name: string): boolean {
  const lowered = name.toLowerCase();
  return (
    lowered.includes("organization") ||
    lowered.startsWith("anthropic-org") ||
    lowered === "x-organization-id" ||
    lowered === "openai-organization"
  );
}

/** Zwraca nazwy nagłówków wymienionych w nagłówkach `Connection` żądania. */
function connectionListed(headers: readonly HeaderPair[]): Set<string> {
  const result = new Set<string>();
  for (const [name, value] of headers) {
    if (name.toLowerCase() !== "connection") continue;
    for (const token of value.split(",")) {
      const trimmed = token.trim().toLowerCase();
      if (trimmed) result.add(trimmed);
    }
  }
  return result;
}

/** Zwraca true, gdy wartość nagłówka zawiera znak końca wiersza. */
function hasLineBreak(value: string): boolean {
  return value.includes("\r") || value.includes("\n");
}

/** Zwraca true, gdy nazwa zaczyna się od któregokolwiek z przedrostków. */
function startsWithAny(name: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => name.startsWith(prefix));
}

/**
 * Zwraca nagłówki wewnętrzne żądania z nazwami zapisanymi małymi literami; bramka odczytuje je
 * przed usunięciem z żądania.
 */
function internalHeaders(
  headers: readonly HeaderPair[],
  prefixes: readonly string[] = ["x-danaco-"],
): Record<string, string> {
  const lowered = prefixes.map((prefix) => prefix.toLowerCase());
  const result: Record<string, string> = {};
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    if (startsWithAny(key, lowered)) result[key] = value;
  }
  return result;
}

// --- Nagłówki do dostawcy ---
/**
 * Zwraca wartość `Accept-Encoding` dla dostawcy ograniczoną do kodowań rozpakowywanych przy
 * odczycie zużycia (`gzip`, `deflate`, `identity`); `*` oznacza wszystkie trzy, pusty wynik
 * daje `identity`, współczynniki `q` zostają.
 */
function providerAcceptEncoding(value: string): string {
  const kept: string[] = [];
  for (const item of value.split(",")) {
    const coding = (item.split(";", 1)[0] ?? "").trim().toLowerCase();
    if (coding === "*") return SCANNABLE_CODINGS.join(", ");
    if (SCANNABLE_CODINGS.includes(coding)) kept.push(item.trim());
  }
  return kept.join(", ") || "identity";
}

/** Parametry przygotowania nagłówków żądania do dostawcy. */
interface ProviderHeaderOptions {
  stripPrefixes?: readonly string[];
  removed?: readonly string[];
  userAgent?: string;
}

/**
 * Buduje nagłówki żądania do dostawcy: usuwa nagłówki wewnętrzne, połączenia i uwierzytelnienie
 * klienta, dopisuje `Authorization` z tokenem konta, `Content-Length` i `Connection: close`.
 */
function headersToProvider(
  headers: readonly HeaderPair[],
  accountToken: string,
  host: string,
  length: number,
  options: ProviderHeaderOptions = {},
): HeaderPair[] {
  const prefixes = (options.stripPrefixes ?? ["x-danaco-"]).map((prefix) => prefix.toLowerCase());
  const removedSet = new Set((options.removed ?? ["x-service-name"]).map((name) => name.toLowerCase()));
  const userAgent = options.userAgent ?? "";
  const listed = connectionListed(headers);
  const result: HeaderPair[] = [["Host", host]];
  for (const [name, original] of headers) {
    const key = name.toLowerCase();
    if (REMOVED_FROM_REQUEST.has(key) || listed.has(key) || removedSet.has(key)) continue;
    if (startsWithAny(key, prefixes)) continue;
    if (key === "user-agent" && userAgent) continue;
    if (hasLineBreak(original)) continue;
    result.push([name, key === "accept-encoding" ? providerAcceptEncoding(original) : original]);
  }
  if (userAgent) result.push(["User-Agent", userAgent]);
  result.push(["Authorization", "Bearer " + accountToken]);
  result.push(["Content-Length", String(length)]);
  result.push(["Connection", "close"]);
  return result;
}

// --- WebSocket ---
/** Zwraca true dla żądania uaktualnienia do WebSocket (`Upgrade` i `Connection: upgrade`). */
function websocketUpgrade(lowered: Readonly<Record<string, string | undefined>>): boolean {
  const upgrade = (lowered["upgrade"] ?? "").trim().toLowerCase();
  const connection = new Set((lowered["connection"] ?? "").split(",").map((token) => token.trim().toLowerCase()));
  return upgrade === "websocket" && connection.has("upgrade");
}

/**
 * Buduje nagłówki żądania uaktualnienia do WebSocket dla dostawcy: jak `headersToProvider`, ale
 * z zachowaniem `Upgrade` i `Connection: Upgrade` oraz bez `Content-Length`.
 */
function headersToProviderWebsocket(
  headers: readonly HeaderPair[],
  accountToken: string,
  host: string,
  options: ProviderHeaderOptions = {},
): HeaderPair[] {
  const prefixes = (options.stripPrefixes ?? ["x-danaco-"]).map((prefix) => prefix.toLowerCase());
  const removedSet = new Set((options.removed ?? ["x-service-name"]).map((name) => name.toLowerCase()));
  const userAgent = options.userAgent ?? "";
  const result: HeaderPair[] = [["Host", host]];
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    if (key === "upgrade" || key === "connection") continue;
    if (REMOVED_FROM_REQUEST.has(key) || removedSet.has(key) || startsWithAny(key, prefixes)) continue;
    if (key === "user-agent" && userAgent) continue;
    if (hasLineBreak(value)) continue;
    result.push([name, value]);
  }
  if (userAgent) result.push(["User-Agent", userAgent]);
  result.push(["Authorization", "Bearer " + accountToken]);
  result.push(["Upgrade", "websocket"], ["Connection", "Upgrade"]);
  return result;
}

// --- Nagłówki do klienta ---
/**
 * Zwraca true, gdy nagłówek odpowiedzi dostawcy wolno przekazać klientowi: nie jest nagłówkiem
 * połączenia, długości ani organizacji i pasuje do listy dozwolonej (wzorzec z `*` na końcu to
 * przedrostek).
 */
function allowed(name: string, allowList: readonly string[]): boolean {
  const lowered = name.toLowerCase();
  if (CONNECTION_HEADERS.has(lowered) || lowered === "content-length" || organizationHeader(lowered)) return false;
  for (const pattern of allowList) {
    const entry = pattern.trim().toLowerCase();
    if (entry.endsWith("*") && lowered.startsWith(entry.slice(0, -1))) return true;
    if (lowered === entry) return true;
  }
  return false;
}

/** Zwraca nagłówki odpowiedzi dla klienta: wyłącznie lista dozwolona, bez końców wierszy. */
function headersToClient(headers: readonly HeaderPair[], allowList: readonly string[]): HeaderPair[] {
  return headers.filter(([name, value]) => allowed(name, allowList) && !hasLineBreak(value));
}

/**
 * Zwraca nagłówki odpowiedzi 101 dostawcy dla klienta: nagłówki uaktualnienia (`Upgrade`,
 * `Connection`, `Sec-WebSocket-*`) oraz nagłówki z listy dozwolonej.
 */
function websocketHeadersToClient(headers: readonly HeaderPair[], allowList: readonly string[]): HeaderPair[] {
  const result: HeaderPair[] = [];
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    if (hasLineBreak(value)) continue;
    if (key === "upgrade" || key === "connection" || key.startsWith("sec-websocket-") || allowed(name, allowList))
      result.push([name, value]);
  }
  return result;
}

export {
  CONNECTION_HEADERS,
  REMOVED_FROM_REQUEST,
  allowed,
  connectionListed,
  headersToClient,
  headersToProvider,
  headersToProviderWebsocket,
  internalHeaders,
  organizationHeader,
  providerAcceptEncoding,
  websocketHeadersToClient,
  websocketUpgrade,
};
export type { HeaderPair, ProviderHeaderOptions };
