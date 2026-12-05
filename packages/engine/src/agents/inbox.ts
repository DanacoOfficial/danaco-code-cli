// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/inbox.ts
// Responsibility:   moduł udostępnia skrzynkę wiadomości oraz poller między agentami: wspólny bufor dostarczania wiadomości w obie strony, cykliczne pobieranie wiadomości oraz protokół zamknięcia zespołu i zatwierdzania planu przez lidera.
// Dependencies:     zarezerwowane nazwy agentów oraz typy skrzynki i wiadomości z modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { RESERVED_AGENT_NAMES } from "./shared-types.ts";
import type { InboxMessage, MailboxPort, MessageDirection } from "./shared-types.ts";

/** To rodzaj komunikatu protokołu skrzynki: wiadomość, żądania i odpowiedzi zamknięcia oraz zatwierdzania planu. */
type ProtocolKind =
  | "message"
  | "shutdown-request"
  | "shutdown-accept"
  | "shutdown-reject"
  | "plan-approval-request"
  | "plan-approved"
  | "plan-rejected";

/** To koperta skrzynki rozszerzająca wiadomość o rodzaj komunikatu protokołu oraz opcjonalny ładunek. */
interface InboxEnvelope extends InboxMessage {
  kind: ProtocolKind;
  payload?: string;
}

/** Nazwy nadawców, które nie są agentami zespołu. */
const NON_SENDER: readonly string[] = ["user", "system"];
/** To nazwa prowadzącego zespół agentów. */
const TEAM_LEAD = "team-lead";

/** To sygnatura funkcji zwracającej bieżący czas w milisekundach. */
type Now = () => number;

/**
 * Buduje klucz potwierdzenia obejmujący adresata, tak aby ten sam identyfikator wiadomości u innego
 * adresata pozostał nieodebrany.
 *
 * @param to Adresat wiadomości.
 * @param id Identyfikator wiadomości.
 * @returns Klucz potwierdzenia łączący adresata oraz identyfikator wiadomości.
 */
function ackKey(to: string, id: string): string {
  return to + "\u0000" + id;
}

/**
 * To skrzynka wiadomości utrzymywana w pamięci, udostępniająca dopisywanie i nadawanie wiadomości,
 * odczyt wiadomości nieodebranych, potwierdzanie odbioru oraz zliczanie oczekujących.
 */
class MemoryMailbox implements MailboxPort {
  readonly #byTarget = new Map<string, InboxEnvelope[]>();
  readonly #acked = new Set<string>();
  readonly #now: Now;
  #sequence = 0;

  constructor(options: { now?: Now } = {}) {
    this.#now = options.now ?? Date.now;
  }

  /**
   * Dopisuje wiadomość do kolejki adresata, uzupełniając brakujący rodzaj komunikatu wartością domyślną.
   *
   * @param message Wiadomość do dopisania.
   * @remarks Metoda modyfikuje wewnętrzną kolejkę wiadomości.
   */
  append(message: InboxMessage): void {
    const incoming = message as InboxEnvelope;
    const envelope: InboxEnvelope = { ...incoming, kind: incoming.kind ?? "message" };
    const list = this.#byTarget.get(message.to) ?? [];
    list.push(envelope);
    this.#byTarget.set(message.to, list);
  }

  /**
   * Tworzy i dopisuje nową kopertę wiadomości z kolejnym identyfikatorem oraz znacznikiem czasu.
   *
   * @param input Dane wiadomości: nadawca, adresat, treść, kierunek oraz opcjonalny rodzaj i ładunek.
   * @returns Utworzona koperta wiadomości.
   * @remarks Metoda modyfikuje wewnętrzny licznik oraz kolejkę wiadomości.
   */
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

  /**
   * Zwraca wiadomości nieodebrane adresata.
   *
   * @param to Adresat wiadomości.
   * @returns Lista wiadomości nieodebranych adresata.
   */
  poll(to: string): InboxMessage[] {
    return this.envelopes(to);
  }

