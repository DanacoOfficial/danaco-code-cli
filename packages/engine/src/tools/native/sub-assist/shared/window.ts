// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/window.ts
// Responsibility:   Moduł window.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { ToolError, sealedFile } from "../../core/index.ts";
import type { Clock, SealedFile, SessionAccess, ToolContext } from "../../core/index.ts";
import { isBusy, unblocked, withFileLock } from "./lock.ts";
import type { LockOptions, RetryOptions } from "./lock.ts";
import type { AssistantId } from "./profile.ts";
import { AREA, SERVICES, readAssistSettings } from "./settings.ts";

interface WindowState {
  open: boolean;
  opened_at: number | null;
  closed_at: number | null;
}

/** To część stanu wspólna dla trzech okien. */
interface BaseState {
  version: 1;
  window: WindowState;
}

type CommonEvent = "window_opened" | "window_closed" | "operator_message" | "assistant_started" | "assistant_chunk" | "assistant_message" | "tool_call" | "tool_result" | "error" | "integrity_violation";
type PromptEvent = "proposal" | "proposal_state" | "question" | "question_answered" | "dispatch";
type GuardEvent = "mode_changed" | "trigger_changed" | "assessment_started" | "assessment" | "rule_violation" | "intervention_pending" | "intervention" | "intervention_resolved" | "ledger_changed";
type EventType = CommonEvent | PromptEvent | GuardEvent;

/** Zdarzenie kontraktu okna bocznego; `seq` rośnie o jeden w obrębie okna i sesji. */
interface WindowEvent {
  seq: number;
  at: number;
  /** Identyfikator okna, do którego należy zdarzenie. */
  window: AssistantId;
  type: EventType;
  /** To przedmiot zdarzenia: propozycja, ocena albo interwencja. */
  subject_id: string | null;
  work_id: string;
  data: Record<string, unknown>;
}

interface WindowSink {
  push(event: WindowEvent): void;
}

/** To akcja okna bocznego: przycisk albo przełącznik i odpowiadające mu wejście narzędzia. */
interface WindowAction {
  id: string;
  label: string;
  /** Narzędzie, którego dotyczy akcja. */
  tool: string;
  input: Record<string, unknown>;
  /** Pola, które okno uzupełnia danymi Operatora przed wywołaniem. */
  fill: string[];
}

interface StoreOptions<State extends BaseState> {
  session: SessionAccess;
  clock: Clock;
  window: AssistantId;
  empty(): State;
  valid(state: State): boolean;
  lock: Pick<LockOptions, "timeoutMs" | "staleMs">;
}

const STATE_FILE = "state.json";
const EVENTS_FILE = "events.jsonl";
const LOCK_FILE = "state.lock";
/** To identyfikator zadania w zdarzeniach zgłaszanych przez pieczęć rdzenia. */
const INTEGRITY_WORK = "seal";

/** To ostatni numer zdarzenia i rozmiar pliku zdarzeń znany temu procesowi. */
const sequences = new Map<string, { seq: number; size: number }>();

function emptyWindow(): WindowState {
  return { open: false, opened_at: null, closed_at: null };
}

function fileSize(path: string): number {
  return existsSync(path) ? statSync(path).size : 0;
}

function lineCount(path: string): number {
  if (!existsSync(path)) return 0;
  return readFileSync(path, "utf8").split("\n").filter((line) => line !== "").length;
}

/** Trwały stan jednego okna w podkatalogu okna obszaru programu; zmiana jest odczytem i zapisem atomowym pod blokadą. */
class WindowStore<State extends BaseState> {
  readonly window: AssistantId;
  readonly statePath: string;
  readonly eventsPath: string;
  readonly lockPath: string;
  readonly #options: StoreOptions<State>;
  readonly #lock: RetryOptions;
  readonly #sealed: SealedFile;
  #tail: Promise<unknown> = Promise.resolve();
  #queued = 0;
  sink: WindowSink | null = null;

  constructor(options: StoreOptions<State>) {
    this.#options = options;
    this.window = options.window;
    mkdirSync(options.session.path(AREA, options.window), { recursive: true, mode: 0o700 });
    this.statePath = options.session.path(AREA, options.window, STATE_FILE);
    this.eventsPath = options.session.path(AREA, options.window, EVENTS_FILE);
    this.lockPath = options.session.path(AREA, options.window, LOCK_FILE);
    this.#lock = { ...options.lock, now: () => options.clock.now(), clock: options.clock };
    this.#sealed = sealedFile(options.session, this.#relative(STATE_FILE));
  }

