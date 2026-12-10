// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/cli.ts
// Responsibility:   moduł obsługuje polecenia zarządzania serwerami programowymi wywoływane z wiersza poleceń: dodanie serwera, dodanie serwera z opisu JSON, usunięcie serwera, wykaz serwerów, odczyt pojedynczego serwera, wyzerowanie decyzji zatwierdzenia projektu oraz udostępnienie narzędzi produktu. Odczyt i zapis plików oraz magazyn decyzji zatwierdzenia są przekazywane jako zależności, dzięki czemu polecenia operują na dostarczonych wejściach.
// Dependencies:     moduł korzysta z funkcji mkdirSync modułu node:fs, z funkcji dirname i join modułu node:path, z funkcji err, ok i writeFileAtomicSync oraz typu Result modułu shared, z typu EnvSource modułu config, z odkrywania i parsowania konfiguracji, z kontekstu i rozstrzygania polityki oraz z magazynu zatwierdzeń.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { err, ok, writeFileAtomicSync } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import {
  defaultConfigFs,
  discoverServers,
  parseServerSpec,
  projectConfigPath,
} from "./config-discovery.ts";
import type { ConfigFs, ServerScope } from "./config-discovery.ts";
import { buildPolicyContext, resolveServer, selectServers } from "./policy.ts";
import { openApprovalStore } from "./scopes.ts";
import type { ApprovalStore } from "./scopes.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import type { SideEffects } from "../tools/tool.ts";
import { createConnectorAuth } from "./oauth-connector.ts";
import type { ConnectorOAuthOptions } from "./oauth-connector.ts";
import { redactToken } from "./oauth.ts";
import { readProgramsMcp } from "./mcp-keys.ts";
import { createMcpServer, permissionFor, serveLines } from "./serve.ts";
import type { McpServeOptions, ServeIo } from "./serve.ts";
import type { NetworkPort } from "./transport-types.ts";

/**
 * To zależności poleceń interfejsu wiersza poleceń: źródło środowiska, katalog roboczy, dostęp do plików,
 * funkcja zapisu pliku, magazyn decyzji zatwierdzenia oraz funkcja ścieżki konfiguracji dla zakresu.
 */
interface McpCliDeps {
  env: EnvSource;
  cwd: string;
  fs: ConfigFs;
  writeText: (path: string, content: string) => Result<void, string>;
  approvals: ApprovalStore;
  configPathForScope: (scope: ServerScope) => string | undefined;
}

/** To wynik polecenia: kod zakończenia, wiersze wyniku przeznaczone do wyświetlenia oraz opcjonalne dane. */
interface McpCommandResult {
  code: number;
  lines: string[];
  data?: unknown;
}

interface ParsedArgs {
  positionals: string[];
  scope?: string;
  type?: string;
  env: string[];
  headers: string[];
}

const SCOPES: readonly ServerScope[] = ["user", "project", "local"];

/**
 * Parsuje argumenty polecenia na pozycje oraz flagi zakresu, typu, zmiennych środowiskowych i nagłówków.
 *
 * @param args Lista argumentów polecenia przeznaczona do sparsowania.
 * @returns Struktura sparsowanych argumentów z pozycjami oraz flagami.
 */
function parseArgs(args: string[]): ParsedArgs {
  const out: ParsedArgs = { positionals: [], env: [], headers: [] };
  for (let index = 0; index < args.length; index++) {
    const token = args[index] ?? "";
    if (token === "--scope" || token === "-s") setFlag(out, "scope", args[++index]);
    else if (token === "--type" || token === "-t") setFlag(out, "type", args[++index]);
    else if (token === "--env" || token === "-e") pushDefined(out.env, args[++index]);
    else if (token === "--header" || token === "-H") pushDefined(out.headers, args[++index]);
    else out.positionals.push(token);
  }
  return out;
}

function pushDefined(list: string[], value: string | undefined): void {
  if (value !== undefined) list.push(value);
}

function setFlag(out: ParsedArgs, key: "scope" | "type", value: string | undefined): void {
  if (value !== undefined) out[key] = value;
}

function pairMap(items: string[], separator: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of items) {
    const at = item.indexOf(separator);
    if (at <= 0) continue;
    map[item.slice(0, at).trim()] = item.slice(at + separator.length).trim();
  }
  return map;
}