  /**
   * Zwraca koperty wiadomości nieodebranych adresata.
   *
   * @param to Adresat wiadomości.
   * @returns Lista kopert wiadomości nieodebranych adresata.
   */
  envelopes(to: string): InboxEnvelope[] {
    return (this.#byTarget.get(to) ?? []).filter((item) => !this.#acked.has(ackKey(to, item.id)));
  }

  /**
   * Oznacza wiadomość adresata jako odebraną.
   *
   * @param to Adresat wiadomości.
   * @param id Identyfikator odbieranej wiadomości.
   * @remarks Metoda modyfikuje wewnętrzny zbiór potwierdzeń.
   */
  ack(to: string, id: string): void {
    this.#acked.add(ackKey(to, id));
  }

  /**
   * Zwraca liczbę wiadomości nieodebranych adresata.
   *
   * @param to Adresat wiadomości.
   * @returns Liczba wiadomości nieodebranych adresata.
   */
  pending(to: string): number {
    return this.envelopes(to).length;
  }
}

/** Obsługa wiadomości skrzynki; zwrócenie wartości fałszywej wstrzymuje potwierdzenie wiadomości. */
type InboxHandler = (message: InboxEnvelope) => boolean | void;

/**
 * Wykonuje pojedynczy przebieg pobierania wiadomości adresata. Każda wiadomość jest potwierdzana,
 * o ile obsługa nie zwróci wartości fałszywej.
 *
 * @param mailbox Skrzynka wiadomości.
 * @param to Adresat pobieranych wiadomości.
 * @param handler Obsługa wywoływana dla każdej wiadomości.
 * @returns Liczba wiadomości potwierdzonych w tym przebiegu.
 * @remarks Metoda potwierdza odbiór wiadomości w skrzynce.
 */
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

/** To uchwyt pollera udostępniający uruchomienie, zatrzymanie oraz sprawdzenie stanu pracy. */
interface PollerHandle {
  start(): void;
  stop(): void;
  running(): boolean;
}

/** To port czasomierzy pollera udostępniający planowanie i anulowanie cyklicznego wywołania. */
interface PollerTimers {
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(token: unknown): void;
}

/**
 * Tworzy poller skrzynki, który w stałym odstępie czasu wykonuje przebieg pobierania wiadomości.
 *
 * @param mailbox Skrzynka wiadomości.
 * @param to Adresat pobieranych wiadomości.
 * @param handler Obsługa wywoływana dla każdej wiadomości.
 * @param intervalMs Odstęp pobierania w milisekundach.
 * @param timers Port czasomierzy planujący cykliczne wywołanie.
 * @returns Uchwyt pollera.
 */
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

/**
 * Sprawdza, czy nadawca może wysyłać komunikaty protokołu, i zgłasza błąd dla nadawców zastrzeżonych.
 *
 * @param from Adres nadawcy.
 * @throws Error, gdy nadawca należy do adresów, które nie mogą wysyłać komunikatów protokołu.
 */
function assertSender(from: string): void {
  if (NON_SENDER.includes(from)) throw new Error("the address " + from + " cannot send protocol messages");
}

/**
 * Zgłasza liderowi żądanie zamknięcia zespołu.
 *
 * @param mailbox Skrzynka wiadomości.
 * @param from Adres nadawcy żądania.
 * @param reason Powód żądania zamknięcia.
 * @returns Utworzona koperta żądania zamknięcia.
 * @throws Error, gdy nadawca nie może wysyłać komunikatów protokołu.
 * @remarks Metoda dopisuje wiadomość do skrzynki.
 */
function requestShutdown(mailbox: MemoryMailbox, from: string, reason: string): InboxEnvelope {
  assertSender(from);
  return mailbox.post({ from, to: TEAM_LEAD, text: reason, direction: "agent-to-lead", kind: "shutdown-request" });
}

/**
 * Przekazuje rozstrzygnięcie lidera w sprawie zamknięcia zespołu. Akceptacja albo odrzucenie wraca
 * do nadawcy żądania.
 *
 * @param mailbox Skrzynka wiadomości.
 * @param request Koperta żądania zamknięcia, na które udzielana jest odpowiedź.
 * @param accept Wartość prawdziwa oznacza akceptację zamknięcia.
 * @param note Nota dołączana do odpowiedzi.
 * @returns Utworzona koperta odpowiedzi.
 * @throws Error, gdy koperta żądania nie jest żądaniem zamknięcia.
 * @remarks Metoda dopisuje wiadomość do skrzynki.
 */
function respondShutdown(mailbox: MemoryMailbox, request: InboxEnvelope, accept: boolean, note: string): InboxEnvelope {
  if (request.kind !== "shutdown-request") throw new Error("only a shutdown-request can be answered");
  const kind: ProtocolKind = accept ? "shutdown-accept" : "shutdown-reject";
  return mailbox.post({ from: TEAM_LEAD, to: request.from, text: note, direction: "agent-to-agent", kind });
}

/**
 * Zgłasza liderowi żądanie zatwierdzenia planu.
 *
 * @param mailbox Skrzynka wiadomości.
 * @param from Adres nadawcy żądania.
 * @param plan Treść planu przedkładanego do zatwierdzenia.
 * @returns Utworzona koperta żądania zatwierdzenia planu.
 * @throws Error, gdy nadawca nie może wysyłać komunikatów protokołu.
 * @remarks Metoda dopisuje wiadomość do skrzynki.
 */
function requestPlanApproval(mailbox: MemoryMailbox, from: string, plan: string): InboxEnvelope {
  assertSender(from);
  return mailbox.post({ from, to: TEAM_LEAD, text: plan, direction: "agent-to-lead", kind: "plan-approval-request" });
}

/**
 * Przekazuje rozstrzygnięcie lidera w sprawie planu. Zatwierdzenie albo odrzucenie wraca do
 * zgłaszającego.
 *
 * @param mailbox Skrzynka wiadomości.
 * @param request Koperta żądania zatwierdzenia planu, na które udzielana jest odpowiedź.
 * @param approve Wartość prawdziwa oznacza zatwierdzenie planu.
 * @param note Nota dołączana do odpowiedzi.
 * @returns Utworzona koperta odpowiedzi.
 * @throws Error, gdy koperta żądania nie jest żądaniem zatwierdzenia planu.
 * @remarks Metoda dopisuje wiadomość do skrzynki.
 */
function respondPlanApproval(mailbox: MemoryMailbox, request: InboxEnvelope, approve: boolean, note: string): InboxEnvelope {
  if (request.kind !== "plan-approval-request") throw new Error("only a plan-approval-request can be answered");
  const kind: ProtocolKind = approve ? "plan-approved" : "plan-rejected";
  return mailbox.post({ from: TEAM_LEAD, to: request.from, text: note, direction: "agent-to-agent", kind });
}

/**
 * Ustala, czy nazwa jest zarezerwowaną nazwą agenta.
 *
 * @param name Nazwa podlegająca sprawdzeniu.
 * @returns Wartość prawdziwa, gdy nazwa jest zarezerwowana; w przeciwnym razie wartość fałszywa.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
