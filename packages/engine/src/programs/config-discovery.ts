// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/config-discovery.ts
// Responsibility:   moduł odkrywa i parsuje konfigurację serwerów programowych z projektowego pliku konfiguracyjnego oraz z pliku wskazanego zmienną konfiguracji. Wpisy z zakresów użytkownika, projektu i lokalnego są scalane, przy czym zakres węższy nadpisuje zakres szerszy według nazwy serwera, a serwery pochodzące z zakresu projektu są oznaczane jako wymagające zatwierdzenia.
// Dependencies:     moduł korzysta z funkcji readFileSync modułu node:fs, z funkcji join modułu node:path, z funkcji err i ok oraz typu Result modułu shared, z typu EnvSource modułu config, z odczytu konfiguracji połączeń z programami oraz z typów konfiguracji transportu.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { flagConfigs, readProgramsMcp } from "./mcp-keys.ts";
import type {
  NetworkTransportSpec,
  ProxyTransportSpec,
  SdkTransportSpec,
  StdioTransportSpec,
  TransportKind,
  TransportSpec,
} from "./transport-types.ts";

/** To zakres pochodzenia serwera: użytkownika, projektu albo lokalny. */
type ServerScope = "user" | "project" | "local";

/** To odkryty serwer: nazwa, zakres pochodzenia oraz opis transportu. */
interface DiscoveredServer {
  name: string;
  scope: ServerScope;
  spec: TransportSpec;
}

/** To błąd odkrywania konfiguracji: nazwa pozycji, zakres pochodzenia oraz komunikat błędu. */
interface DiscoveryError {
  name: string;
  scope: ServerScope;
  message: string;
}

/** To dostęp do plików konfiguracji udostępniający odczyt tekstu pliku pod wskazaną ścieżką. */
interface ConfigFs {
  readText(path: string): string | undefined;
}

/** To wejście pojedynczego zakresu: zakres pochodzenia oraz źródło wpisów jako ścieżka pliku albo wartość bezpośrednia. */
interface ScopeInput {
  scope: ServerScope;
  path?: string;
  servers?: unknown;
}

/** To opcje odkrywania: katalog roboczy, źródło środowiska, opcjonalny dostęp do plików oraz opcjonalna lista zakresów. */
interface DiscoveryOptions {
  cwd: string;
  env: EnvSource;
  fs?: ConfigFs;
  scopes?: ScopeInput[];
}

/** To wynik odkrywania: mapa odkrytych serwerów według nazwy, lista błędów oraz zbiór nazw serwerów zakresu projektu. */
interface DiscoveryResult {
  servers: Map<string, DiscoveredServer>;
  errors: DiscoveryError[];
  projectServers: Set<string>;
}

const SCOPE_ORDER: readonly ServerScope[] = ["user", "project", "local"];

const NETWORK_KINDS: readonly TransportKind[] = ["http", "streamable-http", "sse", "ws", "sse-ide", "ws-ide"];

const KNOWN_KINDS: ReadonlySet<string> = new Set<string>([...NETWORK_KINDS, "stdio", "sdk", "proxy"]);

/**
 * Domyślny dostęp do plików konfiguracji oparty na systemie plików; brak pliku albo błąd odczytu
 * zwraca wartość nieokreśloną.
 */
const defaultConfigFs: ConfigFs = {
  readText(path) {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === "string")) as Record<string, string>;
}

function parseStdio(entry: Record<string, unknown>): Result<StdioTransportSpec, string> {
  if (typeof entry["command"] !== "string" || entry["command"] === "")
    return err("stdio server requires a non-empty string command");
  const spec: StdioTransportSpec = { kind: "stdio", command: entry["command"], args: stringList(entry["args"]), env: stringMap(entry["env"]) };
  if (typeof entry["cwd"] === "string") spec.cwd = entry["cwd"];
  return ok(spec);
}

function parseNetwork(kind: TransportKind, entry: Record<string, unknown>): Result<NetworkTransportSpec, string> {
  if (typeof entry["url"] !== "string" || entry["url"] === "")
    return err(`${kind} server requires a non-empty string url`);
  const spec = { kind, url: entry["url"], headers: stringMap(entry["headers"]) } as NetworkTransportSpec;
  if (typeof entry["displayName"] === "string") spec.displayName = entry["displayName"];
  return ok(spec);
}