function resolveScope(value: string | undefined): ServerScope {
  return value !== undefined && (SCOPES as readonly string[]).includes(value) ? (value as ServerScope) : "project";
}

function buildAddEntry(type: string, parsed: ParsedArgs): Record<string, unknown> {
  const [, second, ...rest] = parsed.positionals;
  if (type === "stdio") {
    const entry: Record<string, unknown> = { command: second, args: rest };
    if (parsed.env.length > 0) entry["env"] = pairMap(parsed.env, "=");
    return entry;
  }
  if (type === "sdk") return { type, serverId: second };
  if (type === "proxy") return { type, url: second };
  const entry: Record<string, unknown> = { type, url: second };
  if (parsed.headers.length > 0) entry["headers"] = pairMap(parsed.headers, ":");
  return entry;
}

function readRoot(deps: McpCliDeps, path: string): Result<Record<string, unknown>, string> {
  const text = deps.fs.readText(path);
  if (text === undefined || text.trim() === "") return ok({});
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? ok(parsed as Record<string, unknown>) : err(`${path} is not a JSON object`);
  } catch {
    return err(`${path} is not valid JSON`);
  }
}

function writeServers(deps: McpCliDeps, path: string, root: Record<string, unknown>, servers: Record<string, unknown>): Result<void, string> {
  const next = { ...root, mcpServers: servers };
  return deps.writeText(path, JSON.stringify(next, null, 2) + "\n");
}

function serversOf(root: Record<string, unknown>): Record<string, unknown> {
  const section = root["mcpServers"];
  return typeof section === "object" && section !== null ? { ...(section as Record<string, unknown>) } : {};
}

function upsertServer(deps: McpCliDeps, path: string, name: string, entry: Record<string, unknown>): Result<void, string> {
  const root = readRoot(deps, path);
  if (!root.ok) return root;
  const servers = serversOf(root.value);
  servers[name] = entry;
  return writeServers(deps, path, root.value, servers);
}

function commandAdd(deps: McpCliDeps, parsed: ParsedArgs, rawEntry?: Record<string, unknown>): McpCommandResult {
  const name = parsed.positionals[0];
  if (name === undefined || name === "") return fail("mcp add: a server name is required");
  const entry = rawEntry ?? buildAddEntry(parsed.type ?? "stdio", parsed);
  const valid = parseServerSpec(entry);
  if (!valid.ok) return fail(`mcp add: ${valid.error}`);
  const scope = resolveScope(parsed.scope);
  const path = deps.configPathForScope(scope);
  if (path === undefined) return fail(`mcp add: no config path for scope ${scope}`);
  const written = upsertServer(deps, path, name, entry);
  if (!written.ok) return fail(`mcp add: ${written.error}`);
  return { code: 0, lines: [`Added MCP server "${name}" (${scope}).`], data: { name, scope, path } };
}

function commandAddJson(deps: McpCliDeps, parsed: ParsedArgs): McpCommandResult {
  const [name, json] = parsed.positionals;
  if (name === undefined || name === "") return fail("mcp add-json: a server name is required");
  if (json === undefined || json.trim() === "") return fail("mcp add-json: user-provided JSON was empty");
  let entry: unknown;
  try {
    entry = JSON.parse(json);
  } catch {
    return fail("mcp add-json: user-provided JSON was invalid");
  }
  if (typeof entry !== "object" || entry === null) return fail("mcp add-json: JSON must be an object");
  return commandAdd(deps, parsed, entry as Record<string, unknown>);
}

function commandRemove(deps: McpCliDeps, parsed: ParsedArgs): McpCommandResult {
  const name = parsed.positionals[0];
  if (name === undefined || name === "") return fail("mcp remove: a server name is required");
  const scope = resolveScope(parsed.scope);
  const path = deps.configPathForScope(scope);
  if (path === undefined) return fail(`mcp remove: no config path for scope ${scope}`);
  const root = readRoot(deps, path);
  if (!root.ok) return fail(`mcp remove: ${root.error}`);
  const servers = serversOf(root.value);
  if (!Object.hasOwn(servers, name)) return { code: 0, lines: [`No MCP server "${name}" in scope ${scope}.`] };
  delete servers[name];
  const written = writeServers(deps, path, root.value, servers);
  return written.ok ? { code: 0, lines: [`Removed MCP server "${name}" (${scope}).`] } : fail(`mcp remove: ${written.error}`);
}

