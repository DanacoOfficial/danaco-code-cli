// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: turn (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi tury agentów w tle: kolejkuje tury jednego agenta, uruchamia
//   proces Code CLI, śledzi kroki, koszt i budżet, zatrzymuje tury na żądanie oraz rozstrzyga ich
//   stan końcowy i zapisuje wynik.
// Zależności: klasa błędu i typy rdzenia narzędzi natywnych oraz funkcje i typy modułów
//   `report`, `settings` i `store`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { EnvSource, SpawnOutcome, ToolContext } from "../core/index.ts";
import { money, oneLine } from "./report.ts";
import type { AgentsSettings } from "./settings.ts";
import type { AgentRecord, AgentState, AgentStore } from "./store.ts";

/** Wspólne zależności wywołania narzędzia agentów. */
interface AgentsRuntime {
  context: ToolContext;
  store: AgentStore;
  settings: AgentsSettings;
}

/** Końce kolejek tur agentów w tym procesie; klucz to katalog agenta. */
const queueTails = new Map<string, Promise<void>>();

/** Powody zatrzymania tury zgłoszone przez inne wywołania przed sygnałem zatrzymania. */
const stopReasons = new Map<string, string>();

/** Numery unieważnienia nadane w tym procesie; chronią zmianę przed nadpisaniem przez trwającą turę. */
const generations = new Map<string, number>();

/** Sygnały zatrzymania tur prowadzonych w zadaniu innego narzędzia; zatrzymanie agenta nie kończy wtedy całego zadania. */
const turnControllers = new Map<string, AbortController>();

/**
 * Wyznacza klucz identyfikujący agenta w strukturach procesu na podstawie jego katalogu.
 *
 * @param store Magazyn agentów sesji.
 * @param number Numer agenta.
 * @returns Klucz agenta równy ścieżce jego katalogu.
 */
function agentKey(store: AgentStore, number: number): string {
  return store.directory(number);
}

/** Nadaje najbliższej turze agenta własny sygnał zatrzymania, niezależny od zadania, w którym tura biegnie. */
function armOwnStop(store: AgentStore, number: number): void {
  turnControllers.set(agentKey(store, number), new AbortController());
}

/** Unieważnia wiadomości czekające w kolejce agenta: podnosi `generation` wpisu. */
function invalidateQueued(runtime: AgentsRuntime, record: AgentRecord): void {
  const generation = record.generation + 1;
  generations.set(agentKey(runtime.store, record.number), generation);
  runtime.store.save({ ...record, generation, updatedAt: runtime.context.clock.now() });
}

/**
 * Ustawia czynność w kolejce tur agenta tak, aby tury jednego agenta wykonywały się kolejno bez odpytywania stanu.
 *
 * @param store Magazyn agentów sesji.
 * @param number Numer agenta, do którego kolejki dodawana jest czynność.
 * @param action Czynność prowadząca turę agenta.
 * @returns Obietnica wyniku czynności; koniec kolejki jest aktualizowany niezależnie od jej powodzenia.
 */
function enqueueTurn<T>(store: AgentStore, number: number, action: () => Promise<T>): Promise<T> {
  const key = agentKey(store, number);
  const previous = queueTails.get(key) ?? Promise.resolve();
  const run = previous.then(action);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  queueTails.set(key, tail);
  void tail.then(() => {
    if (queueTails.get(key) === tail) queueTails.delete(key);
  });
  return run;
}

/** Obietnica spełniana po opróżnieniu kolejki tur agenta w tym procesie. */
function queueSettled(store: AgentStore, number: number): Promise<void> {
  return queueTails.get(agentKey(store, number)) ?? Promise.resolve();
}

/** Kończy turę agenta: własnym sygnałem tury albo zatrzymaniem zadania, które prowadzi wyłącznie tę turę. */
function abortTurn(runtime: AgentsRuntime, number: number, workId: string, reason: string): boolean {
  const key = agentKey(runtime.store, number);
  stopReasons.set(key, reason);
  const own = turnControllers.get(key);
  if (own === undefined) return runtime.context.work.stop(workId, reason).stopping;
  own.abort();
  return true;
}