function parseSdk(entry: Record<string, unknown>): Result<SdkTransportSpec, string> {
  if (typeof entry["serverId"] !== "string" || entry["serverId"] === "")
    return err("sdk server requires a non-empty string serverId");
  return ok({ kind: "sdk", serverId: entry["serverId"] });
}

function parseProxy(entry: Record<string, unknown>): Result<ProxyTransportSpec, string> {
  if (typeof entry["url"] !== "string" || entry["url"] === "") return err("proxy server requires a non-empty string url");
  const spec: ProxyTransportSpec = { kind: "proxy", url: entry["url"] };
  if (typeof entry["displayName"] === "string") spec.displayName = entry["displayName"];
  return ok(spec);
}

/**
 * Parsuje pojedynczy wpis serwera na opis transportu. Brak pola typu oznacza transport wejścia i wyjścia
 * standardowego, a nieznany typ zwraca błąd parsowania.
 *
 * @param entry Surowy wpis serwera przeznaczony do sparsowania.
 * @returns Wynik pomyślny z opisem transportu albo wynik błędu z komunikatem parsowania.
 */
function parseServerSpec(entry: unknown): Result<TransportSpec, string> {
  if (!isRecord(entry)) return err("server entry must be an object");
  const rawType = entry["type"];
  const kind = rawType === undefined ? "stdio" : rawType;
  if (typeof kind !== "string" || !KNOWN_KINDS.has(kind)) return err(`unknown server type ${JSON.stringify(rawType)}`);
  if (kind === "stdio") return parseStdio(entry);
  if (kind === "sdk") return parseSdk(entry);
  if (kind === "proxy") return parseProxy(entry);
  return parseNetwork(kind as TransportKind, entry);
}

/** Wyodrębnia sekcję `mcpServers` z dowolnej zawartości konfiguracji. */
function serversSection(raw: unknown): Record<string, unknown> {
  if (isRecord(raw) && isRecord(raw["mcpServers"])) return raw["mcpServers"];
  if (isRecord(raw)) return raw;
  return {};
}

/**
 * Parsuje wszystkie wpisy serwerów z sekcji konfiguracji dla wskazanego zakresu, rozdzielając pozycje
 * poprawne od błędnych.
 *
 * @param raw Surowa zawartość konfiguracji zawierająca sekcję serwerów.
 * @param scope Zakres pochodzenia przypisywany sparsowanym serwerom.
 * @returns Struktura z listą odkrytych serwerów oraz listą błędów parsowania.
 */
function parseServers(raw: unknown, scope: ServerScope): { servers: DiscoveredServer[]; errors: DiscoveryError[] } {
  const section = serversSection(raw);
  const servers: DiscoveredServer[] = [];
  const errors: DiscoveryError[] = [];
  for (const [name, entry] of Object.entries(section)) {
    const parsed = parseServerSpec(entry);
    if (parsed.ok) servers.push({ name, scope, spec: parsed.value });
    else errors.push({ name, scope, message: parsed.error });
  }
  return { servers, errors };
}

function readScopeContent(input: ScopeInput, fs: ConfigFs): { raw: unknown; errors: DiscoveryError[] } {
  if (input.servers !== undefined) return { raw: input.servers, errors: [] };
  if (input.path === undefined) return { raw: {}, errors: [] };
  const text = fs.readText(input.path);
  if (text === undefined) return { raw: {}, errors: input.scope === "local" ? [{ name: input.path, scope: input.scope, message: "config file cannot be read" }] : [] };
  try {
    return { raw: JSON.parse(text), errors: [] };
  } catch {
    return { raw: {}, errors: [{ name: input.path, scope: input.scope, message: "config file is not valid JSON" }] };
  }
}

/**
 * Zwraca nazwę projektowego pliku konfiguracji odczytaną z konfiguracji połączeń z programami.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest nazwa pliku konfiguracji.
 * @returns Nazwa projektowego pliku konfiguracji.
 */
function projectConfigName(env: EnvSource): string {
  return readProgramsMcp(env).PROJECT_CONFIG_NAME;
}

