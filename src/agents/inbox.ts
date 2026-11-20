// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Skrzynka wiadomości i poller między agentami: wspólny bufor dostarczania w obie strony oraz
// protokół zamknięcia zespołu i zatwierdzania planu przez lidera (odpowiednik FetchInboxMessage).

import { RESERVED_AGENT_NAMES } from "./shared-types.ts";
import type { InboxMessage, MailboxPort, MessageDirection } from "./shared-types.ts";

type ProtocolKind =
  | "message"
  | "shutdown-request"
  | "shutdown-accept"
  | "shutdown-reject"
  | "plan-approval-request"
  | "plan-approved"
  | "plan-rejected";

interface InboxEnvelope extends InboxMessage {
  kind: ProtocolKind;
  payload?: string;
}

const NON_SENDER: readonly string[] = ["user", "system"];
const TEAM_LEAD = "team-lead";

type Now = () => number;

/** Klucz potwierdzenia obejmuje adresata, aby ten sam identyfikator u innego adresata pozostał nieodebrany. */
function ackKey(to: string, id: string): string {
  return to + "\u0000" + id;
}

/** Skrzynka w pamięci: dopisywanie, odczyt nieodebranych, potwierdzenie i liczniki. */
class MemoryMailbox implements MailboxPort {
  readonly #byTarget = new Map<string, InboxEnvelope[]>();
  readonly #acked = new Set<string>();
  readonly #now: Now;
  #sequence = 0;

  constructor(options: { now?: Now } = {}) {
    this.#now = options.now ?? Date.now;
  }

  append(message: InboxMessage): void {
    const incoming = message as InboxEnvelope;
    const envelope: InboxEnvelope = { ...incoming, kind: incoming.kind ?? "message" };
    const list = this.#byTarget.get(message.to) ?? [];
    list.push(envelope);
    this.#byTarget.set(message.to, list);
  }

  post(input: { from: string; to: string; text: string; direction: MessageDirection; kind?: ProtocolKind; payload?: string }): InboxEnvelope {
    this.#sequence += 1;
    const envelope: InboxEnvelope = {
      id: "m" + String(this.#sequence),
      from: input.from,
      to: input.to,
      text: input.text,
      ts: this.#now(),
      direction: input.direction,
      kind: input.kind ?? "message",
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
    };
    this.append(envelope);
    return envelope;
  }

  poll(to: string): InboxMessage[] {
    return this.envelopes(to);
  }

  envelopes(to: string): InboxEnvelope[] {
    return (this.#byTarget.get(to) ?? []).filter((item) => !this.#acked.has(ackKey(to, item.id)));
  }

  ack(to: string, id: string): void {
    this.#acked.add(ackKey(to, id));
  }

  pending(to: string): number {
    return this.envelopes(to).length;
  }
}

type InboxHandler = (message: InboxEnvelope) => boolean | void;

/** Przebieg pollera: obsługa potwierdza wiadomość, chyba że zwróci `false`. Zwraca liczbę ack. */
function pollOnce(mailbox: MemoryMailbox, to: string, handler: InboxHandler): number {
  let acknowledged = 0;
  for (const envelope of mailbox.envelopes(to)) {
    if (handler(envelope) !== false) {
      mailbox.ack(to, envelope.id);
      acknowledged += 1;
    }
  }
  return acknowledged;
}

interface PollerHandle {
  start(): void;
  stop(): void;
  running(): boolean;
}

interface PollerTimers {
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(token: unknown): void;
}

/** Poller skrzynki: co `intervalMs` wywołuje `pollOnce`; timery wstrzykiwane dla testów. */
function createPoller(mailbox: MemoryMailbox, to: string, handler: InboxHandler, intervalMs: number, timers: PollerTimers): PollerHandle {
  let token: unknown = null;
  return {
    start(): void {
      if (token !== null) return;
      token = timers.setInterval(() => { pollOnce(mailbox, to, handler); }, intervalMs);
    },
    stop(): void {
      if (token === null) return;
      timers.clearInterval(token);
      token = null;
    },
    running(): boolean {
      return token !== null;
    },
  };
}

function assertSender(from: string): void {
  if (NON_SENDER.includes(from)) throw new Error("the address " + from + " cannot send protocol messages");
}

function requestShutdown(mailbox: MemoryMailbox, from: string, reason: string): InboxEnvelope {
  assertSender(from);
  return mailbox.post({ from, to: TEAM_LEAD, text: reason, direction: "agent-to-lead", kind: "shutdown-request" });
}

/** Decyzja lidera o zamknięciu: akceptacja albo odrzucenie wraca do nadawcy żądania. */
function respondShutdown(mailbox: MemoryMailbox, request: InboxEnvelope, accept: boolean, note: string): InboxEnvelope {
  if (request.kind !== "shutdown-request") throw new Error("only a shutdown-request can be answered");
  const kind: ProtocolKind = accept ? "shutdown-accept" : "shutdown-reject";
  return mailbox.post({ from: TEAM_LEAD, to: request.from, text: note, direction: "agent-to-agent", kind });
}

function requestPlanApproval(mailbox: MemoryMailbox, from: string, plan: string): InboxEnvelope {
  assertSender(from);
  return mailbox.post({ from, to: TEAM_LEAD, text: plan, direction: "agent-to-lead", kind: "plan-approval-request" });
}

/** Decyzja lidera o planie: zatwierdzenie albo odrzucenie wraca do zgłaszającego. */
function respondPlanApproval(mailbox: MemoryMailbox, request: InboxEnvelope, approve: boolean, note: string): InboxEnvelope {
  if (request.kind !== "plan-approval-request") throw new Error("only a plan-approval-request can be answered");
  const kind: ProtocolKind = approve ? "plan-approved" : "plan-rejected";
  return mailbox.post({ from: TEAM_LEAD, to: request.from, text: note, direction: "agent-to-agent", kind });
}

function isReservedName(name: string): boolean {
  return (RESERVED_AGENT_NAMES as readonly string[]).includes(name);
}

export {
  MemoryMailbox,
  TEAM_LEAD,
  NON_SENDER,
  pollOnce,
  createPoller,
  requestShutdown,
  respondShutdown,
  requestPlanApproval,
  respondPlanApproval,
  assertSender,
  isReservedName,
};
export type { ProtocolKind, InboxEnvelope, InboxHandler, PollerHandle, PollerTimers, Now };
