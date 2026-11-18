// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł adresowania i wiadomości agentów. Odpowiada za dwa rodzaje uchwytów agenta, dostępność
// transkryptu, rozwiązywanie adresu celu, dostarczanie wiadomości oraz
// wzbogacanie wyniku narzędzia.

import type { AgentId } from "./types.ts";

// --- Uchwyty agenta ---
/** Uchwyt lokalnego agenta procesu: identyfikator, typ, rodzic oraz czy jest to worker forka. */
interface LocalAgentHandle {
  kind: "local_agent";
  agentId: AgentId;
  agentType: string;
  parentId?: AgentId;
  forkWorker: boolean;
}

/** Uchwyt kolegi-agenta w tym procesie: tożsamość, nazwa i opcjonalny wznawialny identyfikator. */
interface TeammateHandle {
  kind: "in_process_teammate";
  agentId: AgentId;
  agentName: string;
  resumableAgentId?: AgentId;
  agentType: string;
  parentId?: AgentId;
}

/** Uchwyt agenta: lokalny agent procesu albo kolega-agent w tym samym procesie. */
type AgentHandle = LocalAgentHandle | TeammateHandle;

// --- Dostępność transkryptu i dostęp do rozmowy ---
/**
 * Zwraca, czy transkrypt agenta jest czytelny; worker forka i teammate bez wznowienia go nie dają.
 */
function transcriptAvailable(handle: AgentHandle): boolean {
  if (handle.kind === "local_agent") return !handle.forkWorker;
  return handle.resumableAgentId !== undefined;
}

/** Wynik próby odczytu rozmowy agenta: dostępna albo odmowa z powodem. */
type ConversationAccess = { available: true } | { available: false; reason: string };

/**
 * Rozstrzyga dostęp do rozmowy agenta. Odmawia, gdy agent nie należy do sesji, działa w innym
 * procesie albo zakończył się bez zapisanego transkryptu, który ta sesja odczytuje.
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

// --- Rozwiązywanie adresu celu ---
/** Adres celu: nazwa, agent po identyfikatorze albo sesja po identyfikatorze. */
type Address =
  | { kind: "name"; name: string }
  | { kind: "agent"; agentId: AgentId }
  | { kind: "session"; sessionId: string };

/** Wynik rozwiązania adresu: cel do dostarczenia albo powód niepowodzenia. */
type Resolution = { to: string } | { reason: string };

/**
 * Rozwiązuje adres sesji. Zwraca gniazdo żywej sesji lokalnej, przepuszcza identyfikator zdalny lub
 * chmurowy z przedrostkiem session_ albo cse_, a nieznany odrzuca z powodem.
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

/** Rozwiązuje adres: nazwę i agenta zwraca wprost, sesję przez resolveSessionAddress. */
function resolveAddress(
  address: Address,
  liveLocal: (id: string) => string | undefined,
): Resolution {
  if (address.kind === "name") return { to: address.name };
  if (address.kind === "agent") return { to: address.agentId };
  return resolveSessionAddress(address.sessionId, liveLocal);
}

/** Rozwiązuje kolegę-agenta po referencji; adres z @ bez żywego kolegi odrzuca z powodem. */
function resolveTeammate(reference: string, teammates: TeammateHandle[]): Resolution {
  const match = teammates.find((t) => t.agentId === reference || t.resumableAgentId === reference);
  if (match) return { to: match.agentName };
  if (reference.includes("@")) {
    return { reason: "no live teammate of this session has the address " + reference };
  }
  return { reason: "no live teammate matches " + reference };
}

// --- Dostarczanie wiadomości ---
/** Wynik dostarczenia wiadomości: dostarczono albo nie z powodem. */
type Delivery = { delivered: true } | { delivered: false; reason: string };

/** Surowy wynik narzędzia SendMessage przekazany do oceny dostarczenia. */
interface DeliveryInput {
  deny?: string;
  isError?: boolean;
  success?: boolean;
  message?: string;
  text?: string;
}

/**
 * Ocenia dostarczenie wiadomości. Odmowa daje powód odmowy, brak błędu i sukces daje dostarczenie,
 * a w pozostałych razach powód to komunikat, tekst albo domyślne niedostarczenie.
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

/** Zwraca, czy w sesji włączono wymianę wiadomości, czyli czy wystawiono narzędzie SendMessage. */
function messagingEnabled(toolNames: string[]): boolean {
  return toolNames.includes("SendMessage");
}

// --- Wzbogacanie wyniku narzędzia ---
/** Zapisany wynik narzędzia pobierany przy wzbogacaniu użycia narzędzia. */
interface StoredResult {
  result?: unknown;
  text?: string;
  isError?: boolean;
  meta?: unknown;
  durationMs?: number;
}

/** Użycie narzędzia wiązane z zapisanym wynikiem. */
interface ToolUse {
  toolUseId: string;
  tool: string;
}

/**
 * Wzbogaca użycie narzędzia o zapisany wynik: tekst, flagę błędu i metadane; dla narzędzia Task
 * dokłada identyfikator agenta i czas trwania, gdy są znane.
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