  #relative(name: string): string {
    return AREA + "/" + this.window + "/" + name;
  }

  now(): number {
    return this.#options.clock.now();
  }

  /** Treść pliku stanu po weryfikacji pieczęci; `null`, gdy pliku nie ma. */
  text(): string | null {
    return this.#sealed.read();
  }

  /** Uprawnione odłożenie pliku stanu obok; okno zaczyna od stanu pustego. */
  retire(suffix: string): string | null {
    return this.#sealed.retire(suffix);
  }

  /** Bieżący stan po weryfikacji pieczęci; plik zmieniony poza uprawnionym kodem jest zastępowany wersją zapieczętowaną. */
  read(): State {
    return this.parse(this.#sealed.read());
  }

  parse(text: string | null): State {
    if (text === null) return this.#options.empty();
    try {
      const parsed = JSON.parse(text) as State;
      if (parsed.version !== 1 || !this.#options.valid(parsed)) throw new Error("wersja");
      return parsed;
    } catch {
      throw new ToolError("state_corrupt", "Plik stanu asystenta jest uszkodzony: " + this.statePath + ".", "Przenieś plik w inne miejsce, aby rozpocząć od stanu pustego.");
    }
  }

  /** Czynność z ponawianiem po blokadzie; kolejność zgłoszeń tego magazynu jest zachowana. */
  #soon<T>(action: () => T): Promise<T> {
    if (this.#queued === 0) {
      try {
        return Promise.resolve(action());
      } catch (error) {
        if (!isBusy(error)) return Promise.reject(error);
      }
    }
    this.#queued += 1;
    const run = this.#tail.then(() => unblocked(this.#lock, action)).finally(() => (this.#queued -= 1));
    this.#tail = run.catch(() => undefined);
    return run;
  }

  /** Zmiana od razu, gdy blokada jest wolna; w przeciwnym razie z ponawianiem asynchronicznym. */
  updateEager<T>(change: (state: State) => T): T | Promise<T> {
    try {
      return this.update(change);
    } catch (error) {
      if (!isBusy(error)) throw error;
      return this.updateAsync(change);
    }
  }

  /** Zmiana stanu z ponawianiem asynchronicznym, gdy blokadę trzyma inny proces. */
  updateAsync<T>(change: (state: State) => T): Promise<T> {
    return this.#soon(() => this.update(change));
  }

  eventEager(type: EventType, workId: string, subjectId: string | null, data: Record<string, unknown> = {}): WindowEvent | Promise<WindowEvent> {
    try {
      return this.event(type, workId, subjectId, data);
    } catch (error) {
      if (!isBusy(error)) throw error;
      return this.eventAsync(type, workId, subjectId, data);
    }
  }

  eventAsync(type: EventType, workId: string, subjectId: string | null, data: Record<string, unknown> = {}): Promise<WindowEvent> {
    return this.#soon(() => this.event(type, workId, subjectId, data));
  }

  /** Zmiana stanu pod blokadą między procesami; wyjątek ze zmiany pozostawia plik bez zmian. */
  update<T>(change: (state: State) => T): T {
    return withFileLock(this.lockPath, this.#lock, () => {
      const state = this.read();
      const outcome = change(state);
      this.#sealed.write(JSON.stringify(state, null, 1) + "\n");
      return outcome;
    });
  }

  /** Zapisuje tekst w katalogu okna i zwraca ścieżkę bezwzględną. */
  file(relative: string, text: string): string {
    return this.#options.session.write(this.#relative(relative), text);
  }

  #nextSequence(): number {
    const known = sequences.get(this.eventsPath);
    const size = fileSize(this.eventsPath);
    return (known !== undefined && known.size === size ? known.seq : lineCount(this.eventsPath)) + 1;
  }

  event(type: EventType, workId: string, subjectId: string | null, data: Record<string, unknown> = {}): WindowEvent {
    const event = withFileLock(this.lockPath, this.#lock, () => {
      const created: WindowEvent = { seq: this.#nextSequence(), at: this.now(), window: this.window, type, subject_id: subjectId, work_id: workId, data };
      appendFileSync(this.eventsPath, JSON.stringify(created) + "\n", { mode: 0o600 });
      sequences.set(this.eventsPath, { seq: created.seq, size: fileSize(this.eventsPath) });
      return created;
    });
    try {
      this.sink?.push(event);
    } catch {
      this.sink = null;
    }
    return event;
  }

  events(after = 0): WindowEvent[] {
    if (!existsSync(this.eventsPath)) return [];
    const rows = readFileSync(this.eventsPath, "utf8").split("\n").filter((line) => line !== "");
    return rows.map((line) => JSON.parse(line) as WindowEvent).filter((event) => event.seq > after);
  }
}

/** Zapisuje w oknie eskalację pieczęci stanu Operatora: plik zmieniony poza uprawnionym kodem został odrzucony. */
function integrityEvent(base: Pick<StoreOptions<BaseState>, "session" | "clock" | "lock">, window: AssistantId, sink: WindowSink | null, data: Record<string, unknown>): void {
  const store = new WindowStore<BaseState>({ ...base, window, empty: () => ({ version: 1, window: emptyWindow() }), valid: () => true });
  store.sink = sink;
  void Promise.resolve(store.eventEager("integrity_violation", INTEGRITY_WORK, null, data)).catch(() => undefined);
}

/** Interfejs opcjonalny: brak podłączenia zwraca `null`. */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch {
    return null;
  }
}

/** To opcje magazynu okna z kontekstu wywołania narzędzia. */
function storeBase(context: ToolContext): Pick<StoreOptions<BaseState>, "session" | "clock" | "lock"> {
  const settings = readAssistSettings(context.env);
  return { session: context.session, clock: context.clock, lock: { timeoutMs: settings.lockTimeoutMs, staleMs: settings.lockStaleMs } };
}

function windowSink(context: ToolContext): WindowSink | null {
  return optionalService<WindowSink>(context, SERVICES.window);
}

/** Otwiera albo zamyka okno; zdarzenie powstaje wyłącznie przy zmianie stanu. */
async function setWindowOpen<State extends BaseState>(store: WindowStore<State>, open: boolean, workId: string): Promise<boolean> {
  const changed = await store.updateAsync((state) => {
    if (state.window.open === open) return false;
    state.window = open ? { open: true, opened_at: store.now(), closed_at: state.window.closed_at } : { open: false, opened_at: state.window.opened_at, closed_at: store.now() };
    return true;
  });
  if (changed) await store.eventAsync(open ? "window_opened" : "window_closed", workId, null);
  return changed;
}

export { STATE_FILE, EVENTS_FILE, LOCK_FILE, INTEGRITY_WORK, WindowStore, integrityEvent, emptyWindow, optionalService, storeBase, windowSink, setWindowOpen };
export type { WindowState, BaseState, EventType, WindowEvent, WindowSink, WindowAction, StoreOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
