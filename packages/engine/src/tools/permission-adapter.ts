// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/permission-adapter.ts
// Responsibility:   Moduł permission-adapter.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/permission-adapter — adapter uprawnień narzędzi.
 *
 * Odpowiedzialność: moduł łączy prośbę narzędzia o zgodę z bramą sektora uprawnień i przekazuje
 * hostowi decyzję wraz z jej danymi. Wywołanie narzędzia natywnego jest oceniane przed przyjęciem
 * przez wykonawcę, a prośba zadania w tle w chwili skutku.
 *
 * Zależności: moduł korzysta z bramy, kontekstu, zgód i wywołań natywnych sektora uprawnień, z
 * narzędzi natywnych oraz z kontraktu narzędzia.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { evaluate } from "../permissions/gate.ts";
import { gateContextFromConfig } from "../permissions/context.ts";
import { parseMcpToolName } from "../permissions/mcp.ts";
import { currentWorkScope } from "../permissions/consent.ts";
import { nativeCallFacts } from "../permissions/native-calls.ts";
import { tools as nativeTools } from "./native/index.ts";
import type { ToolDefinition as NativeDefinition } from "./native/core/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { GateHost, PermissionRuntime } from "../permissions/context.ts";
import type { GateContext, PermissionRequest as GateRequest } from "../permissions/gate.ts";
import type { PermissionDecision as GateDecision, PermissionReasonType } from "../permissions/decision.ts";
import type { PermissionSuggestion } from "../permissions/types.ts";
import type { PermissionDecision, PermissionRequest, ToolDefinition } from "./tool.ts";

/**
 * Funkcja oceny żądania przez bramę uprawnień: przyjmuje żądanie i kontekst bramy, zwraca decyzję bramy.
 */
type Evaluate = (request: GateRequest, context: GateContext) => Promise<GateDecision>;

/**
 * Funkcja uprawnień narzędzia: przyjmuje prośbę o zgodę i zwraca decyzję wraz z danymi dla hosta.
 */
type PermissionFunction = (request: PermissionRequest) => Promise<GatedDecision>;

/** Rozstrzygnięcie dla narzędzia z danymi dla hosta; `firm` oznacza pytanie twarde. */
interface GatedDecision extends PermissionDecision {
  reasonType?: PermissionReasonType;
  mode?: string;
  permissionSuggestions?: PermissionSuggestion[];
  blockedPath?: string;
  firm?: boolean;
  forwardToParent?: boolean;
  /** Zgodę rozstrzygnie prośba samego narzędzia jako zadania w tle. */
  deferred?: boolean;
}

/**
 * Uzasadnienie decyzji odroczonej, gdy o zgodzie rozstrzyga prośba zadania w tle.
 */
const DEFERRED_REASON = "consent is settled by the request of the work in the background";
const OUTSIDE_SCOPE_REASON = "the write lies outside the write roots of the operator";
const OUTSIDE_SCOPE_FIELD = "outside_scope";

let nativeIndex: ReadonlyMap<string, NativeDefinition> | undefined;

let admission: string | undefined;

function takeAdmission(tool: string): boolean {
  const armed = admission === tool;
  admission = undefined;
  return armed;
}

function nativeDefinition(name: string): NativeDefinition | undefined {
  nativeIndex ??= new Map(nativeTools.map((tool) => [tool.name, tool]));
  return nativeIndex.get(name);
}

/** Cel narzędzia trafia do pola treści, a pole `command` wejścia do polecenia. */
function mapRequest(request: PermissionRequest): GateRequest {
  const command = Object.hasOwn(request.input, "command") ? request.input["command"] : undefined;
  return {
    tool: request.tool,
    input: request.input,
    sideEffects: request.sideEffects,
    ...(typeof command === "string" ? { command } : {}),
    // Działanie na celu zdalnym jest sieciowe, więc reguły domen widzą host celu; polecenie zostaje w polu `command`.
    ...(request.remote !== undefined ? { content: request.remote.host } : request.target !== undefined ? { content: request.target } : {}),
  };
}

