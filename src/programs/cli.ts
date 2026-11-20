// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł poleceń `mcp` wywoływany z wejścia CLI: add, remove, list, get, add-json,
// reset-project-choices i serve. Zapis i odczyt plików oraz magazyn zatwierdzeń są wstrzykiwane,
// dlatego polecenia działają na mockach w testach, a integrator podaje realne wejścia przy wpięciu.

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { err, ok, writeFileAtomicSync } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { EnvSource } from "../config/index.ts";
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

interface McpCliDeps {
  env: EnvSource;
  cwd: string;
  fs: ConfigFs;
  writeText: (path: string, content: string) => Result<void, string>;
  approvals: ApprovalStore;
  configPathForScope: (scope: ServerScope) => string | undefined;
}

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
  if (lines.length === 0) lines.push("No MCP servers are configured.");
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
    lines: ["mcp serve: exposing Danaco Code tools over MCP (stdio); integrator attaches the server loop."],
    data: { mode: "serve", transport: "stdio", cwd: deps.cwd },
  };
}

function fail(message: string): McpCommandResult {
  return { code: 1, lines: [message] };
}

/** Rozdziela polecenie `mcp <sub>` na obsługę jednego podpolecenia. */
function runMcpCommand(argv: string[], deps: McpCliDeps): McpCommandResult {
  const [sub, ...rest] = argv;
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
      return fail(`mcp: unknown subcommand ${JSON.stringify(sub ?? "")}`);
  }
}

function defaultConfigPathForScope(cwd: string, env: EnvSource): (scope: ServerScope) => string | undefined {
  return (scope) => {
    if (scope === "project") return projectConfigPath(cwd, env);
    if (scope === "user") return env["DANACO_PROGRAMS_CONFIG"];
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

/** Składa domyślne wejścia poleceń `mcp` na realnym systemie plików i magazynie zatwierdzeń. */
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

export { defaultConfigPathForScope, defaultMcpCliDeps, parseArgs, runMcpCommand };
export type { McpCliDeps, McpCommandResult };
