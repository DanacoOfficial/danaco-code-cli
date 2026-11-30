// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: magazyn zadań harmonogramu sesji Code CLI.
// Odpowiedzialność: moduł przechowuje definicje zadań, stan ich wykonania, licznik identyfikatorów oraz
// skrzynkę komunikatów w obszarze roboczym harmonogramu należącym do sesji, a także wyznacza stan zadania
// z jego definicji i stanu wykonania.
// Zależności: moduł korzysta z synchronicznych operacji systemu plików środowiska wykonawczego oraz z typu
// błędu ToolError rdzenia narzędzi.

import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../core/index.ts";

/** Typ dotyczy: tryb doręczania wyników uruchomień terminowych do kontekstu sesji. */
type DeliverMode = "always" | "error" | "change" | "none";
/** Typ dotyczy: zachowanie wobec terminu przypadającego w czasie trwania poprzedniego uruchomienia. */
type OverlapMode = "skip" | "queue";
/** Typ dotyczy: stan zadania wyliczany z jego definicji oraz stanu wykonania. */
type TaskStatus = "active" | "paused" | "completed" | "expired";
/** Typ dotyczy: źródło uruchomienia zadania: termin harmonogramu albo polecenie ręczne. */
type RunTrigger = "schedule" | "manual";

/** Definicja zadania: treść ustalona przez agenta; zmienia ją wyłącznie wstrzymanie i wznowienie. */
interface TaskDefinition {
  id: string;
  name: string | null;
  schedule: string | null;
  at: number | null;
  command: string | null;
  message: string | null;
  cwd: string | null;
  timeout_s: number;
  max_runs: number | null;
  expires: number | null;
  deliver: DeliverMode;
  overlap: OverlapMode;
  paused: boolean;
  created_at: number;
  /** Limit znaków wyniku uruchomienia terminowego w kontekście; `null` oznacza limit wspólny. */
  run_max_chars?: number | null;
}

/** Typ dotyczy: zapis pojedynczego uruchomienia zadania w historii: chwila, wyzwalacz, wynik, kod wyjścia oraz pliki. */
interface RunEntry {
  at: number;
  trigger: RunTrigger;
  state: "ok" | "exit" | "timeout" | "stopped" | "message" | "rejected";
  exit: number | null;
  duration_ms: number;
  work: string | null;
  output: string | null;
}

/** Stan wykonania zadania; osobny plik, aby zmiany liczników nie unieważniały planów usunięcia. */
interface TaskRuntime {
  next_run: number | null;
  last_run: number | null;
  last_exit: number | null;
  run_count: number;
  skipped: number;
  ended: "completed" | "expired" | null;
  running: string | null;
  queued: boolean;
  last_hash: string | null;
  history: RunEntry[];
}

/** Stała dotyczy: wzorzec poprawnego identyfikatora zadania harmonogramu, stosowany również w schematach narzędzi. */
const ID_PATTERN = "^cron-[0-9]+$";
const ID_FORMAT = new RegExp(ID_PATTERN);
const DEFINITION_FILE = /^(cron-[0-9]+)\.json$/;

