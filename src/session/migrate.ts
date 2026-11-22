// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-migrate (sektor session Danaco Code).
// Odpowiedzialność: moduł przekształca starszy zapis rozmowy w pliku historii, w obsługiwanych
//   wersjach formatu, na wpisy transkryptu sesji w formacie JSONL. Przekształcenie odtwarza wpis
//   rozpoczęcia sesji, wiadomości rozmowy, zdarzenia czasu trwania tur oraz granicę kompakcji wraz
//   z metadanymi tytułu i modelu, nadając wpisom znaczniki czasu zgodne z czasem zapisu źródła.
// Zależności: funkcja odczytu pliku ze standardowej biblioteki środowiska uruchomieniowego, typ
//   błędu dziedziny z sektora współdzielonego, typy wiadomości i rekordu tury oraz narzędzia budowy
//   łańcucha transkryptu i typy wpisów z modułów sektora session.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { DanacoError } from "../shared/index.ts";
import type { MessageParam } from "../sdk/types.ts";
import type { TurnRecord } from "../engine/turns.ts";
import { TranscriptChain, contentText } from "./entries.ts";
import type { ConversationFields } from "./entries.ts";
import type { TranscriptEntry } from "./types.ts";

/** Nazwa starszego pliku historii rozmowy podlegającego migracji. */
const LEGACY_FILE = "history.json";
// Druga wersja formatu dokłada do pierwszej tytuł sesji oraz metadane łańcucha, natomiast łańcuch
// transkryptu jest w obu przypadkach odtwarzany od nowa.
const LEGACY_VERSIONS: readonly number[] = [1, 2];

/** Zawartość starszego pliku historii rozmowy: numer wersji formatu, metadane sesji oraz wiadomości i tury. */
interface LegacyHistory {
  version: number;
  sessionId?: string;
  model?: string;
  cwd?: string;
  savedAt?: string;
  title?: string;
  messages: MessageParam[];
  turns?: TurnRecord[];
}

/**
 * Odczytuje i weryfikuje starszy plik historii rozmowy.
 *
 * @param path Ścieżka pliku historii w starszym formacie.
 * @returns Zweryfikowana zawartość pliku historii.
 * @throws Błąd dziedziny wznowienia, gdy pliku nie da się odczytać albo jego zawartość ma format
 *   nieobsługiwany lub niekompletny.
 */
function readLegacyHistory(path: string): LegacyHistory {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf-8"));
  } catch (failure) {
    throw new DanacoError("ERR_ENGINE_RESUME", `No saved conversation could be read from ${path}.`, { cause: failure });
  }
  const history = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Partial<LegacyHistory>;
  if (typeof history.version !== "number" || !LEGACY_VERSIONS.includes(history.version) || !Array.isArray(history.messages)) {
    throw new DanacoError("ERR_ENGINE_RESUME", `The saved conversation in ${path} has an unsupported format.`);
  }
  return history as LegacyHistory;
}

/**
 * Składa pola wpisu rozmowy dla wiadomości rozpoczynającej turę na podstawie rekordu tury. Gdy tekst
 * wiadomości różni się od tekstu rekordu tury, zachowywany jest oryginalny tekst Operatora, a pusty
 * tekst rekordu wskazuje turę pochodzącą z powiadomienia o zadaniu w tle.
 *
 * @param message Wiadomość rozpoczynająca turę.
 * @param record Rekord tury powiązany z wiadomością.
 * @returns Pola wpisu rozmowy typu użytkownika uzupełnione o numer i pochodzenie tury.
 */
function turnFields(message: MessageParam, record: TurnRecord): ConversationFields {
  const differs = contentText(message.content) !== record.message;
  return {
    type: "user",
    message,
    turn: record.number,
    origin: { kind: record.message === "" ? "task-notification" : "human" },
    ...(differs ? { operatorText: record.message } : {}),
  };
}

/**
 * Sprawdza, czy wiadomość zawiera blok z wynikiem wywołania narzędzia.
 *
 * @param message Wiadomość rozmowy poddawana sprawdzeniu.
 * @returns Wartość logiczna prawda, gdy treść wiadomości zawiera co najmniej jeden blok wyniku narzędzia.
 */
function hasToolResult(message: MessageParam): boolean {
  return typeof message.content !== "string" && message.content.some((block) => block.type === "tool_result");
}

/**
 * Pomocniczy zapisujący, który odtwarza wpisy transkryptu ze starszego zapisu rozmowy, utrzymując
 * odniesienie do ostatniego wpisu odpowiedzi modelu na potrzeby powiązania wyników narzędzi.
 */
class LegacyWriter {
  /** Łańcuch transkryptu, do którego dopisywane są odtworzone wpisy. */
  readonly chain: TranscriptChain;
  #lastAssistant: string | undefined;

  /**
   * Tworzy zapisującego działającego na wskazanym łańcuchu transkryptu.
   *
   * @param chain Łańcuch transkryptu przyjmujący odtworzone wpisy.
   */
  constructor(chain: TranscriptChain) {
    this.chain = chain;
  }

