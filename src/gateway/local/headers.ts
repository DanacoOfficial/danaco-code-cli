// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/headers (sektor bramy Danaco Code).
// Odpowiedzialność: moduł porządkuje nagłówki żądania kierowanego do dostawcy, usuwając nagłówki
//   wewnętrzne, połączeniowe oraz uwierzytelnienia klienta, a także filtruje nagłówki odpowiedzi
//   zwracanej klientowi, przepuszczając wyłącznie pozycje z listy dozwolonej i pomijając nagłówki
//   identyfikujące organizację. Moduł obsługuje zarówno żądania zwykłe, jak i uaktualnienie połączenia
//   do protokołu WebSocket.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Para nagłówka złożona z jego nazwy oraz wartości. */
type HeaderPair = [name: string, value: string];

/** Zbiór nazw nagłówków sterujących połączeniem, które nie mogą być przekazywane między stronami. */
const CONNECTION_HEADERS: ReadonlySet<string> = new Set([
  "connection",
  "proxy-connection",
  "keep-alive",
  "upgrade",
  "te",
  "trailer",
  "transfer-encoding",
]);

/**
 * Zbiór nazw nagłówków bezwarunkowo usuwanych z żądania kierowanego do dostawcy, obejmujący nagłówki
 * połączeniowe oraz nagłówki uwierzytelnienia i tożsamości klienta.
 */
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

const SCANNABLE_CODINGS: readonly string[] = ["gzip", "deflate", "identity"];

/**
 * Rozstrzyga, czy nazwa nagłówka identyfikuje organizację i w związku z tym nie może zostać
 * przekazana klientowi.
 *
 * @param name Nazwa nagłówka poddawana ocenie.
 * @returns Wartość logiczna informująca, czy nagłówek identyfikuje organizację.
 */
function organizationHeader(name: string): boolean {
  const lowered = name.toLowerCase();
  return (
    lowered.includes("organization") ||
    lowered.startsWith("anthropic-org") ||
    lowered === "x-organization-id" ||
    lowered === "openai-organization"
  );
}

/**
 * Zwraca zbiór nazw nagłówków wymienionych w nagłówku `Connection`, które zgodnie z regułami
 * protokołu HTTP należy usunąć wraz z samym nagłówkiem `Connection`.
 *
 * @param headers Lista par nagłówków żądania.
 * @returns Zbiór nazw nagłówków wskazanych do usunięcia, zapisanych małymi literami.
 */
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

function hasLineBreak(value: string): boolean {
  return value.includes("\r") || value.includes("\n");
}

function startsWithAny(name: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => name.startsWith(prefix));
}

/**
 * Zwraca nagłówki wewnętrzne żądania z nazwami zapisanymi małymi literami; brama odczytuje je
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

/**
 * Zestaw parametrów budowy nagłówków dla dostawcy. Pole `stripPrefixes` określa przedrostki
 * nagłówków wewnętrznych usuwanych z żądania, pole `removed` dodatkowe nazwy nagłówków do usunięcia,
 * a pole `userAgent` wartość nagłówka identyfikującego klienta, którą należy podstawić.
 */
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

/**
 * Rozstrzyga, czy nagłówki opisują żądanie uaktualnienia połączenia do protokołu WebSocket. Warunkiem
 * jest nagłówek `Upgrade` o wartości `websocket` oraz obecność tokenu `upgrade` w nagłówku
 * `Connection`.
 *
 * @param lowered Mapa nagłówków o nazwach sprowadzonych do małych liter.
 * @returns Wartość logiczna informująca, czy żądanie jest żądaniem uaktualnienia do WebSocket.
 */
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

/**
 * Zestaw parametrów porządkowania nagłówków żądania wyrażonych obiektem `Headers`. Pole
 * `stripPrefixes` określa przedrostki nagłówków wewnętrznych usuwanych z żądania, pole `removed`
 * dodatkowe nazwy nagłówków do usunięcia, a pole `userAgent` wartość nagłówka identyfikującego
 * klienta, którą należy podstawić.
 */
interface SanitizeOptions {
  stripPrefixes: readonly string[];
  removed: readonly string[];
  userAgent?: string;
}

/** Zwraca nagłówki żądania dla dostawcy: bez wewnętrznych, połączeniowych i uwierzytelnienia klienta; reszta w tej samej kolejności. */
function sanitizeRequestHeaders(headers: Headers, options: SanitizeOptions): Headers {
  const prefixes = options.stripPrefixes.map((prefix) => prefix.toLowerCase());
  const removed = new Set(options.removed.map((name) => name.toLowerCase()));
  const pairs: HeaderPair[] = [];
  headers.forEach((value, name) => pairs.push([name, value]));
  const listed = connectionListed(pairs);
  const result = new Headers();
  for (const [name, value] of pairs) {
    const key = name.toLowerCase();
    if (REMOVED_FROM_REQUEST.has(key) || listed.has(key) || removed.has(key) || startsWithAny(key, prefixes)) continue;
    if (key === "user-agent" && options.userAgent) continue;
    result.append(name, value);
  }
  if (options.userAgent) result.set("user-agent", options.userAgent);
  return result;
}

/** Nagłówki odpowiedzi dla klienta: tylko lista dozwolona. */
function filterResponseHeaders(headers: Headers, allowList: readonly string[]): Headers {
  const result = new Headers();
  headers.forEach((value, name) => {
    if (allowed(name, allowList) && !hasLineBreak(value)) result.append(name, value);
  });
  return result;
}

export {
  CONNECTION_HEADERS,
  REMOVED_FROM_REQUEST,
  allowed,
  connectionListed,
  filterResponseHeaders,
  headersToClient,
  headersToProvider,
  headersToProviderWebsocket,
  internalHeaders,
  organizationHeader,
  providerAcceptEncoding,
  sanitizeRequestHeaders,
  websocketHeadersToClient,
  websocketUpgrade,
};
export type { HeaderPair, ProviderHeaderOptions, SanitizeOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