/**
 * Składa ścieżkę projektowego pliku konfiguracji w podanym katalogu roboczym.
 *
 * @param cwd Katalog roboczy, w którym składana jest ścieżka pliku konfiguracji.
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest nazwa pliku konfiguracji.
 * @returns Ścieżka projektowego pliku konfiguracji w katalogu roboczym.
 */
function projectConfigPath(cwd: string, env: EnvSource): string {
  return join(cwd, projectConfigName(env));
}

/**
 * Zakresy z flagi `--mcp-config`: tekst zaczynający się od `{` jest konfiguracją JSON, inny tekst ścieżką pliku
 * (względną wobec katalogu roboczego). Niepoprawny JSON daje wpis błędu zamiast zakresu.
 */
function flagScopes(cwd: string, env: EnvSource): { scopes: ScopeInput[]; errors: DiscoveryError[] } {
  const scopes: ScopeInput[] = [];
  const errors: DiscoveryError[] = [];
  for (const value of flagConfigs(env)) {
    const text = value.trim();
    if (!text.startsWith("{")) {
      scopes.push({ scope: "local", path: isAbsolute(text) ? text : join(cwd, text) });
      continue;
    }
    try {
      scopes.push({ scope: "local", servers: JSON.parse(text) as unknown });
    } catch {
      errors.push({ name: "--mcp-config", scope: "local", message: "config value is not valid JSON" });
    }
  }
  return { scopes, errors };
}

/** Prawda, gdy sesja ma używać wyłącznie serwerów z flagi `--mcp-config` (`--strict-mcp-config`). */
function strictFlagConfig(env: EnvSource): boolean {
  return readProgramsMcp(env).STRICT_CONFIG;
}

function defaultScopes(cwd: string, env: EnvSource): ScopeInput[] {
  const scopes: ScopeInput[] = [];
  if (strictFlagConfig(env)) return scopes;
  const userPath = env["DANACO_CODE_CLI_PROGRAMS_CONFIG"];
  if (typeof userPath === "string" && userPath !== "") scopes.push({ scope: "user", path: userPath });
  scopes.push({ scope: "project", path: projectConfigPath(cwd, env) });
  return scopes;
}

/**
 * Odkrywa i scala serwery z zakresów użytkownika, projektu i lokalnego. Zakresy są przetwarzane w
 * ustalonej kolejności, zakres węższy nadpisuje szerszy według nazwy serwera, a serwery zakresu projektu
 * są gromadzone w osobnym zbiorze nazw.
 *
 * @param options Opcje odkrywania obejmujące katalog roboczy, źródło środowiska, dostęp do plików i zakresy.
 * @returns Wynik odkrywania z mapą serwerów, listą błędów oraz zbiorem nazw serwerów zakresu projektu.
 */
function discoverServers(options: DiscoveryOptions): DiscoveryResult {
  const fs = options.fs ?? defaultConfigFs;
  const flags = options.scopes === undefined ? flagScopes(options.cwd, options.env) : { scopes: [], errors: [] };
  const inputs = options.scopes ?? [...defaultScopes(options.cwd, options.env), ...flags.scopes];
  const ordered = [...inputs].sort((a, b) => SCOPE_ORDER.indexOf(a.scope) - SCOPE_ORDER.indexOf(b.scope));
  const servers = new Map<string, DiscoveredServer>();
  const errors: DiscoveryError[] = [...flags.errors];
  for (const input of ordered) {
    const content = readScopeContent(input, fs);
    errors.push(...content.errors);
    const parsed = parseServers(content.raw, input.scope);
    errors.push(...parsed.errors);
    for (const server of parsed.servers) servers.set(server.name, server);
  }
  const projectServers = new Set<string>();
  for (const [name, server] of servers) if (server.scope === "project") projectServers.add(name);
  return { servers, errors, projectServers };
}

export {
  defaultConfigFs,
  discoverServers,
  flagScopes,
  parseServerSpec,
  parseServers,
  projectConfigName,
  projectConfigPath,
  strictFlagConfig,
};
export type { ConfigFs, DiscoveredServer, DiscoveryError, DiscoveryOptions, DiscoveryResult, ScopeInput, ServerScope };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
