// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polityka ładowania serwerów MCP: listy dozwolonych i zabronionych łączą się z zatwierdzeniem
// serwera projektu. Kolejność kontroli: serwer zabroniony, serwer spoza listy dozwolonych, następnie
// stan zatwierdzenia serwera projektu (wyłączony, odrzucony, oczekujący); w pozostałych przypadkach serwer jest ładowany.

import type { EnvSource } from "../config/index.ts";
import { readProgramsMcp } from "./mcp-keys.ts";
import { projectApproval, readScopeSettings } from "./scopes.ts";
import type { ApprovalSnapshot, ApprovalStore, ScopeSettings } from "./scopes.ts";
import type { DiscoveredServer, DiscoveryResult, ServerScope } from "./config-discovery.ts";

type PolicyOutcome = "load" | "denied" | "pending_approval" | "rejected" | "skipped";

interface PolicyResult {
  name: string;
  scope: ServerScope;
  outcome: PolicyOutcome;
  reason: string;
}

interface PolicySettings {
  allowed: string[];
  denied: string[];
}

interface PolicyContext {
  allowed: ReadonlySet<string>;
  denied: ReadonlySet<string>;
  managed: ReadonlySet<string>;
  scopeSettings: ScopeSettings;
  approvals: ApprovalSnapshot;
}

interface SelectionReport {
  load: DiscoveredServer[];
  results: PolicyResult[];
}

/** Odczytuje listy polityki (dozwolone, zabronione) z grupy PROGRAMS. */
function readPolicySettings(env: EnvSource): PolicySettings {
  const values = readProgramsMcp(env);
  return { allowed: values.ALLOWED_SERVERS, denied: values.DENIED_SERVERS };
}

/** Składa kontekst polityki z ustawień środowiska i stanu zatwierdzeń projektu. */
function buildPolicyContext(
  env: EnvSource,
  store: ApprovalStore,
  projectDir: string,
  managed: Iterable<string> = [],
): PolicyContext {
  const policy = readPolicySettings(env);
  return {
    allowed: new Set(policy.allowed),
    denied: new Set(policy.denied),
    managed: new Set(managed),
    scopeSettings: readScopeSettings(env),
    approvals: store.snapshot(projectDir),
  };
}

function approvalOutcome(state: ReturnType<typeof projectApproval>): { outcome: PolicyOutcome; reason: string } | undefined {
  if (state === "rejected") return { outcome: "rejected", reason: "server was rejected for this project" };
  if (state === "disabled") return { outcome: "skipped", reason: "server is in disabledMcpjsonServers" };
  if (state === "pending") return { outcome: "pending_approval", reason: "project server awaits approval" };
  return undefined;
}

/** Rozstrzyga pojedynczy serwer względem polityki i zatwierdzenia projektu. */
function resolveServer(server: DiscoveredServer, ctx: PolicyContext): PolicyResult {
  const base = { name: server.name, scope: server.scope };
  if (ctx.denied.has(server.name)) return { ...base, outcome: "denied", reason: "server is on deniedMcpServers" };
  const managed = ctx.managed.has(server.name);
  if (ctx.allowed.size > 0 && !ctx.allowed.has(server.name) && !managed)
    return { ...base, outcome: "denied", reason: "server is not on allowedMcpServers" };
  if (server.scope === "project" && !managed) {
    const state = projectApproval(server.name, ctx.scopeSettings, ctx.approvals);
    const blocked = approvalOutcome(state);
    if (blocked !== undefined) return { ...base, ...blocked };
  }
  return { ...base, outcome: "load", reason: "server passed policy and approval" };
}

/** Rozstrzyga wszystkie odkryte serwery i wydziela listę do załadowania. */
function selectServers(discovery: DiscoveryResult, ctx: PolicyContext): SelectionReport {
  const load: DiscoveredServer[] = [];
  const results: PolicyResult[] = [];
  for (const server of discovery.servers.values()) {
    const result = resolveServer(server, ctx);
    results.push(result);
    if (result.outcome === "load") load.push(server);
  }
  return { load, results };
}

export { buildPolicyContext, readPolicySettings, resolveServer, selectServers };
export type { PolicyContext, PolicyOutcome, PolicyResult, PolicySettings, SelectionReport };