/** Zwraca stan wykonania zadania w postaci początkowej, przed pierwszym uruchomieniem. */
function emptyRuntime(): TaskRuntime {
  return { next_run: null, last_run: null, last_exit: null, run_count: 0, skipped: 0, ended: null, running: null, queued: false, last_hash: null, history: [] };
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

function writeAtomic(path: string, text: string): void {
  const temporary = path + ".tmp";
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

function idNumber(id: string): number {
  return Number(id.slice(5));
}

/** Klasa dotyczy: magazyn zadań w obszarze `cron` katalogu sesji: definicje, stan wykonania, licznik identyfikatorów, skrzynka komunikatów. */
class CronStore {
  readonly root: string;
  readonly #tasks: string;
  readonly #state: string;
  #prepared = false;

  constructor(root: string) {
    this.root = root;
    this.#tasks = join(root, "tasks");
    this.#state = join(root, "state");
  }

  /** Tworzy katalogi magazynu przed pierwszym zapisem; sam odczyt ich nie wymaga. */
  #prepare(): void {
    if (this.#prepared) return;
    mkdirSync(this.#tasks, { recursive: true });
    mkdirSync(this.#state, { recursive: true });
    this.#prepared = true;
  }

  definitionPath(id: string): string {
    return join(this.#tasks, id + ".json");
  }

  /** Nadaje kolejny identyfikator; numery zadań usuniętych nie wracają do obiegu. */
  nextId(): string {
    const path = join(this.root, "counter");
    const stored = Number(readJson<number>(path) ?? 0);
    const highest = this.ids().reduce((top, id) => Math.max(top, idNumber(id)), Number.isFinite(stored) ? stored : 0);
    this.#prepare();
    writeFileSync(path, String(highest + 1));
    return "cron-" + (highest + 1);
  }

  /** Metoda dotyczy: identyfikatory zapisanych definicji odczytane z nazw plików, bez czytania treści. */
  ids(): string[] {
    try {
      return readdirSync(this.#tasks).flatMap((name) => DEFINITION_FILE.exec(name)?.[1] ?? []);
    } catch {
      return [];
    }
  }

  /** Usuwa definicję i stan zadania, którego utworzenie nie doszło do skutku. */
  discard(id: string): void {
    rmSync(this.definitionPath(id), { force: true });
    rmSync(join(this.#state, id + ".json"), { force: true });
  }

  /** Zapisuje nowe zadanie; pliki jeszcze nie istnieją, więc zapis nie wymaga podmiany. */
  create(definition: TaskDefinition, runtime: TaskRuntime): void {
    this.#prepare();
    writeFileSync(this.definitionPath(definition.id), JSON.stringify(definition, null, 1) + "\n");
    writeFileSync(join(this.#state, definition.id + ".json"), JSON.stringify(runtime) + "\n");
  }

  save(definition: TaskDefinition): void {
    this.#prepare();
    writeAtomic(this.definitionPath(definition.id), JSON.stringify(definition, null, 1) + "\n");
  }

  find(id: string): TaskDefinition | null {
    return ID_FORMAT.test(id) ? readJson<TaskDefinition>(this.definitionPath(id)) : null;
  }

  load(id: string): TaskDefinition {
    const found = this.find(id);
    if (found === null) throw new ToolError("not_found", "Brak zadania " + id + ".", "Wykaz zadań zwraca CronList.");
    return found;
  }

  list(): TaskDefinition[] {
    const found: TaskDefinition[] = [];
    for (const id of this.ids()) {
      const definition = readJson<TaskDefinition>(this.definitionPath(id));
      if (definition !== null) found.push(definition);
    }
    return found.sort((left, right) => idNumber(left.id) - idNumber(right.id));
  }

  runtime(id: string): TaskRuntime {
    return { ...emptyRuntime(), ...(readJson<TaskRuntime>(join(this.#state, id + ".json")) ?? {}) };
  }

  saveRuntime(id: string, runtime: TaskRuntime): void {
    this.#prepare();
    writeAtomic(join(this.#state, id + ".json"), JSON.stringify(runtime) + "\n");
  }

  /** Dopisuje komunikat zadania do skrzynki sesji i zwraca jej ścieżkę. */
  appendInbox(entry: Record<string, unknown>): string {
    const path = join(this.root, "inbox.jsonl");
    appendFileSync(path, JSON.stringify(entry) + "\n");
    return path;
  }
}

/** Stan zadania wyliczany z definicji i stanu wykonania; wygaśnięcie nie wymaga osobnego odliczania. */
function statusOf(definition: TaskDefinition, runtime: TaskRuntime, now: number): TaskStatus {
  if (runtime.ended !== null) return runtime.ended;
  if (definition.expires !== null && definition.expires <= now) return "expired";
  return definition.paused ? "paused" : "active";
}

export { CronStore, statusOf, emptyRuntime, ID_PATTERN };
export type { TaskDefinition, TaskRuntime, RunEntry, DeliverMode, OverlapMode, TaskStatus, RunTrigger };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
