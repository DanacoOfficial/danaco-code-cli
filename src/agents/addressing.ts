// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adresowanie wiadomości między agentami. Adres podany przez użytkownika lub model (nazwa,
// identyfikator agenta albo sesji) zamieniamy na konkretny cel dostarczenia, a wynik wysłania
// wiadomości sprowadzamy do jednolitej odpowiedzi z powodem niepowodzenia.

import type { AgentId } from "./types.ts";

/** Agent uruchomiony w bieżącym procesie; agent wydzielony z rozmowy rodzica nie ma transkryptu. */
interface LocalAgentHandle {
  kind: "local_agent";
  agentId: AgentId;
  agentType: string;
  parentId?: AgentId;
  forkWorker: boolean;
}

/** Agent współpracujący, działający w tym samym procesie i adresowany nazwą. */
interface TeammateHandle {
  kind: "in_process_teammate";
  agentId: AgentId;
  agentName: string;
  resumableAgentId?: AgentId;
  agentType: string;
  parentId?: AgentId;
}

type AgentHandle = LocalAgentHandle | TeammateHandle;

/**
 * Transkrypt mają agenci z własną rozmową oraz agenci współpracujący z identyfikatorem wznowienia.
 */
function transcriptAvailable(handle: AgentHandle): boolean {
  if (handle.kind === "local_agent") return !handle.forkWorker;
  return handle.resumableAgentId !== undefined;
}

type ConversationAccess = { available: true } | { available: false; reason: string };

/** Odmawia dostępu do rozmowy agenta spoza sesji lub bez odczytywalnego transkryptu. */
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

type Address =
  | { kind: "name"; name: string }
  | { kind: "agent"; agentId: AgentId }
  | { kind: "session"; sessionId: string };

type Resolution = { to: string } | { reason: string };

/**
 * Sesję lokalną adresujemy przez jej gniazdo. Identyfikatory sesji zdalnych i chmurowych
 * (przedrostki session_ i cse_) przekazujemy bez zmian, bo rozstrzyga je odbiorca.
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

function resolveAddress(
  address: Address,
  liveLocal: (id: string) => string | undefined,
): Resolution {
  if (address.kind === "name") return { to: address.name };
  if (address.kind === "agent") return { to: address.agentId };
  return resolveSessionAddress(address.sessionId, liveLocal);
}

/** Agenta współpracującego wskazuje jego identyfikator, identyfikator wznowienia lub adres. */
function resolveTeammate(reference: string, teammates: TeammateHandle[]): Resolution {
  const match = teammates.find((t) => t.agentId === reference || t.resumableAgentId === reference);
  if (match) return { to: match.agentName };
  if (reference.includes("@")) {
    return { reason: "no live teammate of this session has the address " + reference };
  }
  return { reason: "no live teammate matches " + reference };
}

type Delivery = { delivered: true } | { delivered: false; reason: string };

interface DeliveryInput {
  deny?: string;
  isError?: boolean;
  success?: boolean;
  message?: string;
  text?: string;
}

/** Wiadomość jest dostarczona tylko po jawnym sukcesie SendMessage, bez odmowy i błędu. */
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

function messagingEnabled(toolNames: string[]): boolean {
  return toolNames.includes("SendMessage");
}

interface StoredResult {
  result?: unknown;
  text?: string;
  isError?: boolean;
  meta?: unknown;
  durationMs?: number;
}

interface ToolUse {
  toolUseId: string;
  tool: string;
}

/** Dla narzędzi uruchamiających agenta (taskTools) dodajemy identyfikator agenta i czas trwania. */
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