/** Kontekst bramki z opisem celu zdalnego w kontekście klasyfikatora; bez celu zdalnego kontekst zostaje bez zmian. */
function withTarget(context: GateContext, remote: PermissionRequest["remote"]): GateContext {
  if (remote === undefined) return context;
  const base = context.classifierContext;
  const target = { kind: remote.kind, host: remote.host, cwd: remote.cwd };
  return { ...context, classifierContext: () => ({ ...(base?.() ?? {}), target }) as ReturnType<NonNullable<GateContext["classifierContext"]>> };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** Rozstrzygnięcie passthrough staje się pytaniem; powód to szczegół powodu albo jego rodzaj. */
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

/** Funkcja dotyczy: odmowy niezależne od trybu i reguł. */
function nativeRefusal(request: PermissionRequest): string | undefined {
  if (Object.hasOwn(request.input, OUTSIDE_SCOPE_FIELD) && request.input[OUTSIDE_SCOPE_FIELD] === true) return OUTSIDE_SCOPE_REASON;
  return undefined;
}

/**
 * Ocena przed przyjęciem (`admitted`) liczy skutek polecenia i odkłada pytanie o wywołanie, które samo poprosi o zgodę.
 * Prośba zadania w tle jest oceniana w całości, a jej pytanie trafia do rejestru oczekujących. Prośba spoza obu etapów
 * (potwierdzenie żądane przez hook, narzędzie Code CLI o tej samej nazwie) dostaje ocenę bez odkładania.
 */
async function nativeDecision(request: PermissionRequest, definition: NativeDefinition, context: GateContext, evaluateFn: Evaluate, admitted: boolean): Promise<GatedDecision> {
  const refusal = nativeRefusal(request);
  if (refusal !== undefined) return { behavior: "deny", reason: refusal, reasonType: "safetyCheck" };
  const scope = currentWorkScope();
  if (scope !== undefined) {
    scope.gate = context;
    const settled = mapDecision(await evaluateFn(mapRequest(request), withTarget(context, request.remote)));
    if (settled.behavior === "ask") scope.ledger.awaiting(scope.entry, settled.reason);
    return settled;
  }
  if (!admitted) return mapDecision(await evaluateFn(mapRequest(request), context));
  const facts = nativeCallFacts(definition, request.input);
  const decision = mapDecision(await evaluateFn({ ...mapRequest(request), sideEffects: facts.sideEffects }, context));
  if (decision.behavior !== "ask" || !facts.asksInWork || facts.sideEffects === "read") return decision;
  return { behavior: "allow", reason: DEFERRED_REASON, reasonType: decision.reasonType ?? "default", deferred: true };
}

/**
 * Tworzy funkcję uprawnień narzędzia opartą na bramie sektora uprawnień. Wywołania narzędzi natywnych
 * są oceniane na podstawie ich definicji, pozostałe na podstawie odwzorowanego żądania.
 *
 * @param context Kontekst bramy uprawnień.
 * @param evaluateFn Funkcja oceny żądania; domyślnie ocena bramy uprawnień.
 * @returns Funkcja uprawnień zwracająca decyzję wraz z danymi dla hosta.
 */
function permissionFromGate(context: GateContext, evaluateFn: Evaluate = evaluate): PermissionFunction {
  return async (request) => {
    const admitted = takeAdmission(request.tool);
    const definition = nativeDefinition(request.tool);
    if (definition === undefined) return mapDecision(await evaluateFn(mapRequest(request), context));
    return nativeDecision(request, definition, context, evaluateFn, admitted);
  };
}

/** Funkcja dotyczy: podgląd decyzji bez pytania Operatora, bez hooka zgody i bez odkładania pytania. */
function previewFromGate(context: GateContext, evaluateFn: Evaluate = evaluate): PermissionFunction {
  return async (request) => {
    const definition = nativeDefinition(request.tool);
    const refusal = definition === undefined ? undefined : nativeRefusal(request);
    if (refusal !== undefined) return { behavior: "deny", reason: refusal, reasonType: "safetyCheck" };
    const mapped = mapRequest(request);
    const { hook: _hook, ...silent } = context;
    const sideEffects = definition === undefined ? request.sideEffects : nativeCallFacts(definition, request.input).sideEffects;
    return mapDecision(await evaluateFn({ ...mapped, sideEffects }, silent));
  };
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

/**
 * Narzędzia odczytu i serwerów MCP nie proszą same o zgodę, a każde narzędzie natywne przechodzi bramkę przed przyjęciem
 * przez wykonawcę. Rejestr wywołuje funkcję zgody w tym samym kroku, więc znacznik etapu wygasa wraz z nim.
 */
function needsGateBeforeRun(tool: ToolDefinition): boolean {
  if (nativeDefinition(tool.name) === undefined) return tool.sideEffects === "read" || parseMcpToolName(tool.name) !== undefined;
  admission = tool.name;
  queueMicrotask(() => {
    admission = undefined;
  });
  return true;
}

export {
  DEFERRED_REASON,
  mapDecision,
  mapRequest,
  nativeRefusal,
  needsGateBeforeRun,
  permissionForSubagent,
  permissionFromEnv,
  permissionFromGate,
  permissionFromRuntime,
  previewFromGate,
};
export type { Evaluate, GatedDecision, PermissionFunction };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