function commandList(deps: McpCliDeps): McpCommandResult {
  const discovery = discoverServers({ cwd: deps.cwd, env: deps.env, fs: deps.fs });
  const ctx = buildPolicyContext(deps.env, deps.approvals, deps.cwd);
  const report = selectServers(discovery, ctx);
  const byName = new Map(report.results.map((result) => [result.name, result]));
  const lines = [...discovery.servers.values()].map((server) => {
    const outcome = byName.get(server.name)?.outcome ?? "load";
    return `${server.name}\t${server.scope}\t${server.spec.kind}\t${outcome}`;
  });
  if (lines.length === 0) lines.push("Brak skonfigurowanych serwerów MCP.");
  for (const issue of discovery.errors) lines.push(`! ${issue.name} (${issue.scope}): ${issue.message}`);
  return { code: 0, lines, data: { results: report.results, errors: discovery.errors } };
}

function commandGet(deps: McpCliDeps, parsed: ParsedArgs): McpCommandResult {
  const name = parsed.positionals[0];
  if (name === undefined || name === "") return fail("mcp get: a server name is required");
  const discovery = discoverServers({ cwd: deps.cwd, env: deps.env, fs: deps.fs });
  const server = discovery.servers.get(name);
  if (server === undefined) return fail(`No MCP server named "${name}" is configured.`);
  const ctx = buildPolicyContext(deps.env, deps.approvals, deps.cwd);
  const result = resolveServer(server, ctx);
  const detail = [`name: ${name}`, `scope: ${server.scope}`, `type: ${server.spec.kind}`, `status: ${result.outcome}`, `reason: ${result.reason}`];
  return { code: 0, lines: detail, data: { server, result } };
}

function commandReset(deps: McpCliDeps): McpCommandResult {
  const done = deps.approvals.resetProject(deps.cwd);
  return done.ok
    ? { code: 0, lines: [`Reset .mcp.json approval choices for ${deps.cwd}.`] }
    : fail(`mcp reset-project-choices: ${done.error}`);
}

function commandServe(deps: McpCliDeps): McpCommandResult {
  return {
    code: 0,
    lines: ["mcp serve: exposes Danaco Code tools over MCP (stdio); the server loop runs through runMcpCommandAsync."],
    data: { mode: "serve", transport: "stdio", cwd: deps.cwd },
  };
}

function fail(message: string): McpCommandResult {
  return { code: 1, lines: [message] };
}

/** Opis użycia polecenia `danaco-code mcp`. */
const MCP_USAGE: readonly string[] = [
  "Użycie: danaco-code mcp <podkomenda> [argumenty]",
  "",
  "Podkomendy:",
  "  add <nazwa> <polecenie|adres> [argumenty]  dodaje serwer (--scope local|project|user, --type stdio|http|sse|ws, --env K=V, --header \"N: W\")",
  "  add-json <nazwa> <JSON>                    dodaje serwer z opisu JSON",
  "  remove <nazwa>                             usuwa serwer z zakresu (--scope)",
  "  list                                       wypisuje serwery wraz z zakresem, rodzajem i stanem",
  "  get <nazwa>                                pokazuje szczegóły serwera",
  "  reset-project-choices                      kasuje decyzje o serwerach z pliku .mcp.json projektu",
  "  login <nazwa>                              logowanie OAuth do serwera sieciowego",
  "  logout <nazwa>                             usuwa poświadczenie OAuth serwera",
  "  serve                                      udostępnia narzędzia Danaco Code jako serwer MCP (stdio)",
];

/** Ten zbiór zawiera argumenty, które wywołują opis użycia polecenia `mcp`. */
const HELP_ARGUMENTS: ReadonlySet<string> = new Set(["--help", "-h", "help"]);

/**
 * Rozdziela polecenie na obsługę pojedynczego podpolecenia zarządzania serwerami programowymi i zwraca
 * jego wynik; nieznane podpolecenie zwraca wynik błędu.
 *
 * @param argv Lista argumentów polecenia obejmująca nazwę podpolecenia oraz jego argumenty.
 * @param deps Zależności poleceń przekazywane do obsługi podpolecenia.
 * @returns Wynik obsługi podpolecenia.
 */
