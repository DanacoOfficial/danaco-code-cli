// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: store (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje trwały magazyn agentów sesji oparty na obszarze programu
//   w katalogu sesji; przechowuje wpisy agentów, wyniki, dziennik kroków i wiadomości, przydziela
//   numery agentów oraz rozsyła powiadomienia o zmianach wpisów.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, klasa błędu `ToolError`
//   i typy rdzenia narzędzi natywnych oraz funkcje powiadomień z modułu `changes`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { JsonSchemaObject, SessionAccess } from "../core/index.ts";
import { publishChange, subscribeChanges } from "./changes.ts";

/** Obszar programu w katalogu sesji: `$DANACO_SESSION/native/agents`. */
const AREA = "agents";

/** Stan agenta w cyklu życia: praca w toku, zakończenie powodzeniem, zakończenie błędem albo zatrzymanie. */
type AgentState = "working" | "finished" | "failed" | "stopped";

/** Wpis agenta w tle; treść wyniku i dziennik kroków leżą w osobnych plikach katalogu agenta. */
interface AgentRecord {
  number: number;
  id: string;
  type: string;
  role: string;
  model: string;
  effort: string;
  description: string;
  task: string;
  state: AgentState;
  startedAt: number;
  endedAt: number | null;
  updatedAt: number;
  directory: string;
  baseDirectory: string;
  branch: string;
  baseCommit: string;
  writeScope: string[];
  maxTurns: number;
  budgetUsd: number;
  costUsd: number;
  turns: number;
  runs: number;
  steps: number;
  lastStep: string;
  error: string;
  cliSession: string;
  works: string[];
  currentWork: string | null;
  host: number;
  generation: number;
  resultSchema: JsonSchemaObject | null;
  tasks: string[];
  resultPath: string;
}

/**
 * Sprawdza, czy proces o podanym identyfikatorze nadal istnieje.
 *
 * @param pid Identyfikator procesu systemowego.
 * @returns Wartość prawda, gdy proces istnieje; w przeciwnym razie wartość fałsz.
 */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Parsuje tekstową reprezentację wpisu agenta do obiektu wpisu.
 *
 * @param text Tekst JSON wpisu albo wartość `null`.
 * @returns Wpis agenta albo wartość `null`, gdy tekst jest pusty lub nie opisuje poprawnego wpisu.
 */
function parseRecord(text: string | null): AgentRecord | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && typeof (parsed as AgentRecord).number === "number" ? (parsed as AgentRecord) : null;
  } catch {
    return null;
  }
}

/**
 * Odczytuje treść pliku tekstowego, jeśli plik istnieje.
 *
 * @param path Ścieżka pliku do odczytu.
 * @returns Treść pliku albo wartość `null`, gdy plik nie istnieje.
 */
