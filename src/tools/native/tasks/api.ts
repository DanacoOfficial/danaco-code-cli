// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: usługa zadań dla innych programów natywnych.
// Odpowiedzialność: moduł udostępnia usługę odczytu i zmiany zadań sesji, z której korzystają programy
// agentów, weryfikacji i sesji, prowadząc zmiany przez ten sam magazyn co narzędzia oraz chroniąc
// zamknięcie zadań ze sprawdzalnym kryterium przed pominięciem kontroli dowodu.
// Zależności: moduł korzysta z modułów get, graph, model, mutations, render, runtime i store oraz z
// klasy błędu ToolError warstwy narzędzi natywnych.

import { ToolError } from "../core/index.ts";
import { publicView } from "./get.ts";
import { isReady } from "./graph.ts";
import { cleanId } from "./model.ts";
import type { Status, TaskRecord } from "./model.ts";
import { applyUpdate } from "./mutations.ts";
import type { UpdateFields } from "./mutations.ts";
import { isOverdue } from "./render.ts";
import { limitsOf, openStore } from "./runtime.ts";
import type { StoreHost } from "./store.ts";

/** Zmiana zadania dostępna innym programom: status, przypisanie, postęp, komentarz i podsumowanie. */
interface TaskPatch {
  status?: Status;
  owner?: string;
  progress?: number;
  comment?: string;
  done_summary?: string;
}

/**
 * Usługa `tasks` dla programów `agents`, `verify` i `session`; integrator podłącza ją pod nazwą `tasks`.
 * Odczyt zwraca widok publiczny zadania, zmiana przechodzi przez ten sam magazyn co narzędzia.
 */
interface TasksService {
  get(taskId: string): Record<string, unknown> | null;
  list(): Record<string, unknown>[];
  ready(): string[];
  /** Numery zadań otwartych po terminie. */
  overdue(): string[];
  rev(): number;
  update(taskId: string, patch: TaskPatch): { rev: number; unblocked: string[] };
}

/** Zamknięcie zadania ze sprawdzalnym kryterium wymaga kontroli dowodu, którą wykonuje wyłącznie TaskUpdate. */
function refuseUnproven(task: TaskRecord | undefined): void {
  if (task === undefined || task.status === "completed" || typeof task.done_when !== "object") return;
  throw new ToolError("evidence_missing", "Zamknięcie zadania #" + task.id + " wymaga aktualnego dowodu.", "Zamknij zadanie narzędziem TaskUpdate po zapisaniu dowodu (EvidenceRecord).");
}

/**
 * Tworzy usługę zadań powiązaną z magazynem wskazanej sesji.
 *
 * @param host Kontekst magazynu udostępniający katalog sesji, zegar i zmienne środowiskowe.
 * @returns Usługa odczytu i zmiany zadań realizowana na wspólnym magazynie sesji.
 */
function createTasksService(host: StoreHost): TasksService {
  const store = () => openStore(host);
  return {
    get(taskId) {
      const state = store().read();
      const task = state.tasks[cleanId(taskId)];
      return task === undefined ? null : publicView(task, state.tasks, task.history);
    },
    list() {
      const state = store().read();
      return Object.values(state.tasks).map((task) => publicView(task, state.tasks));
    },
    ready() {
      const state = store().read();
      return Object.values(state.tasks).filter((task) => isReady(task, state.tasks)).map((task) => task.id);
    },
    overdue() {
      const state = store().read();
      const now = host.clock.now();
      return Object.values(state.tasks).filter((task) => isOverdue(task, now)).map((task) => task.id);
    },
    rev: () => store().read().rev,
    update(taskId, patch) {
      const { owner, ...rest } = patch;
      const fields: UpdateFields = { ...rest, ...(owner === undefined ? {} : { assignee: owner }) };
      const opened = store();
      const id = cleanId(taskId);
      if (patch.status === "completed" && opened.settings.requireEvidence) refuseUnproven(opened.read().tasks[id]);
      const outcome = opened.mutate((state, now) => applyUpdate(state, [{ ids: [id], fields }], limitsOf(opened), now));
      return { rev: outcome.state.rev, unblocked: outcome.value.unblocked };
    },
  };
}

export { createTasksService };
export type { TaskPatch, TasksService };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
