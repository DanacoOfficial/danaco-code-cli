// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: headers (sektor SDK Danaco Code).
// Odpowiedzialność: moduł buduje warstwę bazową nagłówków żądania w ustalonej kolejności,
//   obejmującej nagłówek Accept, agent żądań, licznik ponowień, limit czasu, nagłówki platformy,
//   wersję API oraz nagłówek toru uwierzytelnienia.
// Zależności: brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.

/**
 * Ścieżka poświadczenia żądania. Warianty `token` i `apiKey` należą do dostawcy modelu. Wariant `danacoUser`
 * niesie poświadczenie użytkownika Danaco wobec bramy i jest wysyłany wyłącznie jako nagłówek
 * Authorization typu Bearer.
 */
type AuthPath = { kind: "token"; token: string } | { kind: "apiKey"; apiKey: string } | { kind: "danacoUser"; token: string };

/** Informacje o środowisku uruchomieniowym klienta: platforma, architektura i wersja. */
interface RuntimeInfo {
  platform: string;
  arch: string;
  version: string;
}

/** Uporządkowana lista par nazwa-wartość nagłówków. */
type HeaderEntries = ReadonlyArray<readonly [string, string]>;

/** Nazwa systemu w postaci z nagłówka; nieznana niepusta daje `Other:<nazwa>`, pusta `Unknown`. */
function normalizeOs(platform: string): string {
  const name = platform.toLowerCase();
  if (name.includes("ios")) return "iOS";
  if (name === "android") return "Android";
  if (name === "darwin") return "MacOS";
  if (name === "win32") return "Windows";
  if (name === "freebsd") return "FreeBSD";
  if (name === "openbsd") return "OpenBSD";
  if (name === "linux") return "Linux";
  if (name) return `Other:${name}`;
  return "Unknown";
}

/** Zwraca nazwę architektury w postaci stosowanej w nagłówkach. */
function normalizeArch(arch: string): string {
  if (arch === "x32") return "x32";
  if (arch === "x86_64" || arch === "x64") return "x64";
  if (arch === "arm") return "arm";
  if (arch === "aarch64" || arch === "arm64") return "arm64";
  if (arch) return `other:${arch}`;
  return "unknown";
}

/** Sześć nagłówków platformy w ustalonej kolejności protokołu. */
function platformHeaders(runtime: RuntimeInfo, packageVersion: string): HeaderEntries {
  return [
    ["x-danaco-sdk-lang", "js"],
    ["x-danaco-sdk-package-version", packageVersion],
    ["x-danaco-sdk-os", normalizeOs(runtime.platform || "unknown")],
    ["x-danaco-sdk-arch", normalizeArch(runtime.arch || "unknown")],
    ["x-danaco-sdk-runtime", "node"],
    ["x-danaco-sdk-runtime-version", runtime.version || "unknown"],
  ];
}

/** Dane warstwy bazowej; `timeoutMs` podaje się tylko dla własnego limitu żądania (zero pomija nagłówek). */
interface HeaderInput {
  auth: AuthPath;
  apiVersion: string;
  userAgent: string;
  retryCount: number;
  timeoutMs?: number;
  platform: HeaderEntries;
}

// Wariant danacoUser, podobnie jak token, trafia wyłącznie do nagłówka Authorization typu Bearer.
function authEntry(auth: AuthPath): readonly [string, string] {
  return auth.kind === "apiKey" ? ["x-api-key", auth.apiKey] : ["authorization", `Bearer ${auth.token}`];
}

/** Warstwa bazowa w ustalonej kolejności protokołu; limit czasu zapisywany w pełnych sekundach. */
function buildHeaders(input: HeaderInput): HeaderEntries {
  const entries: Array<readonly [string, string]> = [
    ["accept", "application/json"],
    ["user-agent", input.userAgent],
    ["x-danaco-sdk-retry-count", String(input.retryCount)],
  ];
  if (input.timeoutMs) entries.push(["x-danaco-sdk-timeout", String(Math.trunc(input.timeoutMs / 1000))]);
  entries.push(...input.platform);
  entries.push(["anthropic-version", input.apiVersion]);
  entries.push(authEntry(input.auth));
  return entries;
}

/**
 * Zamienia listę par nagłówków na obiekt; późniejszy nagłówek o tej samej nazwie zastępuje
 * wcześniejszy.
 */
function headersToObject(entries: HeaderEntries): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of entries) result[name] = value;
  return result;
}

/** Zwraca nazwy nagłówków w kolejności listy. */
function headerNames(entries: HeaderEntries): string[] {
  return entries.map(([name]) => name);
}

export type { AuthPath, RuntimeInfo, HeaderInput, HeaderEntries };
export { normalizeOs, normalizeArch, platformHeaders, buildHeaders, headersToObject, headerNames };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