function runMcpCommand(argv: string[], deps: McpCliDeps): McpCommandResult {
  const [sub, ...rest] = argv;
  if (sub === undefined || HELP_ARGUMENTS.has(sub)) return { code: 0, lines: [...MCP_USAGE] };
  const parsed = parseArgs(rest);
  switch (sub) {
    case "add":
      return commandAdd(deps, parsed);
    case "add-json":
      return commandAddJson(deps, parsed);
    case "remove":
      return commandRemove(deps, parsed);
    case "list":
      return commandList(deps);
    case "get":
      return commandGet(deps, parsed);
    case "reset-project-choices":
      return commandReset(deps);
    case "serve":
      return commandServe(deps);
    default:
      return fail(`mcp: nieznana podkomenda ${JSON.stringify(sub)}. Wykaz podkomend: danaco-code mcp --help.`);
  }
}

/** To środowisko poleceń asynchronicznych: dostęp do OAuth (port sieciowy, zegar, opcje) oraz pętli serwera MCP. */
interface McpAsyncRuntime {
  oauth?: { network: NetworkPort; clock: Clock; options: ConnectorOAuthOptions };
  serve?: { options: McpServeOptions; io: ServeIo };
}

const OAUTH_SERVER_KINDS: readonly string[] = ["http", "streamable-http", "sse", "ws"];
const SIDE_EFFECTS: readonly SideEffects[] = ["read", "write", "exec", "network"];

function findOAuthServer(deps: McpCliDeps, name: string): { url: string } | { error: string } {
  const server = discoverServers({ cwd: deps.cwd, env: deps.env, fs: deps.fs }).servers.get(name);
  if (server === undefined) return { error: `No MCP server named "${name}" is configured.` };
  const spec = server.spec;
  if (!OAUTH_SERVER_KINDS.includes(spec.kind) || !("url" in spec)) return { error: `MCP server "${name}" (${spec.kind}) does not use OAuth.` };
  return { url: spec.url };
}

async function commandLogin(deps: McpCliDeps, parsed: ParsedArgs, runtime: McpAsyncRuntime): Promise<McpCommandResult> {
  const name = parsed.positionals[0];
  if (name === undefined || name === "") return fail("mcp login: a server name is required");
  if (runtime.oauth === undefined) return fail("mcp login: OAuth is not available in this session");
  const found = findOAuthServer(deps, name);
  if ("error" in found) return fail(`mcp login: ${found.error}`);
  const auth = createConnectorAuth(name, found.url, runtime.oauth);
  const result = await auth.login();
  if (!result.ok) return fail(`mcp login: ${result.error.code}: ${result.error.message}`);
  return { code: 0, lines: [`Logged in to MCP server "${name}".`], data: { name, token: redactToken(result.value) } };
}

function commandLogout(deps: McpCliDeps, parsed: ParsedArgs, runtime: McpAsyncRuntime): McpCommandResult {
  const name = parsed.positionals[0];
  if (name === undefined || name === "") return fail("mcp logout: a server name is required");
  if (runtime.oauth === undefined) return fail("mcp logout: OAuth is not available in this session");
  const found = findOAuthServer(deps, name);
  if ("error" in found) return fail(`mcp logout: ${found.error}`);
  const removed = runtime.oauth.options.store.remove(name);
  return removed.ok ? { code: 0, lines: [`Removed stored credentials for MCP server "${name}".`] } : fail(`mcp logout: ${removed.error}`);
}

/**
 * Rozstrzyga skutki uboczne dopuszczone w trybie serwera: lista z flagi `--allow` ma pierwszeństwo, a bez
 * flagi obowiązuje lista z konfiguracji `DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW`, domyślnie wyłącznie odczyt. Wartość
 * `none` na liście oznacza brak dopuszczonych skutków; nieznana nazwa daje komunikat błędu.
 */
function allowedEffects(args: string[], env: EnvSource): SideEffects[] | string {
  const at = args.indexOf("--allow");
  const source = at < 0 ? "DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW" : "--allow";
  const raw = at < 0 ? readProgramsMcp(env).SERVE_ALLOW : (args[at + 1] ?? "").split(",").map((item) => item.trim()).filter((item) => item !== "");
  const named = raw.filter((item) => item !== "none");
  const unknown = named.find((item) => !(SIDE_EFFECTS as readonly string[]).includes(item));
  return unknown === undefined ? (named as SideEffects[]) : `mcp serve: unknown side effect ${JSON.stringify(unknown)} in ${source}`;
}

