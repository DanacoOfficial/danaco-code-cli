// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Warstwa bazowa nagłówków żądania w kolejności oryginału: Accept, agent żądań, licznik ponowień,
// limit czasu, platforma, wersja API i ścieżka logowania.

type AuthPath = { kind: "token"; token: string } | { kind: "apiKey"; apiKey: string };

interface RuntimeInfo {
  platform: string;
  arch: string;
  version: string;
}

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

function normalizeArch(arch: string): string {
  if (arch === "x32") return "x32";
  if (arch === "x86_64" || arch === "x64") return "x64";
  if (arch === "arm") return "arm";
  if (arch === "aarch64" || arch === "arm64") return "arm64";
  if (arch) return `other:${arch}`;
  return "unknown";
}

/** Sześć nagłówków platformy w kolejności oryginału. */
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

function authEntry(auth: AuthPath): readonly [string, string] {
  return auth.kind === "apiKey" ? ["x-api-key", auth.apiKey] : ["authorization", `Bearer ${auth.token}`];
}

/** Warstwa bazowa w kolejności oryginału; limit czasu zapisywany w pełnych sekundach. */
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

function headersToObject(entries: HeaderEntries): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of entries) result[name] = value;
  return result;
}

function headerNames(entries: HeaderEntries): string[] {
  return entries.map(([name]) => name);
}

export type { AuthPath, RuntimeInfo, HeaderInput, HeaderEntries };
export { normalizeOs, normalizeArch, platformHeaders, buildHeaders, headersToObject, headerNames };
