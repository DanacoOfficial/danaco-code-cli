// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { existsSync, readFileSync } from "node:fs";
import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";

const CONVERSATION_SERVICE = "conversation";
const AREA = "session";
const LEDGER_FILE = AREA + "/rewind/ledger.json";

/** Tura rozmowy: numer kolejny wiadomości Operatora w bieżącej rozmowie, od 1. */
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

type AttemptReason = "retry" | "change" | "adopt";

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

interface RetiredPoint {
  turn: number;
  point: string;
}

interface Ledger {
  attempts: Attempt[];
  adopted: Record<string, string>;
}

function conversationOf(context: ToolContext): ConversationControl | null {
  try {
    return context.service<ConversationControl>(CONVERSATION_SERVICE);
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return null;
    throw failure;
  }
}

function readLedger(context: Pick<ToolContext, "session">): Ledger {
  const path = context.session.path(AREA, "rewind", "ledger.json");
  if (!existsSync(path)) return { attempts: [], adopted: {} };
  const value = JSON.parse(readFileSync(path, "utf8")) as Partial<Ledger>;
  return { attempts: value.attempts ?? [], adopted: value.adopted ?? {} };
}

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

function findAttempt(ledger: Ledger, id: string): Attempt {
  const attempt = ledger.attempts.find((item) => item.id === id);
  if (attempt === undefined) throw new ToolError("not_found", "Brak próby " + id + ".", "Wykaz tur i prób zwraca polecenie list.");
  return attempt;
}

export { CONVERSATION_SERVICE, conversationOf, readLedger, addAttempt, findAttempt };
export type { ConversationTurn, ConversationControl, AttemptReason, Attempt, RetiredPoint, Ledger };
