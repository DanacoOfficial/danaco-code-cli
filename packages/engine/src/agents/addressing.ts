// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/addressing.ts
// Responsibility:   moduł obsługuje adresowanie wiadomości między agentami: zamienia adres podany jako nazwa, agent lub sesja na cel dostarczenia, ustala dostępność transkryptu i rozmowy oraz wyprowadza wynik wysłania wraz z powodem niepowodzenia.
// Dependencies:     typ AgentId z modułu agents/types.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { AgentId } from "./types.ts";

/** To uchwyt agenta lokalnego: identyfikator, typ, opcjonalny rodzic oraz znacznik kopii procesu roboczego. */
interface LocalAgentHandle {
  kind: "local_agent";
  agentId: AgentId;
  agentType: string;
  parentId?: AgentId;
  forkWorker: boolean;
}

/** To uchwyt współpracownika w procesie: identyfikator, nazwa, opcjonalny identyfikator wznowienia, typ oraz rodzic. */
interface TeammateHandle {
  kind: "in_process_teammate";
  agentId: AgentId;
  agentName: string;
  resumableAgentId?: AgentId;
  agentType: string;
  parentId?: AgentId;
}

/** To uchwyt agenta będący uchwytem agenta lokalnego albo uchwytem współpracownika w procesie. */
type AgentHandle = LocalAgentHandle | TeammateHandle;

/**
 * Ustala, czy dla uchwytu agenta dostępny jest zapisany transkrypt. Transkrypt posiadają agenci
 * prowadzący własną rozmowę oraz współpracownicy z identyfikatorem wznowienia.
 *
 * @param handle Uchwyt agenta podlegający sprawdzeniu.
 * @returns Wartość prawdziwa, gdy transkrypt jest dostępny; w przeciwnym razie wartość fałszywa.
 */
function transcriptAvailable(handle: AgentHandle): boolean {
  if (handle.kind === "local_agent") return !handle.forkWorker;
  return handle.resumableAgentId !== undefined;
}

/** To wynik oceny dostępu do rozmowy: dostęp przyznany albo odmówiony z powodem. */
type ConversationAccess = { available: true } | { available: false; reason: string };

/**
 * Ustala dostęp do rozmowy agenta, uwzględniając przynależność do bieżącej sesji oraz dostępność transkryptu.
 *
 * @param handle Opcjonalny uchwyt agenta; brak uchwytu oznacza brak dostępu.
 * @param ownedBySession Wartość prawdziwa oznacza, że agent należy do bieżącej sesji.
 * @returns Wynik oceny dostępu do rozmowy wraz z powodem odmowy, gdy dostęp nie jest przyznany.
 */
function conversationAccess(
  handle: AgentHandle | undefined,
  ownedBySession: boolean,
): ConversationAccess {
  if (!handle || !ownedBySession) {
    return { available: false, reason: "not one of this session's agents" };
  }
  if (!transcriptAvailable(handle)) {
    return { available: false, reason: "runs in another process or has no saved transcript" };
  }
  return { available: true };
}

/** To adres odbiorcy wiadomości: nazwa, identyfikator agenta albo identyfikator sesji. */
type Address =
  | { kind: "name"; name: string }
  | { kind: "agent"; agentId: AgentId }
  | { kind: "session"; sessionId: string };

/** To wynik rozwiązania adresu: cel dostarczenia albo powod niepowodzenia. */
type Resolution = { to: string } | { reason: string };

/**
 * Rozwiązuje adres sesji na cel dostarczenia. Sesja lokalna jest adresowana przez jej gniazdo,
 * a identyfikatory sesji zdalnych i chmurowych o przedrostkach session_ oraz cse_ są przekazywane
 * bez zmian, ponieważ rozstrzyga je odbiorca.
 *
 * @param sessionId Identyfikator sesji odbiorcy.
 * @param liveLocal Funkcja zwracająca gniazdo żywej sesji lokalnej dla identyfikatora albo wartość niezdefiniowaną.
 * @returns Cel dostarczenia albo powód niepowodzenia, gdy sesji nie udało się rozwiązać.
 */
function resolveSessionAddress(
  sessionId: string,
  liveLocal: (id: string) => string | undefined,
): Resolution {
  const socket = liveLocal(sessionId);
  if (socket !== undefined) return { to: socket };
  if (sessionId.startsWith("session_") || sessionId.startsWith("cse_")) return { to: sessionId };
  return { reason: "no live session on this machine has id " + sessionId };
}

/**
 * Rozwiązuje adres odbiorcy na cel dostarczenia zależnie od rodzaju adresu.
 *
 * @param address Adres odbiorcy wiadomości.
 * @param liveLocal Funkcja zwracająca gniazdo żywej sesji lokalnej dla identyfikatora.
 * @returns Cel dostarczenia albo powód niepowodzenia.
 */
function resolveAddress(
  address: Address,
  liveLocal: (id: string) => string | undefined,
): Resolution {
  if (address.kind === "name") return { to: address.name };
  if (address.kind === "agent") return { to: address.agentId };
  return resolveSessionAddress(address.sessionId, liveLocal);
}

