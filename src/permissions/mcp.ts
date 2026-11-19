// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzia MCP w bramce uprawnień: rozbiór nazwy narzędzia na serwer i narzędzie, listy serwerów
// dozwolonych i zabronionych z warstw ustawień oraz tryb uprawnień nadpisany dla serwera.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { isPermissionMode, narrowMode, parseExternalMode } from "./modes.ts";
import type { ExternalPermissionMode, PermissionMode } from "./modes.ts";
import type {
  McpAccess,
  McpLayerLists,
  McpServerPolicy,
  McpToolName,
  PermissionRequest,
  UpdateError,
} from "./types.ts";

/** Przedrostek nazwy narzędzia MCP; stała protokołu. */
const MCP_TOOL_PREFIX = "mcp__";

const MCP_SEPARATOR = "__";

/** Serwer to człon do pierwszego separatora; pusty daje brak wyniku. */
function parseMcpToolName(tool: string): McpToolName | undefined {
  if (!tool.startsWith(MCP_TOOL_PREFIX)) return undefined;
  const rest = tool.slice(MCP_TOOL_PREFIX.length);
  const cut = rest.indexOf(MCP_SEPARATOR);
  const server = cut === -1 ? rest : rest.slice(0, cut);
  if (server.length === 0) return undefined;
  const name = cut === -1 ? "" : rest.slice(cut + MCP_SEPARATOR.length);
  return name.length === 0 ? { server } : { server, tool: name };
}

/** Pole żądania ma pierwszeństwo przed rozbiorem nazwy. */
function mcpServerOf(request: PermissionRequest): string | undefined {
  if (typeof request.mcpServer === "string" && request.mcpServer.length > 0) return request.mcpServer;
  return parseMcpToolName(request.tool)?.server;
}

/** Nazwa serwera może zawierać separator, więc bez pola żądania możliwy jest każdy człon kończący się przed separatorem. */
function mcpServerCandidates(request: PermissionRequest): string[] {
  if (typeof request.mcpServer === "string" && request.mcpServer.length > 0) return [request.mcpServer];
  const parsed = parseMcpToolName(request.tool);
  if (parsed === undefined) return [];
  const rest = request.tool.slice(MCP_TOOL_PREFIX.length);
  const names = [parsed.server];
  for (let cut = rest.indexOf(MCP_SEPARATOR, parsed.server.length + 1); cut !== -1; cut = rest.indexOf(MCP_SEPARATOR, cut + 1)) {
    if (cut + MCP_SEPARATOR.length < rest.length) names.push(rest.slice(0, cut));
  }
  return names;
}

function mergeNames(lists: readonly (readonly string[] | undefined)[]): string[] {
  const merged = new Set<string>();
  for (const list of lists) for (const name of list ?? []) merged.add(name);
  return [...merged];
}

/** Przy `managedServersOnly` lista dozwolonych pochodzi tylko z polityki. */
function resolveMcpPolicy(
  layers: readonly McpLayerLists[],
  managedServersOnly: boolean,
  overrides: Readonly<Record<string, ExternalPermissionMode>>,
): McpServerPolicy {
  const considered = managedServersOnly ? layers.filter((entry) => entry.layer === "managed") : layers;
  const defining = considered.filter((entry) => entry.allowed !== undefined);
  const policy: McpServerPolicy = {
    denied: mergeNames(layers.map((entry) => entry.denied)),
    modeOverrides: Object.fromEntries(Object.entries(overrides)),
  };
  if (defining.length === 0) return policy;
  return { ...policy, allowed: mergeNames(defining.map((entry) => entry.allowed)) };
}

/** Lista zabronionych wygrywa z listą dozwolonych. */
function checkMcpServer(server: string, policy: McpServerPolicy): McpAccess {
  const name = JSON.stringify(server);
  if (policy.denied.includes(server)) {
    return { allowed: false, reason: `MCP server ${name} is blocked by the deniedMcpServers setting` };
  }
  if (policy.allowed !== undefined && !policy.allowed.includes(server)) {
    return { allowed: false, reason: `MCP server ${name} is not listed in the allowedMcpServers setting` };
  }
  return { allowed: true };
}

/** Każda możliwa nazwa serwera musi przejść listy; odmowa dla jednej zamyka żądanie. */
function checkMcpServers(servers: readonly string[], policy: McpServerPolicy): McpAccess {
  for (const server of servers) {
    const access = checkMcpServer(server, policy);
    if (!access.allowed) return access;
  }
  return { allowed: true };
}

/** Nadpisanie nigdy nie poszerza trybu sesji; wpis nieznany działa jak `default`. */
function mcpEffectiveMode(
  mode: PermissionMode,
  server: string | undefined,
  overrides: Readonly<Record<string, PermissionMode>>,
): PermissionMode {
  if (server === undefined || !Object.hasOwn(overrides, server)) return mode;
  const declared: unknown = overrides[server];
  const override = typeof declared === "string" && isPermissionMode(declared) ? declared : "default";
  return narrowMode(override, mode) ?? mode;
}

/** Wartość `null` zdejmuje nadpisanie. */
function validateModeOverride(mode: string | null): Result<ExternalPermissionMode | undefined, UpdateError> {
  if (mode === null) return ok(undefined);
  if (typeof mode !== "string") return err({ code: "invalid", message: "MCP mode override must be a string or null" });
  const parsed = parseExternalMode(mode);
  if (parsed !== undefined) return ok(parsed);
  if (isPermissionMode(mode.trim())) {
    return err({ code: "internal-mode", message: `mode ${JSON.stringify(mode.trim())} is internal and cannot be an MCP override` });
  }
  return err({ code: "invalid", message: `unknown permission mode ${JSON.stringify(mode)} in an MCP override` });
}

export {
  MCP_TOOL_PREFIX,
  MCP_SEPARATOR,
  parseMcpToolName,
  mcpServerOf,
  mcpServerCandidates,
  resolveMcpPolicy,
  checkMcpServer,
  checkMcpServers,
  mcpEffectiveMode,
  validateModeOverride,
};