/** Zatrzymuje bieżącą turę agenta prowadzoną w tym procesie; zwraca, czy wysłano sygnał. */
function stopCurrentTurn(runtime: AgentsRuntime, record: AgentRecord, reason: string): boolean {
  if (record.state !== "working" || record.currentWork === null || record.host !== process.pid) return false;
  return abortTurn(runtime, record.number, record.currentWork, reason);
}

/**
 * Buduje jednowierszowy opis pojedynczego bloku treści zdarzenia asystenta.
 *
 * @param block Blok treści zdarzenia strumienia.
 * @param limit Najwyższa liczba znaków opisu.
 * @returns Opis bloku tekstowego lub użycia narzędzia albo wartość `null` dla bloków bez treści.
 */
function textBlock(block: Record<string, unknown>, limit: number): string | null {
  if (block["type"] === "text" && String(block["text"] ?? "").trim() !== "") return "pisze: " + oneLine(String(block["text"]), limit);
  if (block["type"] !== "tool_use") return null;
  const input = (block["input"] ?? {}) as Record<string, unknown>;
  const main = input["command"] ?? input["file_path"] ?? input["pattern"] ?? input["path"] ?? JSON.stringify(input);
  return String(block["name"]) + ": " + oneLine(String(main), limit);
}

/** Jednowierszowy opis kroku ze zdarzenia `assistant` strumienia; `null` dla zdarzeń bez treści. */
function stepDescription(event: Record<string, unknown>, limit: number): string | null {
  const message = event["message"];
  const content = typeof message === "object" && message !== null ? (message as Record<string, unknown>)["content"] : undefined;
  if (event["type"] !== "assistant" || !Array.isArray(content)) return null;
  const parts = (content as Record<string, unknown>[]).map((block) => textBlock(block, limit)).filter((part): part is string => part !== null);
  return parts.length === 0 ? null : oneLine(parts.join("; "), limit);
}

/** Łączny koszt pozostałych agentów sesji. */
function costOfOthers(store: AgentStore, number: number): number {
  return store.all().reduce((sum, record) => sum + (record.number === number ? 0 : record.costUsd), 0);
}

/** Najwyższy dopuszczalny koszt agenta: budżet własny i reszta budżetu sesji; `Infinity` bez ograniczeń. */
function costCeiling(runtime: AgentsRuntime, record: AgentRecord): number {
  const own = record.budgetUsd > 0 ? record.budgetUsd : Infinity;
  const total = runtime.settings.budgetTotalUsd;
  return Math.min(own, total > 0 ? total - costOfOthers(runtime.store, record.number) : Infinity);
}

/** Stan jednej tury: wpis agenta aktualizowany zdarzeniami strumienia Code CLI. */
class TurnTracker {
  readonly #runtime: AgentsRuntime;
  readonly #baseCost: number;
  readonly #ceiling: number;
  record: AgentRecord;
  resultEvent: Record<string, unknown> | null = null;
  overBudget = false;

  constructor(runtime: AgentsRuntime, record: AgentRecord) {
    this.#runtime = runtime;
    this.record = record;
    this.#baseCost = record.costUsd;
    this.#ceiling = costCeiling(runtime, record);
  }

