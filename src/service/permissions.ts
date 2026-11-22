// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/permissions (sektor service Danaco Code).
// Odpowiedzialność: moduł prowadzi kontrolę uprawnień trybu usługi. Rozstrzygnięcie wydaje sektor
//   uprawnień, a pytanie jest kierowane do klienta żądaniem sterującym `can_use_tool` wraz z sugestiami.
//   Odpowiedź klienta powoduje zastosowanie aktualizacji uprawnień, a odmowy są zapisywane do wyniku
//   tury.
// Zależności: funkcja `randomUUID` z modułu `node:crypto`; typ `PermissionRuntime` z modułu kontekstu
//   uprawnień; funkcja `permissionEntry` i typ `PermissionEntry` z modułu wznowienia sesji; funkcja
//   `hostApproved` z modułu przewijania sesji; funkcja `formatWireUpdate` z modułu aktualizacji
//   uprawnień; funkcja `permissionFromRuntime` i typ `GatedDecision` z adaptera uprawnień; typy
//   `PermissionDecision` i `PermissionRequest` z modułu narzędzi; typ `PermissionResult` z modułu
//   protokołu; typy `ControlRequests` i `SessionState` z sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/** Uzasadnienie odmowy wynikającej z trybu planu, w którym narzędzia zmieniające stan są niedostępne. */
const PLAN_REASON = "Plan mode does not allow tools that change state.";

/** Prefiks uzasadnienia odmowy spowodowanej niepowodzeniem żądania uprawnienia. */
const PERMISSION_FAILED = "Tool permission request failed";

/**
 * Interpretuje odpowiedź klienta na żądanie uprawnienia.
 *
 * @param value Surowa odpowiedź klienta.
 * @returns Wynik uprawnienia o zachowaniu `allow` albo `deny` wraz z komunikatem.
 * @throws Error, gdy odpowiedź nie jest obiektem albo nie zawiera poprawnego zachowania.
 */
function parsePermissionResult(value: unknown): PermissionResult {
  if (typeof value !== "object" || value === null) throw new Error("Invalid permission response");
  const answer = value as Record<string, unknown>;
  if (answer.behavior === "allow") return answer as unknown as PermissionResult;
  if (answer.behavior === "deny" && typeof answer.message === "string") {
    return answer as unknown as PermissionResult;
  }
  throw new Error("Invalid permission response");
}

/**
 * Port sektora uprawnień. Metoda `evaluate` zwraca rozstrzygnięcie sektora dla żądania, metoda
 * `applyOperatorUpdates` stosuje aktualizacje uprawnień z odpowiedzi klienta i zwraca opis błędu
 * albo wartość niezdefiniowaną, a metoda `recordOperatorDecision` odnotowuje rozstrzygnięcie Operatora.
 */
interface SectorPort {
  evaluate(request: PermissionRequest): Promise<GatedDecision>;
  applyOperatorUpdates(raw: unknown): string | undefined;
  recordOperatorDecision(approved: boolean): void;
}

/**
 * Zależności kontroli uprawnień. Struktura gromadzi stan sesji, kanał żądań sterujących, dostęp do
 * bieżącego identyfikatora użycia narzędzia i sygnału przerwania, port sektora uprawnień oraz
 * opcjonalne funkcje zapisu błędów, zapisu wpisów transkryptu i generowania identyfikatorów żądań.
 */
interface GateDeps {
  state: SessionState;
  requests: ControlRequests;
  currentToolUseId: () => string;
  signal: () => AbortSignal | undefined;
  sector: SectorPort;
  logError?: (text: string) => void;
  /** Zapis wpisu transkryptu sesji; pytanie o zgodę odnotowuje stany `asked`, `answered` i `withdrawn`. */
  record?: (entry: PermissionEntry) => void;
  nextId?: () => string;
}

/**
 * Tworzy port sektora uprawnień na podstawie środowiska uruchomieniowego uprawnień.
 *
 * Aktualizacje zgłoszone przez klienta przechodzą rozbiór i walidację sektora; niepowodzenie jest
 * zwracane jako opis błędu, a powodzenie jako wartość niezdefiniowana.
 *
 * @param runtime Środowisko uruchomieniowe uprawnień.
 * @returns Port sektora uprawnień.
 */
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