function readText(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** Magazyn agentów sesji: wpisy, wyniki, kroki i wiadomości w obszarze programu katalogu sesji. */
class AgentStore {
  readonly #session: SessionAccess;
  readonly root: string;

  constructor(session: SessionAccess) {
    this.#session = session;
    this.root = session.area(AREA);
  }

  /** Zwraca katalog agenta o podanym numerze w obszarze programu w katalogu sesji. */
  directory(number: number): string {
    return join(this.root, "agent-" + String(number));
  }

  /** Zwraca ścieżkę pliku pełnego wyniku agenta o podanym numerze. */
  resultPath(number: number): string {
    return join(this.directory(number), "result.txt");
  }

  /** Zwraca ścieżkę pliku dziennika kroków agenta o podanym numerze. */
  stepsPath(number: number): string {
    return join(this.directory(number), "steps.log");
  }

  /** Przydziela kolejny numer agenta; utworzenie katalogu rozstrzyga wyścig z innym procesem. */
  allocate(): number {
    let number = (this.numbers().at(-1) ?? 0) + 1;
    for (;;) {
      try {
        mkdirSync(this.directory(number), { mode: 0o700 });
        return number;
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
        number += 1;
      }
    }
  }

  /** Zwraca posortowane rosnąco numery agentów obecnych w obszarze programu w katalogu sesji. */
  numbers(): number[] {
    const found: number[] = [];
    for (const name of readdirSync(this.root)) {
      const match = /^agent-(\d+)$/.exec(name);
      if (match !== null) found.push(Number(match[1]));
    }
    return found.sort((left, right) => left - right);
  }

  /** Zapisuje wpis agenta w magazynie sesji i rozsyła powiadomienie o jego zmianie. */
  save(record: AgentRecord): void {
    this.#session.write(join(AREA, "agent-" + String(record.number), "record.json"), JSON.stringify(record));
    publishChange(this.root, record);
  }

  /** Zgłasza każdą zmianę wpisu agenta tej sesji zapisaną w tym procesie; zwraca funkcję wyrejestrowania. */
  subscribe(listener: (record: AgentRecord) => void): () => void {
    return subscribeChanges(this.root, listener);
  }

  /** Wpis agenta albo `null`; pracujący agent procesu, który już nie istnieje, przechodzi w stan `failed`. */
  find(number: number): AgentRecord | null {
    const record = parseRecord(readText(join(this.directory(number), "record.json")));
    if (record === null) return null;
    if (record.state === "working" && record.host !== process.pid && !processAlive(record.host)) {
      const lost: AgentRecord = { ...record, state: "failed", error: "proces prowadzący agenta zakończył pracę", currentWork: null, endedAt: record.updatedAt };
      this.save(lost);
      return lost;
    }
    return record;
  }

  /** Wczytuje wpis agenta o podanym numerze; brak agenta jest błędem `not_found`. */
  load(number: number): AgentRecord {
    const record = this.find(number);
    if (record === null) throw new ToolError("not_found", "Brak agenta #" + String(number) + " w tej sesji.", "Numery podaje AgentList.");
    return record;
  }

  /** Wczytuje wpisy wszystkich agentów sesji w kolejności rosnących numerów. */
  all(): AgentRecord[] {
    const records: AgentRecord[] = [];
    for (const number of this.numbers()) {
      const record = this.find(number);
      if (record !== null) records.push(record);
    }
    return records;
  }

  /** Agent, którego turę prowadziło zadanie `work-N`. */
  byWork(workId: string): AgentRecord | null {
    return this.all().find((record) => record.works.includes(workId)) ?? null;
  }

  /** Zapisuje pełny wynik agenta i zwraca ścieżkę zapisanego pliku. */
  writeResult(number: number, text: string): string {
    return this.#session.write(join(AREA, "agent-" + String(number), "result.txt"), text);
  }

  /** Odczytuje pełny wynik agenta; zwraca pusty tekst, gdy wynik nie został jeszcze zapisany. */
  readResult(number: number): string {
    return readText(this.resultPath(number)) ?? "";
  }

  /** Dopisuje wiersz do dziennika kroków agenta o podanym numerze. */
  appendStep(number: number, line: string): void {
    appendFileSync(this.stepsPath(number), line + "\n", { mode: 0o600 });
  }

  /** Ostatnie wiersze dziennika kroków agenta. */
  readSteps(number: number, count: number): string[] {
    const lines = (readText(this.stepsPath(number)) ?? "").split("\n").filter((line) => line !== "");
    return lines.slice(-count);
  }

  /** Dopisuje wiadomość skierowaną do agenta wraz ze znacznikiem czasu do jego dziennika wiadomości. */
  appendMessage(number: number, at: number, text: string): void {
    appendFileSync(join(this.directory(number), "messages.jsonl"), JSON.stringify({ at, text }) + "\n", { mode: 0o600 });
  }

  /** Znaczniki `updatedAt` agentów z poprzedniego wykazu; służą do zwijania wpisów bez zmian. */
  readSeen(): Record<string, number> {
    try {
      return JSON.parse(readText(join(this.root, "list-seen.json")) ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  }

  /** Zapisuje znaczniki `updatedAt` agentów z bieżącego wykazu na potrzeby zwijania wpisów bez zmian. */
  writeSeen(seen: Record<string, number>): void {
    this.#session.write(join(AREA, "list-seen.json"), JSON.stringify(seen));
  }
}

export { AREA, AgentStore, processAlive };
export type { AgentRecord, AgentState };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
