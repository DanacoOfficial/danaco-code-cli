// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zbiera serwery MCP dostarczane przez pluginy: scala `mcpServers` z manifestu z plikiem `.mcp.json`
// i podstawia tokeny `${DANACO_PLUGIN_ROOT}` oraz `${DANACO_PROJECT_DIR}` (z aliasami `CLAUDE_*` dla
// zgodności). Wynik przekazuje integrator do podsystemu MCP; kolizja nazw serwerów trafia do wykazu.

import { TOKEN_PLUGIN_ROOT, TOKEN_PROJECT_DIR } from "./keys.ts";
import type { PluginFs, PluginLayout, PluginManifest } from "./manifest.ts";

type PluginMcpServer = Record<string, unknown>;

interface SubstitutionVars {
  pluginRoot: string;
  projectDir: string;
}

interface PluginMcpInput {
  name: string;
  dir: string;
  servers: Record<string, PluginMcpServer>;
}

interface CollectedMcp {
  servers: Record<string, PluginMcpServer>;
  provenance: Record<string, string>;
  conflicts: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tokenMap(vars: SubstitutionVars): Record<string, string> {
  return {
    [TOKEN_PLUGIN_ROOT]: vars.pluginRoot,
    [TOKEN_PROJECT_DIR]: vars.projectDir,
    CLAUDE_PLUGIN_ROOT: vars.pluginRoot,
    CLAUDE_PROJECT_DIR: vars.projectDir,
  };
}

function substituteTokens(value: string, vars: SubstitutionVars): string {
  const map = tokenMap(vars);
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name: string) => (Object.hasOwn(map, name) ? (map[name] ?? whole) : whole));
}

function substituteDeep(value: unknown, vars: SubstitutionVars): unknown {
  if (typeof value === "string") return substituteTokens(value, vars);
  if (Array.isArray(value)) return value.map((item) => substituteDeep(item, vars));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = substituteDeep(item, vars);
    return out;
  }
  return value;
}

/** Scala serwery z `.mcp.json` i z manifestu; wpis manifestu przesłania wpis z pliku. */
function readPluginServers(manifest: PluginManifest, layout: PluginLayout, fs: PluginFs): Record<string, PluginMcpServer> {
  const merged: Record<string, PluginMcpServer> = {};
  const file = fs.readFile(layout.mcp);
  if (file.ok) {
    try {
      const data: unknown = JSON.parse(file.value);
      if (isRecord(data) && isRecord(data["mcpServers"]))
        for (const [name, spec] of Object.entries(data["mcpServers"])) if (isRecord(spec)) merged[name] = spec;
    } catch {
      // Niepoprawny `.mcp.json` jest tu pomijany; zgłasza go walidacja pluginu.
    }
  }
  if (manifest.mcpServers !== undefined)
    for (const [name, spec] of Object.entries(manifest.mcpServers)) if (isRecord(spec)) merged[name] = spec;
  return merged;
}

/** Scala serwery wielu pluginów, podstawia tokeny i wykrywa kolizje nazw serwerów. */
function collectPluginMcpServers(plugins: readonly PluginMcpInput[], projectDir: string): CollectedMcp {
  const servers: Record<string, PluginMcpServer> = {};
  const provenance: Record<string, string> = {};
  const conflicts: string[] = [];
  for (const plugin of plugins) {
    const vars: SubstitutionVars = { pluginRoot: plugin.dir, projectDir };
    for (const [name, spec] of Object.entries(plugin.servers)) {
      if (Object.prototype.hasOwnProperty.call(servers, name)) {
        conflicts.push(name);
        continue;
      }
      servers[name] = substituteDeep(spec, vars) as PluginMcpServer;
      provenance[name] = plugin.name;
    }
  }
  return { servers, provenance, conflicts };
}

export { substituteTokens, substituteDeep, readPluginServers, collectPluginMcpServers };
export type { PluginMcpServer, SubstitutionVars, PluginMcpInput, CollectedMcp };