/**
 * Zapisuje odmowę uprawnienia w stanie sesji.
 *
 * @param state Stan sesji, do którego dopisywana jest odmowa.
 * @param request Żądanie uprawnienia, którego dotyczy odmowa.
 * @param toolUseId Identyfikator użycia narzędzia związany z odmową.
 */
function recordDenial(state: SessionState, request: PermissionRequest, toolUseId: string): void {
  const denial = { tool_name: request.tool, tool_use_id: toolUseId, tool_input: request.input };
  state.denials.push(denial);
}

/**
 * Rozpoznaje rozstrzygnięcie wynikające z progu trybu planu, które w trybie usługi nie jest
 * przekazywane do klienta.
 *
 * @param decision Rozstrzygnięcie sektora uprawnień.
 * @returns Wartość prawda, gdy rozstrzygnięcie wynika z progu trybu planu.
 */
function planFloor(decision: GatedDecision): boolean {
  return decision.reasonType === "mode" && decision.mode === "plan";
}

/**
 * Buduje treść żądania `can_use_tool` kierowanego do klienta.
 *
 * Do treści dołączane są sugestie uprawnień, ścieżka zablokowana oraz uzasadnienie wyłącznie wtedy,
 * gdy występują w rozstrzygnięciu.
 *
 * @param request Żądanie uprawnienia dotyczące narzędzia.
 * @param decision Rozstrzygnięcie sektora uprawnień.
 * @param toolUseId Identyfikator użycia narzędzia.
 * @returns Treść żądania `can_use_tool`.
 */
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

/**
 * Kieruje pytanie o zgodę do klienta i odnotowuje jego przebieg w transkrypcie sesji.
 *
 * Pytanie odnotowuje stan `asked`, otrzymanie odpowiedzi stan `answered`, a przerwanie oczekiwania
 * stan `withdrawn`, co wycofuje wznowienie sesji.
 *
 * @param deps Zależności kontroli uprawnień.
 * @param request Żądanie uprawnienia dotyczące narzędzia.
 * @param decision Rozstrzygnięcie sektora uprawnień.
 * @param toolUseId Identyfikator użycia narzędzia.
 * @returns Obietnica wyniku uprawnienia zwróconego przez klienta.
 * @throws Przekazuje błąd oczekiwania na odpowiedź po odnotowaniu stanu `withdrawn`.
 */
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

/**
 * Kieruje pytanie o zgodę do klienta i przekształca odpowiedź na rozstrzygnięcie uprawnienia.
 *
 * Odpowiedź Operatora jest odnotowywana. Brak zgody skutkuje zapisem odmowy i rozstrzygnięciem
 * `deny`, a zgoda zastosowaniem aktualizacji uprawnień i rozstrzygnięciem `allow`; niepowodzenie
 * zastosowania aktualizacji jest zapisywane w dzienniku błędów.
 *
 * @param deps Zależności kontroli uprawnień.
 * @param request Żądanie uprawnienia dotyczące narzędzia.
 * @param decision Rozstrzygnięcie sektora uprawnień.
 * @param toolUseId Identyfikator użycia narzędzia.
 * @returns Obietnica rozstrzygnięcia uprawnienia narzędzia.
 */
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

/**
 * Tworzy funkcję kontroli uprawnień rozstrzygającą żądania użycia narzędzi.
 *
 * Żądanie zatwierdzone przez hosta jest dopuszczane bez pytania. W pozostałych przypadkach
 * rozstrzygnięcie wydaje sektor uprawnień: zgoda dopuszcza narzędzie, rozstrzygnięcie `ask` spoza
 * progu trybu planu kieruje pytanie do klienta, a odmowa jest zapisywana wraz z uzasadnieniem.
 * Niepowodzenie oceny skutkuje odmową z uzasadnieniem opartym na komunikacie błędu.
 *
 * @param deps Zależności kontroli uprawnień.
 * @returns Funkcja rozstrzygająca żądanie uprawnienia narzędzia.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