async function commandServeLoop(args: string[], env: EnvSource, runtime: McpAsyncRuntime): Promise<McpCommandResult> {
  if (runtime.serve === undefined) return fail("mcp serve: the server runtime is not attached to this session");
  const allowed = allowedEffects(args, env);
  if (typeof allowed === "string") return fail(allowed);
  const { options, io } = runtime.serve;
  const permission = permissionFor(allowed);
  const server = createMcpServer({ ...options, createContext: (signal) => ({ ...options.createContext(signal), permission }) });
  const handled = await serveLines(server, io);
  return { code: 0, lines: [`mcp serve: input closed after ${handled} message(s).`], data: { mode: "serve", transport: "stdio", handled, allowed } };
}

/**
 * Obsługuje polecenia wymagające operacji asynchronicznych: `serve` (pętla serwera MCP, w której skutki
 * uboczne narzędzi są dozwolone wyłącznie z listy flagi `--allow` albo, bez flagi, z konfiguracji
 * `DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW`, domyślnie wyłącznie odczyt), `login` (logowanie
 * OAuth connectora) oraz `logout` (usunięcie zapisanych poświadczeń). Pozostałe podpolecenia są obsługiwane
 * synchronicznie przez `runMcpCommand`.
 *
 * @param argv Lista argumentów polecenia obejmująca nazwę podpolecenia oraz jego argumenty.
 * @param deps Zależności poleceń przekazywane do obsługi podpolecenia.
 * @param runtime Środowisko asynchroniczne: OAuth oraz pętla serwera MCP.
 * @returns Wynik obsługi podpolecenia.
 */
async function runMcpCommandAsync(argv: string[], deps: McpCliDeps, runtime: McpAsyncRuntime): Promise<McpCommandResult> {
  const [sub, ...rest] = argv;
  if (sub === "serve") return commandServeLoop(rest, deps.env, runtime);
  if (sub === "login") return commandLogin(deps, parseArgs(rest), runtime);
  if (sub === "logout") return commandLogout(deps, parseArgs(rest), runtime);
  return runMcpCommand(argv, deps);
}

/**
 * Tworzy funkcję wyznaczającą ścieżkę pliku konfiguracji właściwą dla danego zakresu: projektu,
 * użytkownika albo lokalnego.
 *
 * @param cwd Katalog roboczy używany do wyznaczenia ścieżek konfiguracji.
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest ścieżka konfiguracji użytkownika.
 * @returns Funkcja zwracająca ścieżkę konfiguracji dla wskazanego zakresu albo wartość nieokreśloną.
 */
function defaultConfigPathForScope(cwd: string, env: EnvSource): (scope: ServerScope) => string | undefined {
  return (scope) => {
    if (scope === "project") return projectConfigPath(cwd, env);
    if (scope === "user") return env["DANACO_CODE_CLI_PROGRAMS_CONFIG"];
    return join(cwd, ".danaco", "mcp.local.json");
  };
}

function nodeWriteText(path: string, content: string): Result<void, string> {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileAtomicSync(path, content);
    return ok(undefined);
  } catch (error) {
    return err(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Składa domyślny zestaw zależności poleceń opartych na systemie plików oraz plikowym magazynie decyzji
 * zatwierdzenia.
 *
 * @param env Źródło zmiennych środowiskowych używane przez polecenia.
 * @param cwd Katalog roboczy używany przez polecenia.
 * @returns Domyślny zestaw zależności poleceń interfejsu wiersza poleceń.
 */
function defaultMcpCliDeps(env: EnvSource, cwd: string): McpCliDeps {
  return {
    env,
    cwd,
    fs: defaultConfigFs,
    writeText: nodeWriteText,
    approvals: openApprovalStore(env),
    configPathForScope: defaultConfigPathForScope(cwd, env),
  };
}

export { defaultConfigPathForScope, defaultMcpCliDeps, parseArgs, runMcpCommand, runMcpCommandAsync };
export type { McpAsyncRuntime, McpCliDeps, McpCommandResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
