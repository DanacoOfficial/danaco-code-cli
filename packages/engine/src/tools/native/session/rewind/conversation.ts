// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/rewind/conversation.ts
// Responsibility:   moduł definiuje wąski interfejs sterowania rozmową podłączany przez Code CLI oraz prowadzi księgę prób cofnięcia tur rozmowy.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułu node:fs.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readFileSync } from "node:fs";
import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";

/** To nazwa usługi sterowania rozmową wyszukiwanej w kontekście narzędzia. */
const CONVERSATION_SERVICE = "conversation";
const AREA = "session";
const LEDGER_FILE = AREA + "/rewind/ledger.json";

/** To tura rozmowy: numer kolejny wiadomości Operatora w bieżącej rozmowie, od 1. */
interface ConversationTurn {
  number: number;
  message: string;
  startedAt: number;
  endedAt: number | null;
}

/** Wąski interfejs sterowania rozmową podłączany przez Code CLI. */
interface ConversationControl {
  turns(): readonly ConversationTurn[];
  /** Zatrzymuje turę w toku i jej zadania w tle. */
  stop(reason: string): Promise<void>;
  /** Usuwa z rozmowy turę `turn` i późniejsze; `branch` wskazuje odciętą część, gdy Code CLI ją zachował. */
  truncate(turn: number): Promise<{ branch: string | null; removed: number }>;
  /** Przekazuje wiadomość Operatora rozpoczynającą nową turę. */
  inject(message: string): Promise<void>;
  /** Zastępuje koniec rozmowy zachowaną częścią; `branch` wskazuje część zastąpioną. */
  restore?(branch: string): Promise<{ restored: boolean; branch: string | null }>;
}

/** To powód próby: ponowienie, zmiana albo przyjęcie. */
type AttemptReason = "retry" | "change" | "adopt";

/** To próba cofnięcia tury rozmowy: identyfikator, tura, numer próby, powód i pozostałe dane. */
interface Attempt {
  id: string;
  turn: number;
  number: number;
  through: number;
  point: string;
  at: number;
  reason: AttemptReason;
  message: string;
  hint: string;
  branch: string | null;
  /** Punkty automatyczne tur próby wycofane przy jej zachowaniu; przyjęcie próby przywraca punkty tur pośrednich. */
  retired?: RetiredPoint[];
}

/** Punkt kontrolny wycofany z użycia wraz z turą, której dotyczył. */
interface RetiredPoint {
  turn: number;
  point: string;
}

/** To księga prób cofnięcia: lista prób oraz odwzorowanie prób przyjętych. */
interface Ledger {
  attempts: Attempt[];
  adopted: Record<string, string>;
}

/**
 * Zwraca usługę sterowania rozmową podłączoną do kontekstu wywołania.
 *
 * @param context Kontekst wywołania narzędzia.
 * @returns Usługa sterowania rozmową albo `null`, gdy usługi nie podłączono.
 */
function conversationOf(context: ToolContext): ConversationControl | null {
  try {
    return context.service<ConversationControl>(CONVERSATION_SERVICE);
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return null;
    throw failure;
  }
}

/**
 * Odczytuje księgę prób cofnięcia z obszaru sesji.
 *
 * @param context Kontekst z dostępem do katalogu sesji.
 * @returns Księga prób; pusta, gdy pliku nie ma.
 */
function readLedger(context: Pick<ToolContext, "session">): Ledger {
  const path = context.session.path(AREA, "rewind", "ledger.json");
  if (!existsSync(path)) return { attempts: [], adopted: {} };
  const value = JSON.parse(readFileSync(path, "utf8")) as Partial<Ledger>;
  return { attempts: value.attempts ?? [], adopted: value.adopted ?? {} };
}

/**
 * Dopisuje próbę cofnięcia do księgi i zapisuje księgę.
 *
 * @param context Kontekst z dostępem do katalogu sesji.
 * @param draft Dane próby bez identyfikatora i numeru.
 * @param adopted Identyfikator próby przyjętej jako bieżąca; opcjonalny.
 * @returns Zapisana próba z nadanym identyfikatorem i numerem.
 */
function addAttempt(context: Pick<ToolContext, "session">, draft: Omit<Attempt, "id" | "number">, adopted?: string): Attempt {
  const ledger = readLedger(context);
  const number = ledger.attempts.reduce((highest, item) => (item.turn === draft.turn ? Math.max(highest, item.number) : highest), 0) + 1;
  const attempt: Attempt = { id: String(draft.turn) + "." + String(number), number, ...draft };
  ledger.attempts.push(attempt);
  if (adopted === undefined) delete ledger.adopted[String(draft.turn)];
  else ledger.adopted[String(draft.turn)] = adopted;
  context.session.write(LEDGER_FILE, JSON.stringify(ledger));
  return attempt;
}

/**
 * Wyszukuje próbę w księdze.
 *
 * @param ledger Księga prób.
 * @param id Identyfikator próby.
 * @returns Znaleziona próba.
 * @throws ToolError z kodem `not_found`, gdy próby nie ma w księdze.
 */
function findAttempt(ledger: Ledger, id: string): Attempt {
  const attempt = ledger.attempts.find((item) => item.id === id);
  if (attempt === undefined) throw new ToolError("not_found", "Brak próby " + id + ".", "Wykaz tur i prób zwraca polecenie list.");
  return attempt;
}

export { CONVERSATION_SERVICE, conversationOf, readLedger, addAttempt, findAttempt };
export type { ConversationTurn, ConversationControl, AttemptReason, Attempt, RetiredPoint, Ledger };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
