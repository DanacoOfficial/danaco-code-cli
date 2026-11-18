// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł adaptera bramki uprawnień. Odpowiada za połączenie kontraktu narzędzia (prośba
// o zgodę z rodzajem skutków i celem) z bramką sektora uprawnień: mapuje prośbę na żądanie
// bramki, decyzję bramki na decyzję narzędzia (brak zdania bramki traktuje jak pytanie
// do operatora) i buduje funkcję zgody wstrzykiwaną do kontekstu narzędzia.

import { evaluate } from "../permissions/gate.ts";
import { gateContextFromConfig } from "../permissions/context.ts";
import type { EnvSource } from "../config/index.ts";
import type { GateContext, PermissionRequest as GateRequest } from "../permissions/gate.ts";
import type { PermissionDecision as GateDecision } from "../permissions/decision.ts";
import type { PermissionDecision, PermissionRequest } from "./tool.ts";

// --- Mapowanie prośby i decyzji ---
/** Funkcja bramki o sygnaturze evaluate; wstrzykiwana, aby testy nie zależały od reguł. */
type Evaluate = (request: GateRequest, context: GateContext) => Promise<GateDecision>;

/** Mapuje prośbę narzędzia na żądanie bramki: cel narzędzia trafia do pola treści. */
function mapRequest(request: PermissionRequest): GateRequest {
  return { tool: request.tool, input: request.input, ...(request.target !== undefined ? { content: request.target } : {}) };
}

/** Rzutuje poprawione wejście bramki na rekord; wartość niebędąca obiektem jest pomijana. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/**
 * Mapuje decyzję bramki: allow/ask/deny jeden do jednego, passthrough (bramka nie ma zdania)
 * na pytanie do operatora; powód to szczegół powodu bramki albo jego rodzaj.
 */
function mapDecision(decision: GateDecision): PermissionDecision {
  const behavior = decision.behavior === "passthrough" ? "ask" : decision.behavior;
  const reason = decision.reason.detail ?? decision.reason.type;
  const updated = asRecord(decision.updatedInput);
  return { behavior, reason, ...(updated !== undefined ? { updatedInput: updated } : {}) };
}

// --- Funkcja zgody dla kontekstu narzędzia ---
/** Buduje ctx.permission: każda prośba przechodzi przez bramkę w podanym kontekście. */
function permissionFromGate(context: GateContext, evaluateFn: Evaluate = evaluate): (request: PermissionRequest) => Promise<PermissionDecision> {
  return async (request) => mapDecision(await evaluateFn(mapRequest(request), context));
}

/**
 * Buduje ctx.permission z konfiguracji środowiska: kontekst bramki powstaje z grupy PERMISSION
 * z nadpisaniami (np. tryb, wykonanie zdalne), a każda prośba przechodzi przez bramkę.
 */
function permissionFromEnv(env: EnvSource, overrides?: Partial<GateContext>, evaluateFn: Evaluate = evaluate): (request: PermissionRequest) => Promise<PermissionDecision> {
  return permissionFromGate(gateContextFromConfig(env, overrides), evaluateFn);
}

export { mapDecision, mapRequest, permissionFromEnv, permissionFromGate };
export type { Evaluate };