/**
 * Rozwiązuje odwołanie do współpracownika na jego nazwę na podstawie listy żywych współpracowników.
 *
 * @param reference Odwołanie do współpracownika, identyfikator albo identyfikator wznowienia.
 * @param teammates Lista uchwytów żywych współpracowników.
 * @returns Cel dostarczenia albo powód niepowodzenia, gdy współpracownik nie został odnaleziony.
 */
function resolveTeammate(reference: string, teammates: TeammateHandle[]): Resolution {
  const match = teammates.find((t) => t.agentId === reference || t.resumableAgentId === reference);
  if (match) return { to: match.agentName };
  if (reference.includes("@")) {
    return { reason: "no live teammate of this session has the address " + reference };
  }
  return { reason: "no live teammate matches " + reference };
}

/** Wynik dostarczenia wiadomości: dostarczono albo nie dostarczono z powodem. */
type Delivery = { delivered: true } | { delivered: false; reason: string };

/** To zestaw wejściowy oceny dostarczenia: ewentualna odmowa, znaczniki błędu i sukcesu oraz treści komunikatów. */
interface DeliveryInput {
  deny?: string;
  isError?: boolean;
  success?: boolean;
  message?: string;
  text?: string;
}

/**
 * Ustala wynik dostarczenia wiadomości. Wiadomość uznaje się za dostarczoną wyłącznie po jawnym
 * sukcesie wysłania, bez odmowy i bez błędu.
 *
 * @param input Zestaw wejściowy oceny dostarczenia.
 * @returns Wynik dostarczenia wraz z powodem niepowodzenia, gdy wiadomości nie dostarczono.
 */
function deliveryResult(input: DeliveryInput): Delivery {
  if (input.deny !== undefined) return { delivered: false, reason: input.deny };
  if (input.isError !== true && input.success === true) return { delivered: true };
  const reason =
    input.message !== undefined && input.message !== ""
      ? input.message
      : input.text !== undefined && input.text !== ""
        ? input.text
        : "the SendMessage tool did not deliver it";
  return { delivered: false, reason };
}

/**
 * Ustala, czy przekazywanie wiadomości jest dostępne na podstawie listy nazw narzędzi.
 *
 * @param toolNames Lista nazw dostępnych narzędzi.
 * @returns Wartość prawdziwa, gdy narzędzie przekazywania wiadomości jest dostępne.
 */
function messagingEnabled(toolNames: string[]): boolean {
  return toolNames.includes("SendMessage");
}

/** To zapisany wynik wywołania narzędzia: wynik, tekst, znacznik błędu, metadane oraz czas trwania. */
interface StoredResult {
  result?: unknown;
  text?: string;
  isError?: boolean;
  meta?: unknown;
  durationMs?: number;
}

/** To opis użycia narzędzia: identyfikator użycia oraz nazwa narzędzia. */
interface ToolUse {
  toolUseId: string;
  tool: string;
}

/**
 * Wzbogaca opis użycia narzędzia o zapisany wynik. Dla narzędzi uruchamiających agenta dołączany
 * jest identyfikator agenta oraz czas trwania.
 *
 * @param use Opis użycia narzędzia.
 * @param stored Opcjonalny zapisany wynik wywołania narzędzia.
 * @param agentIdOf Funkcja zwracająca identyfikator agenta dla identyfikatora użycia narzędzia.
 * @param taskTools Lista nazw narzędzi uruchamiających agenta.
 * @returns Rekord opisujący użycie narzędzia wzbogacony o dostępne pola wyniku.
 */
function enrichToolUse(
  use: ToolUse,
  stored: StoredResult | undefined,
  agentIdOf: (toolUseId: string) => string | undefined,
  taskTools: string[],
): Record<string, unknown> {
  const isTask = taskTools.includes(use.tool);
  const agentId = isTask ? agentIdOf(use.toolUseId) : undefined;
  return {
    toolUseId: use.toolUseId,
    tool: use.tool,
    ...(stored?.result !== undefined ? { result: stored.result } : {}),
    ...(stored?.text !== undefined ? { text: stored.text } : {}),
    ...(stored?.isError === true ? { isError: true } : {}),
    ...(stored?.meta !== undefined ? { meta: stored.meta } : {}),
    ...(agentId !== undefined ? { agentId } : {}),
    ...(isTask && stored?.durationMs !== undefined ? { durationMs: stored.durationMs } : {}),
  };
}

export {
  transcriptAvailable,
  conversationAccess,
  resolveSessionAddress,
  resolveAddress,
  resolveTeammate,
  deliveryResult,
  messagingEnabled,
  enrichToolUse,
};
export type {
  LocalAgentHandle,
  TeammateHandle,
  AgentHandle,
  ConversationAccess,
  Address,
  Resolution,
  Delivery,
  DeliveryInput,
  StoredResult,
  ToolUse,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
