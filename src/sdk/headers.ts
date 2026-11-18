// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł nagłówków żądania. Odpowiada za warstwę bazową nagłówków w kolejności pierwowzoru:
// Accept, agent żądań, licznik ponowień, limit czasu żądania, opis platformy, wersja API, a po
// niej ścieżka logowania (klucz API albo token Bearer).

// --- Ścieżka logowania i opis środowiska uruchomieniowego ---
/** Jedna z dwóch ścieżek logowania: token Bearer albo klucz API. */
type AuthPath = { kind: "token"; token: string } | { kind: "apiKey"; apiKey: string };

/** Dane środowiska uruchomieniowego potrzebne do nagłówków platformy. */
interface RuntimeInfo {
  platform: string;
  arch: string;
  version: string;
}

/** Lista nagłówków w ustalonej kolejności, jako pary nazwa–wartość. */
type HeaderEntries = ReadonlyArray<readonly [string, string]>;

// --- Nagłówki platformy ---
/**
 * Zamienia nazwę systemu na postać z nagłówka: ios, android, darwin, win32, freebsd, openbsd,
 * linux mają nazwy własne; inna niepusta wartość daje `Other:<nazwa>`, pusta `Unknown`.
 */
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

/**
 * Zamienia nazwę architektury na postać z nagłówka: x32, x64 (także x86_64), arm, arm64 (także
 * aarch64); inna niepusta wartość daje `other:<nazwa>`, pusta `unknown`.
 */
function normalizeArch(arch: string): string {
  if (arch === "x32") return "x32";
  if (arch === "x86_64" || arch === "x64") return "x64";
  if (arch === "arm") return "arm";
  if (arch === "aarch64" || arch === "arm64") return "arm64";
  if (arch) return `other:${arch}`;
  return "unknown";
}

/**
 * Buduje sześć nagłówków platformy w kolejności pierwowzoru: język, wersja pakietu, system,
 * architektura, środowisko uruchomieniowe i jego wersja.
 */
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

// --- Warstwa bazowa nagłówków ---
/**
 * Dane warstwy bazowej. `retryCount` to numer ponowienia od zera; `timeoutMs` podaje się tylko,
 * gdy żądanie niesie własny limit czasu (wartość pusta albo zero pomija nagłówek limitu).
 */
interface HeaderInput {
  auth: AuthPath;
  apiVersion: string;
  userAgent: string;
  retryCount: number;
  timeoutMs?: number;
  platform: HeaderEntries;
}

/** Nagłówki ścieżki logowania: klucz API jako `x-api-key`, token jako `authorization: Bearer`. */
function authEntry(auth: AuthPath): readonly [string, string] {
  return auth.kind === "apiKey" ? ["x-api-key", auth.apiKey] : ["authorization", `Bearer ${auth.token}`];
}

/**
 * Buduje warstwę bazową w kolejności pierwowzoru: accept, user-agent, licznik ponowień, limit
 * czasu w pełnych sekundach (tylko dla własnego limitu żądania), nagłówki platformy, wersja API,
 * a na końcu ścieżka logowania.
 */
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

// --- Pomocnicze widoki listy nagłówków ---
/** Zamienia listę par na obiekt z zachowaniem kolejności wstawiania. */
function headersToObject(entries: HeaderEntries): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of entries) result[name] = value;
  return result;
}

/** Zwraca same nazwy nagłówków w kolejności listy. */
function headerNames(entries: HeaderEntries): string[] {
  return entries.map(([name]) => name);
}

export type { AuthPath, RuntimeInfo, HeaderInput, HeaderEntries };
export { normalizeOs, normalizeArch, platformHeaders, buildHeaders, headersToObject, headerNames };
