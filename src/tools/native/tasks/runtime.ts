// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: środowisko wykonania narzędzi programu zadań.
// Odpowiedzialność: moduł otwiera magazyn zadań z synchronizacją tablicy Operatora, składa wynik
// tekstowy albo JSON wraz z ostrzeżeniami, dołącza do danych wyniku zdarzenie zmiany listy oraz
// definiuje wąskie interfejsy usług weryfikacji i agentów używane przez narzędzia.
// Zależności: moduł korzysta z warstwy narzędzi natywnych, modułów model, render i store oraz z modułu
// systemu plików node:path.

import { join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { AREA } from "./model.ts";
import type { StoreState } from "./model.ts";
import type { MutationLimits } from "./mutations.ts";
import { boardFile } from "./render.ts";
import { TaskStore } from "./store.ts";
import type { StoreHost } from "./store.ts";

/** Interfejsy usług `verify` i `agents` w zakresie potrzebnym programowi `tasks`. */
interface EvidenceItem {
  id: string;
  /** Nazwa dowodu, do której odwołuje się `done_when {evidence}`. */
  name?: string;
  claim: string;
  passed: boolean;
  fresh: boolean;
  command?: string;
}

/** Usługa programu weryfikacji udostępniająca dowody powiązane z zadaniem. */
interface VerifyService {
  evidence(taskId: string): EvidenceItem[] | Promise<EvidenceItem[]>;
}

/** Opis agenta przypisanego do zadania: identyfikator, stan i opcjonalna uwaga. */
interface AgentInfo {
  id: string;
  state: string;
  note?: string;
}

/** Usługa programu agentów udostępniająca opis agenta o wskazanym przypisaniu. */
interface AgentsService {
  describe(assignee: string): AgentInfo | null | Promise<AgentInfo | null>;
}

/** Nazwa pliku tablicy zadań w postaci tekstowej. */
const BOARD_FILE = "tasks.md";

/** Usługa innego programu albo `null`, gdy integrator jej nie podłączył. */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return null;
    throw failure;
  }
}

/** Otwiera magazyn zadań sesji z zapisem tablicy `tasks.md` po każdej zmianie. */
function openStore(host: StoreHost): TaskStore {
  const store = new TaskStore(host);
  if (!store.settings.boardSync) return store;
  store.onSaved((state, now) => {
    try {
      host.session.write(AREA + "/" + BOARD_FILE, boardText(host, store, state, now) ?? "");
      return [];
    } catch (failure) {
      return ["tablica " + BOARD_FILE + " nie została zapisana: " + (failure instanceof Error ? failure.message : String(failure))];
    }
  });
  return store;
}

/** Treść tablicy dla stanu albo `null`, gdy Operator wyłączył tablicę. */
function boardText(host: StoreHost, store: TaskStore, state: StoreState, now: number): string | null {
  return store.settings.boardSync ? boardFile(state, host.session.id, now, store.settings.progressBar) : null;
}

/** Bezwzględna ścieżka pliku tablicy Operatora w katalogu sesji magazynu. */
function boardPath(store: TaskStore): string {
  return join(store.directory, BOARD_FILE);
}

/** Dopisuje do danych wyniku zdarzenie zmiany listy dla panelu Operatora; tekst wyniku pozostaje bez zmian. */
function withEvent(result: ToolResult, store: TaskStore, action: string, ids: readonly string[], rev: number): ToolResult {
  const event = { kind: "task", action, ids: [...ids], rev, ...(store.settings.boardSync ? { board_path: boardPath(store) } : {}) };
  return { ...result, data: { ...(result.data as Record<string, unknown> | undefined), event } };
}

/** Limity operacji zmiany: najwyższa liczba zadań i długość historii z ustawień magazynu. */
function limitsOf(store: TaskStore): MutationLimits {
  return { max: store.settings.max, historyKeep: store.settings.historyKeep };
}

/** Składa wynik: tekst zwarty albo JSON danych, z ostrzeżeniami. */
function finish(format: unknown, lines: readonly string[], data: Record<string, unknown>, warnings: readonly string[] = []): ToolResult {
  if (format === "json") return { text: JSON.stringify(warnings.length > 0 ? { ...data, warnings } : data), data };
  return { text: [...lines, ...warnings.map((warning) => "uwaga: " + warning)].join("\n"), data };
}

export { BOARD_FILE, optionalService, openStore, boardText, boardPath, withEvent, limitsOf, finish };
export type { EvidenceItem, VerifyService, AgentInfo, AgentsService };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