  save(changes: Partial<AgentRecord>): void {
    const generation = Math.max(this.record.generation, generations.get(agentKey(this.#runtime.store, this.record.number)) ?? 0);
    this.record = { ...this.record, ...changes, generation, updatedAt: this.#runtime.context.clock.now() };
    this.#runtime.store.save(this.record);
  }

  handleLine(line: string): void {
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (typeof event !== "object" || event === null) return;
    if (event["type"] === "system" && event["subtype"] === "init" && typeof event["session_id"] === "string") this.save({ cliSession: event["session_id"] });
    else if (event["type"] === "assistant") this.#step(event);
    else if (event["type"] === "result") this.resultEvent = event;
    this.#cost(event);
  }

  #step(event: Record<string, unknown>): void {
    const description = stepDescription(event, this.#runtime.settings.stepChars);
    if (description === null) return;
    const steps = this.record.steps + 1;
    this.#runtime.store.appendStep(this.record.number, String(steps) + " " + description);
    this.save({ steps, lastStep: description });
    this.#runtime.context.emit("#" + String(this.record.number) + " krok " + String(steps) + " " + money(this.record.costUsd) + " " + description);
  }

  #cost(event: Record<string, unknown>): void {
    const cost = Number(event["total_cost_usd"]);
    if (!Number.isFinite(cost) || cost <= 0) return;
    const total = Math.round((this.#baseCost + cost) * 1e6) / 1e6;
    if (total !== this.record.costUsd) this.save({ costUsd: total });
    if (total <= this.#ceiling || this.overBudget) return;
    this.overBudget = true;
    abortTurn(this.#runtime, this.record.number, this.#runtime.context.call.id, "przekroczono budżet " + money(this.#ceiling));
  }
}

/**
 * Składa zmienne środowiskowe procesu agenta: znacznik podagenta, dane agenta oraz zmienne
 * przekazywane zgodnie z ustawieniami Operatora.
 *
 * @param runtime Zależności wywołania, w tym ustawienia Operatora i kontekst.
 * @param record Wpis agenta, dla którego składane jest środowisko.
 * @returns Zestaw zmiennych środowiskowych procesu agenta.
 */
function agentEnvironment(runtime: AgentsRuntime, record: AgentRecord): EnvSource {
  const env: EnvSource = {
    DANACO_SUBAGENT: "1",
    DANACO_SUBAGENT_NUMBER: String(record.number),
    DANACO_AGENT_NUMBER: String(record.number),
    DANACO_TOOLS_AGENTS_NUMBER: String(record.number),
    DANACO_AGENT_TYPE: record.type,
    DANACO_AGENT_WRITE_SCOPE: record.writeScope.join(":"),
  };
  if (record.writeScope.length > 0) env["DANACO_WRITE_SCOPE"] = JSON.stringify(record.writeScope);
  for (const name of runtime.settings.passEnv) {
    const value = runtime.context.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

function agentArguments(runtime: AgentsRuntime, record: AgentRecord): string[] {
  const { settings } = runtime;
  const left = costCeiling(runtime, record) - record.costUsd;
  const argv = [settings.cliCommand, ...settings.cliArgs];
  argv.push(...(record.cliSession === "" ? ["--session-id", record.id] : ["--resume", record.cliSession]));
  if (record.model !== "" && settings.modelFlag !== "") argv.push(settings.modelFlag, record.model);
  if (record.maxTurns > 0 && settings.turnsFlag !== "") argv.push(settings.turnsFlag, String(Math.max(record.maxTurns - record.turns, 1)));
  if (record.effort !== "" && settings.effortFlag !== "") argv.push(settings.effortFlag, record.effort);
  if (Number.isFinite(left) && settings.budgetFlag !== "") argv.push(settings.budgetFlag, Math.max(left, 0.01).toFixed(2));
  return argv;
}

/** Rozstrzygnięcie tury: stan końcowy, opis błędu i treść wyniku. */
interface TurnVerdict {
  state: AgentState;
  error: string;
  text: string;
}

/**
 * Rozstrzyga stan końcowy tury na podstawie śledzenia zdarzeń, wyniku procesu i ewentualnego powodu zatrzymania.
 *
 * @param tracker Obiekt śledzący przebieg tury wraz ze zdarzeniem wyniku.
 * @param outcome Wynik uruchomionego procesu Code CLI.
 * @param reason Powód zatrzymania tury, jeśli został zgłoszony.
 * @returns Rozstrzygnięcie tury ze stanem końcowym, opisem błędu i treścią wyniku.
 */
function turnVerdict(tracker: TurnTracker, outcome: SpawnOutcome, reason: string | undefined): TurnVerdict {
  const event = tracker.resultEvent;
  const text = event === null ? "" : String(event["result"] ?? "");
  if (outcome.stopped) return { state: "stopped", error: reason ?? "zatrzymano zadanie tury", text };
  if (outcome.timedOut) return { state: "failed", error: "przekroczono czas pracy agenta", text };
  if (event === null) {
    const detail = oneLine(outcome.stderr, 300);
    return { state: "failed", error: "Code CLI zakończył pracę kodem " + String(outcome.exitCode ?? outcome.signal) + " bez wyniku tury" + (detail === "" ? "" : ": " + detail), text };
  }
  if (event["is_error"] === true) return { state: "failed", error: text === "" ? "tura zakończona błędem (" + String(event["subtype"] ?? "error") + ")" : text, text };
  return { state: "finished", error: "", text };
}

/** Wynik częściowy tury przerwanej bez odpowiedzi agenta: ostatnie kroki z dziennika. */
function partialResult(store: AgentStore, number: number): string {
  const steps = store.readSteps(number, 5);
  return steps.length === 0 ? "" : "Wynik częściowy, ostatnie kroki:\n" + steps.join("\n");
}

/** Odmowa tury z powodu limitu tur albo wyczerpanego budżetu. */
function turnRefusal(runtime: AgentsRuntime, record: AgentRecord): ToolError | null {
  if (record.maxTurns > 0 && record.turns >= record.maxTurns)
    return new ToolError("limit", "Agent #" + String(record.number) + " wyczerpał limit " + String(record.maxTurns) + " tur.", "Nową pracę uruchamia AgentStart.");
  if (record.costUsd > 0 && record.costUsd >= costCeiling(runtime, record))
    return new ToolError("budget", "Agent #" + String(record.number) + " wyczerpał budżet (" + money(record.costUsd) + ").", "Budżet ustala budget_usd oraz Operator.");
  return null;
}

/**
 * Prowadzi jedną turę agenta w zadaniu bieżącego wywołania: uruchamia Code CLI (pierwszy raz z
 * `--session-id`, potem z `--resume`), zapisuje kroki i koszt, a po zakończeniu stan i wynik.
 */
async function runTurn(runtime: AgentsRuntime, number: number, prompt: string): Promise<AgentRecord> {
  const { context, store, settings } = runtime;
  const key = agentKey(store, number);
  const initial = store.load(number);
  stopReasons.delete(key);
  const tracker = new TurnTracker(runtime, initial);
  tracker.save({ state: "working", endedAt: null, error: "", currentWork: context.call.id, works: initial.works.includes(context.call.id) ? initial.works : [...initial.works, context.call.id], host: process.pid, runs: initial.runs + 1 });
  store.appendMessage(number, context.clock.now(), prompt);
  let verdict: TurnVerdict;
  const own = turnControllers.get(key);
  try {
    const outcome = await context.spawn({
      ...(own === undefined ? {} : { signal: own.signal }),
      argv: agentArguments(runtime, tracker.record),
      cwd: tracker.record.directory,
      env: agentEnvironment(runtime, tracker.record),
      stdin: prompt,
      timeoutMs: settings.workTimeS * 1000,
      captureChars: 2000,
      onLine: (stream, line) => {
        if (stream === "stdout") tracker.handleLine(line);
      },
    });
    verdict = turnVerdict(tracker, outcome, stopReasons.get(key));
  } catch (failure) {
    verdict = { state: context.signal.aborted ? "stopped" : "failed", error: failure instanceof Error ? failure.message : String(failure), text: "" };
  }
  stopReasons.delete(key);
  turnControllers.delete(key);
  const turns = tracker.resultEvent === null ? 0 : Number(tracker.resultEvent["num_turns"] ?? 1);
  store.writeResult(number, verdict.text !== "" || verdict.state === "finished" ? verdict.text : partialResult(store, number));
  tracker.save({ state: verdict.state, error: verdict.error, endedAt: context.clock.now(), currentWork: null, turns: tracker.record.turns + (Number.isFinite(turns) ? turns : 1) });
  context.audit({ event: "agent_turn", agent: number, state: verdict.state, cost_usd: tracker.record.costUsd });
  return tracker.record;
}

export { armOwnStop, costCeiling, enqueueTurn, invalidateQueued, queueSettled, runTurn, stepDescription, stopCurrentTurn, turnRefusal };
export type { AgentsRuntime };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
