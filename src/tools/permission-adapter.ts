// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adapter łączy prośbę narzędzia o zgodę z bramką sektora uprawnień i oddaje hostowi decyzję z jej danymi.

import { evaluate } from "../permissions/gate.ts";
import { gateContextFromConfig } from "../permissions/context.ts";
import { parseMcpToolName } from "../permissions/mcp.ts";
import type { EnvSource } from "../config/index.ts";
import type { GateHost, PermissionRuntime } from "../permissions/context.ts";
import type { GateContext, PermissionRequest as GateRequest } from "../permissions/gate.ts";
import type { PermissionDecision as GateDecision, PermissionReasonType } from "../permissions/decision.ts";
import type { PermissionSuggestion } from "../permissions/types.ts";
import type { PermissionDecision, PermissionRequest, ToolDefinition } from "./tool.ts";

type Evaluate = (request: GateRequest, context: GateContext) => Promise<GateDecision>;

type PermissionFunction = (request: PermissionRequest) => Promise<GatedDecision>;

/** Decyzja narzędzia z danymi dla hosta; `firm` oznacza pytanie twarde. */
interface GatedDecision extends PermissionDecision {
  reasonType?: PermissionReasonType;
  mode?: string;
  permissionSuggestions?: PermissionSuggestion[];
  blockedPath?: string;
  firm?: boolean;
  forwardToParent?: boolean;
}

/** Cel narzędzia trafia do pola treści, a pole `command` wejścia do polecenia. */
function mapRequest(request: PermissionRequest): GateRequest {
  const command = Object.hasOwn(request.input, "command") ? request.input["command"] : undefined;
  return {
    tool: request.tool,
    input: request.input,
    sideEffects: request.sideEffects,
    ...(typeof command === "string" ? { command } : {}),
    ...(request.target !== undefined ? { content: request.target } : {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** Decyzja passthrough staje się pytaniem; powód to szczegół powodu albo jego rodzaj. */
function mapDecision(decision: GateDecision): GatedDecision {
  const behavior = decision.behavior === "passthrough" ? "ask" : decision.behavior;
  const updated = asRecord(decision.updatedInput);
  const mapped: GatedDecision = { behavior, reason: decision.reason.detail ?? decision.reason.type, reasonType: decision.reason.type };
  if (updated !== undefined) mapped.updatedInput = updated;
  if (decision.reason.mode !== undefined) mapped.mode = decision.reason.mode;
  if (decision.permissionSuggestions !== undefined) mapped.permissionSuggestions = decision.permissionSuggestions;
  if (decision.blockedPath !== undefined) mapped.blockedPath = decision.blockedPath;
  if (decision.suppressAlwaysAllowRule === true) mapped.firm = true;
  if (decision.forwardToParent === true) mapped.forwardToParent = true;
  return mapped;
}

function permissionFromGate(context: GateContext, evaluateFn: Evaluate = evaluate): PermissionFunction {
  return async (request) => mapDecision(await evaluateFn(mapRequest(request), context));
}

/** Kontekst powstaje z grupy PERMISSION i warstw ustawień; nadpisania dają migawkę. */
function permissionFromEnv(env: EnvSource, overrides?: Partial<GateContext>, evaluateFn: Evaluate = evaluate, host?: GateHost): PermissionFunction {
  return permissionFromGate(gateContextFromConfig(env, overrides, host), evaluateFn);
}

/** Tryb i reguły sesji są czytane przy każdej prośbie. */
function permissionFromRuntime(runtime: PermissionRuntime, evaluateFn: Evaluate = evaluate): PermissionFunction {
  return permissionFromGate(runtime.context, evaluateFn);
}

/** Pytanie podagenta z oznaczeniem przekazania rozstrzyga funkcja zgody sesji nadrzędnej. */
function permissionForSubagent(context: GateContext, parent: PermissionFunction, evaluateFn: Evaluate = evaluate): PermissionFunction {
  const own = permissionFromGate(context, evaluateFn);
  return async (request) => {
    const decision = await own(request);
    return decision.behavior === "ask" && decision.forwardToParent === true ? parent(request) : decision;
  };
}

/** Narzędzia odczytu i serwerów MCP nie proszą same o zgodę. */
function needsGateBeforeRun(tool: ToolDefinition): boolean {
  return tool.sideEffects === "read" || parseMcpToolName(tool.name) !== undefined;
}

export { mapDecision, mapRequest, needsGateBeforeRun, permissionForSubagent, permissionFromEnv, permissionFromGate, permissionFromRuntime };
export type { Evaluate, GatedDecision, PermissionFunction };
