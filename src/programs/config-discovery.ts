// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wyszukiwanie i parsowanie konfiguracji serwerów MCP: projektowy plik .mcp.json oraz plik
// wskazany zmienną DANACO_PROGRAMS_CONFIG. Wpisy z zakresów user, project i local są scalane,
// przy czym zakres węższy (local, następnie project) nadpisuje szerszy (user); serwery pochodzące
// z projektu są oznaczane do zatwierdzenia.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { EnvSource } from "../config/index.ts";
import { readProgramsMcp } from "./mcp-keys.ts";
import type {
  NetworkTransportSpec,
  ProxyTransportSpec,
  SdkTransportSpec,
  StdioTransportSpec,
  TransportKind,
  TransportSpec,
} from "./transport-types.ts";

type ServerScope = "user" | "project" | "local";

interface DiscoveredServer {
  name: string;
  scope: ServerScope;
  spec: TransportSpec;
}

interface DiscoveryError {
  name: string;
  scope: ServerScope;
  message: string;
}

interface ConfigFs {
  readText(path: string): string | undefined;
}

interface ScopeInput {
  scope: ServerScope;
  path?: string;
  servers?: unknown;
}

interface DiscoveryOptions {
  cwd: string;
  env: EnvSource;
  fs?: ConfigFs;
  scopes?: ScopeInput[];
}

interface DiscoveryResult {
  servers: Map<string, DiscoveredServer>;
  errors: DiscoveryError[];
  projectServers: Set<string>;
}

const SCOPE_ORDER: readonly ServerScope[] = ["user", "project", "local"];

const NETWORK_KINDS: readonly TransportKind[] = ["http", "streamable-http", "sse", "ws", "sse-ide", "ws-ide"];

const KNOWN_KINDS: ReadonlySet<string> = new Set<string>([...NETWORK_KINDS, "stdio", "sdk", "proxy"]);

/** Domyślny dostęp do plików konfiguracji; brak pliku albo błąd odczytu daje wartość pustą. */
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

/** Parsuje jeden wpis serwera na opis transportu; brak pola `type` oznacza stdio. */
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
  if (text === undefined) return { raw: {}, errors: [] };
  try {
    return { raw: JSON.parse(text), errors: [] };
  } catch {
    return { raw: {}, errors: [{ name: input.path, scope: input.scope, message: "config file is not valid JSON" }] };
  }
}

/** Nazwa projektowego pliku konfiguracji (domyślnie `.mcp.json`). */
function projectConfigName(env: EnvSource): string {
  return readProgramsMcp(env).PROJECT_CONFIG_NAME;
}

/** Ścieżka projektowego pliku `.mcp.json` w katalogu roboczym. */
function projectConfigPath(cwd: string, env: EnvSource): string {
  return join(cwd, projectConfigName(env));
}

function defaultScopes(cwd: string, env: EnvSource): ScopeInput[] {
  const scopes: ScopeInput[] = [];
  const userPath = env["DANACO_PROGRAMS_CONFIG"];
  if (typeof userPath === "string" && userPath !== "") scopes.push({ scope: "user", path: userPath });
  scopes.push({ scope: "project", path: projectConfigPath(cwd, env) });
  return scopes;
}

/** Scala serwery z zakresów user, project i local; zakres węższy nadpisuje szerszy po nazwie serwera. */
function discoverServers(options: DiscoveryOptions): DiscoveryResult {
  const fs = options.fs ?? defaultConfigFs;
  const inputs = options.scopes ?? defaultScopes(options.cwd, options.env);
  const ordered = [...inputs].sort((a, b) => SCOPE_ORDER.indexOf(a.scope) - SCOPE_ORDER.indexOf(b.scope));
  const servers = new Map<string, DiscoveredServer>();
  const errors: DiscoveryError[] = [];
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
  parseServerSpec,
  parseServers,
  projectConfigName,
  projectConfigPath,
};
export type { ConfigFs, DiscoveredServer, DiscoveryError, DiscoveryOptions, DiscoveryResult, ScopeInput, ServerScope };