  /**
   * Dopisuje zdarzenie czasu trwania zakończonej tury.
   *
   * Rekord pusty albo tura bez zarejestrowanego czasu zakończenia nie powoduje żadnego zapisu.
   *
   * @param record Rekord tury albo wartość `undefined`, gdy tury nie ma.
   * @param messageCount Liczba wiadomości zaliczonych do tury.
   */
  ended(record: TurnRecord | undefined, messageCount: number): void {
    if (record === undefined || record.endedAt === null) return;
    const durationMs = Math.max(0, record.endedAt - record.startedAt);
    this.chain.append({ type: "system", subtype: "turn_duration", turn: record.number, end: "completed", durationMs, messageCount }, "system");
  }

  /**
   * Dopisuje wpis rozmowy odpowiadający pojedynczej wiadomości źródła.
   *
   * Wiadomość modelu zostaje zapamiętana jako ostatnia odpowiedź. Wiadomość rozpoczynająca turę jest
   * zapisywana z polami tury, a pozostałe wiadomości użytkownika z ewentualnym powiązaniem wyników
   * narzędzi z ostatnią odpowiedzią modelu oraz oznaczeniem streszczenia kompakcji.
   *
   * @param message Wiadomość rozmowy przeznaczona do zapisu.
   * @param record Rekord tury, gdy wiadomość rozpoczyna turę; w przeciwnym razie wartość `undefined`.
   * @param summary Wartość logiczna prawda, gdy wiadomość jest streszczeniem kompakcji.
   */
  message(message: MessageParam, record: TurnRecord | undefined, summary: boolean): void {
    if (message.role === "assistant") {
      this.#lastAssistant = this.chain.append({ type: "assistant", message }, "message").uuid;
      return;
    }
    if (record !== undefined) {
      this.chain.append(turnFields(message, record), "message");
      return;
    }
    const source = hasToolResult(message) && this.#lastAssistant !== undefined ? { sourceToolAssistantUUID: this.#lastAssistant } : {};
    this.chain.append({ type: "user", message, ...(summary ? { isCompactSummary: true as const } : {}), ...source }, "message");
  }
}

/**
 * Zapisuje tury usunięte z historii przez wcześniejszą kompakcję przed granicą kompakcji, po czym
 * dopisuje samą granicę kompakcji. Pierwsza wiadomość rozmowy jest w takim przypadku traktowana jako
 * streszczenie kompakcji.
 *
 * @param writer Zapisujący odtwarzający wpisy transkryptu.
 * @param turns Rekordy tur źródła, spośród których wybierane są tury skompaktowane.
 * @returns Wartość logiczna prawda, gdy zapisano granicę kompakcji; fałsz, gdy nie było tur skompaktowanych.
 */
function writeCompactedTurns(writer: LegacyWriter, turns: readonly TurnRecord[]): boolean {
  const compacted = turns.filter((record) => record.index === null);
  if (compacted.length === 0) return false;
  for (const record of compacted) {
    writer.message({ role: "user", content: record.message }, record, false);
    writer.ended(record, 0);
  }
  writer.chain.compactBoundary({ trigger: "auto", preTokens: 0, messagesSummarized: compacted.length });
  return true;
}

/**
 * Przekształca starszy zapis historii rozmowy na pełną listę wpisów transkryptu sesji.
 *
 * Odtwarzane są kolejno wpis rozpoczęcia sesji, tury skompaktowane wraz z granicą kompakcji,
 * wiadomości rozmowy z granicami tur oraz metadane modelu i tytułu. Wszystkim wpisom nadawany jest
 * znacznik czasu zgodny ze znacznikiem zapisu źródła, a w razie jego braku z chwilą bieżącą.
 *
 * @param history Zweryfikowana zawartość starszego pliku historii.
 * @param sessionId Identyfikator sesji nadawany odtworzonym wpisom.
 * @param cwd Katalog roboczy stosowany, gdy źródło nie zawiera własnej wartości.
 * @returns Lista wpisów transkryptu odpowiadająca zapisowi historii.
 */
function migratedEntries(history: LegacyHistory, sessionId: string, cwd: string): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  const savedAt = Date.parse(history.savedAt ?? "");
  const now = Number.isFinite(savedAt) ? savedAt : Date.now();
  const context = { sessionId, cwd: history.cwd ?? cwd, now: () => now };
  const writer = new LegacyWriter(new TranscriptChain(context, { append: (written) => void entries.push(...written) }));
  const model = history.model ?? "";
  writer.chain.append({ type: "system", subtype: "session_start", transition: "migrated", model, source: LEGACY_FILE }, "system");
  const turns = history.turns ?? [];
  const compacted = writeCompactedTurns(writer, turns);
  let current: TurnRecord | undefined;
  history.messages.forEach((message, index) => {
    const record = turns.find((turn) => turn.index === index);
    if (record !== undefined) {
      writer.ended(current, index);
      current = record;
    }
    writer.message(message, record, compacted && index === 0);
  });
  writer.ended(current, history.messages.length);
  if (model !== "") writer.chain.metadata({ type: "model", model });
  if (typeof history.title === "string" && history.title !== "") writer.chain.metadata({ type: "custom-title", customTitle: history.title, source: "hook" });
  return entries;
}

export { LEGACY_FILE, migratedEntries, readLegacyHistory };
export type { LegacyHistory };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
