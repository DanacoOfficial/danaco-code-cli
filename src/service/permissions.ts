// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontrola uprawnień trybu usługi: decyzję wydaje sektor uprawnień, a pytanie trafia do klienta
// żądaniem sterującym `can_use_tool` z sugestiami. Odpowiedź klienta stosuje aktualizacje uprawnień,
// a odmowy są zapisywane do wyniku tury.

import { randomUUID } from "node:crypto";
import type { PermissionRuntime } from "../permissions/context.ts";
import { permissionEntry } from "../session/resume.ts";
import type { PermissionEntry } from "../session/resume.ts";
import { hostApproved } from "../session/rewind.ts";
import { formatWireUpdate } from "../permissions/updates.ts";
import { permissionFromRuntime } from "../tools/permission-adapter.ts";
import type { GatedDecision } from "../tools/permission-adapter.ts";
import type { PermissionDecision, PermissionRequest } from "../tools/tool.ts";
import type { PermissionResult } from "./protocol.ts";
import type { ControlRequests } from "./requests.ts";
import type { SessionState } from "./state.ts";

const PLAN_REASON = "Plan mode does not allow tools that change state.";

const PERMISSION_FAILED = "Tool permission request failed";

function parsePermissionResult(value: unknown): PermissionResult {
  if (typeof value !== "object" || value === null) throw new Error("Invalid permission response");
  const answer = value as Record<string, unknown>;
  if (answer.behavior === "allow") return answer as unknown as PermissionResult;
  if (answer.behavior === "deny" && typeof answer.message === "string") {
    return answer as unknown as PermissionResult;
  }
  throw new Error("Invalid permission response");
}

/** Port sektora uprawnień: decyzja sektora, aktualizacje z odpowiedzi klienta i decyzja operatora. */
interface SectorPort {
  evaluate(request: PermissionRequest): Promise<GatedDecision>;
  applyOperatorUpdates(raw: unknown): string | undefined;
  recordOperatorDecision(approved: boolean): void;
}

interface GateDeps {
  state: SessionState;
  requests: ControlRequests;
  currentToolUseId: () => string;
  signal: () => AbortSignal | undefined;
  sector: SectorPort;
  logError?: (text: string) => void;
  /** Wpis transkryptu sesji; pytanie o zgodę zapisuje stany `asked`, `answered` i `withdrawn`. */
  record?: (entry: PermissionEntry) => void;
  nextId?: () => string;
}

/** Aktualizacje klienta przechodzą rozbiór i walidację sektora; zwracany jest opis błędu albo nic. */
function sectorPort(runtime: PermissionRuntime): SectorPort {
  return {
    evaluate: permissionFromRuntime(runtime),
    applyOperatorUpdates(raw) {
      if (raw === undefined || raw === null) return undefined;
      const parsed = runtime.parseUpdates(raw);
      if (!parsed.ok) return parsed.error.message;
      const applied = runtime.applyUpdates(parsed.value, "operator");
      return applied.ok ? undefined : applied.error.message;
    },
    recordOperatorDecision: (approved) => runtime.context.autoMode.recordOperatorDecision(approved),
  };
}

function recordDenial(state: SessionState, request: PermissionRequest, toolUseId: string): void {
  const denial = { tool_name: request.tool, tool_use_id: toolUseId, tool_input: request.input };
  state.denials.push(denial);
}

/** Rozpoznaje odmowę wynikającą z trybu plan; w usłudze nie jest ona przekazywana do klienta. */
function planFloor(decision: GatedDecision): boolean {
  return decision.reasonType === "mode" && decision.mode === "plan";
}

function askBody(request: PermissionRequest, decision: GatedDecision, toolUseId: string) {
  const suggestions = (decision.permissionSuggestions ?? []).map(formatWireUpdate);
  return {
    subtype: "can_use_tool" as const,
    tool_name: request.tool,
    input: request.input,
    tool_use_id: toolUseId,
    ...(suggestions.length > 0 ? { permission_suggestions: suggestions } : {}),
    ...(decision.blockedPath !== undefined ? { blocked_path: decision.blockedPath } : {}),
    ...(decision.reason !== undefined ? { decision_reason: decision.reason } : {}),
  };
}

/** Pytanie i odpowiedź trafiają do transkryptu: pytanie bez odpowiedzi wycofuje wznowienie sesji. */
async function askedClient(deps: GateDeps, request: PermissionRequest, decision: GatedDecision, toolUseId: string): Promise<PermissionResult> {
  const signal = deps.signal();
  const requestId = deps.nextId?.() ?? randomUUID();
  const pending = { requestId, toolUseId, tool: request.tool };
  deps.record?.(permissionEntry(pending, "asked"));
  try {
    const answer = await deps.requests.send(askBody(request, decision, toolUseId), { parse: parsePermissionResult, requestId, ...(signal ? { signal } : {}) });
    deps.record?.(permissionEntry(pending, "answered"));
    return answer;
  } catch (failure) {
    deps.record?.(permissionEntry(pending, "withdrawn"));
    throw failure;
  }
}

async function askClient(deps: GateDeps, request: PermissionRequest, decision: GatedDecision, toolUseId: string): Promise<PermissionDecision> {
  const answer = await askedClient(deps, request, decision, toolUseId);
  deps.sector.recordOperatorDecision(answer.behavior === "allow");
  if (answer.behavior !== "allow") {
    recordDenial(deps.state, request, toolUseId);
    return { behavior: "deny", reason: answer.message };
  }
  const failure = deps.sector.applyOperatorUpdates(answer.updatedPermissions);
  if (failure !== undefined) deps.logError?.(`[service] permission updates were not applied: ${failure}\n`);
  return answer.updatedInput ? { behavior: "allow", updatedInput: answer.updatedInput } : { behavior: "allow" };
}

function createPermissionGate(deps: GateDeps) {
  return async (request: PermissionRequest): Promise<PermissionDecision> => {
    if (hostApproved(request)) return { behavior: "allow" };
    const toolUseId = deps.currentToolUseId();
    try {
      const decision = await deps.sector.evaluate(request);
      if (decision.behavior === "allow") {
        return decision.updatedInput ? { behavior: "allow", updatedInput: decision.updatedInput } : { behavior: "allow" };
      }
      if (decision.behavior === "ask" && !planFloor(decision)) return await askClient(deps, request, decision, toolUseId);
      recordDenial(deps.state, request, toolUseId);
      const reason = decision.behavior === "ask" ? PLAN_REASON : decision.reason;
      return reason === undefined ? { behavior: "deny" } : { behavior: "deny", reason };
    } catch (failure) {
      recordDenial(deps.state, request, toolUseId);
      const name = failure instanceof Error ? `${failure.name}: ${failure.message}` : `${failure}`;
      return { behavior: "deny", reason: `${PERMISSION_FAILED}: ${name}` };
    }
  };
}

export { PLAN_REASON, PERMISSION_FAILED, parsePermissionResult, sectorPort, createPermissionGate };
export type { GateDeps, SectorPort };
