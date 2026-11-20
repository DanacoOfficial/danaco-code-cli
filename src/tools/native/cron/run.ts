// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wykonanie zadań harmonogramu sesji Code CLI.
// Odpowiedzialność: moduł wykonuje polecenia oraz komunikaty zadań, sprawdza polecenie strażnicą tuż przed
// uruchomieniem, zapisuje wynik w stanie oraz historii zadania i obsługuje uruchomienie ręczne oraz termin
// zgłaszany przez zegar.
// Zależności: moduł korzysta z funkcji skrótu środowiska wykonawczego, z funkcji oraz typów rdzenia
// narzędzi, z modułu bezpieczeństwa, a także z modułów render, scheduler i store programu harmonogramu.

import { createHash } from "node:crypto";
import { ToolError, cleanOutput, errorText, formatDuration, rejectWaitingCommand, reviewByTerminal } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { commandAlarm, inspectCommand } from "../safety/index.ts";
import { runWord } from "./render.ts";
import { RUN_TOOL, TICK_COMMAND, schedulerFor } from "./scheduler.ts";
import type { Scheduler } from "./scheduler.ts";
import { statusOf } from "./store.ts";
import type { RunEntry, TaskDefinition, TaskRuntime } from "./store.ts";

const CAPTURE_CHARS = 200_000;

/** Wynik pojedynczego wykonania zadania: stan końcowy, kod wyjścia, czas trwania, treść wyniku oraz plik pełnego wyjścia. */
interface Execution {
  state: RunEntry["state"];
  exit: number | null;
  durationMs: number;
  body: string;
  output: string | null;
}

/** Pojedyncze uruchomienie zadania: jego definicja, kontekst wykonania, pochodzenie terminu oraz chwila rozpoczęcia. */
interface Run {
  definition: TaskDefinition;
  scheduler: Scheduler;
  context: ToolContext;
  scheduled: boolean;
  startedAt: number;
}

/**
 * Strażnica polecenia: polecenie czekające, konsolę Operatora i ścieżkę chronioną odrzuca wyjątkiem; zwraca wzorce
 * zmiany plików spoza `intended` i tekst alarmu.
 */
function checkCommand(context: ToolContext, command: string, intended: readonly string[], cwd?: string): { pending: string[]; alarm: string } {
  rejectWaitingCommand(command, "bash", { env: context.env });
  reviewByTerminal(context, command, cwd);
  const inspection = inspectCommand(command, "bash");
  const pending = [...new Set(inspection.hits.map((hit) => hit.id))].filter((id) => !intended.includes(id));
  return { pending, alarm: pending.length === 0 ? "" : commandAlarm(inspection) };
}

/**
 * Sprawdza polecenie ponownie tuż przed uruchomieniem, bo definicja leży w katalogu sesji i mogła zostać zmieniona
 * po udzieleniu zgody; zwraca przyczynę odmowy albo `null`.
 */
async function refusal(run: Run, command: string): Promise<string | null> {
  try {
    const check = checkCommand(run.context, command, run.definition.intended ?? [], run.definition.cwd ?? undefined);
    if (check.pending.length > 0) return "polecenie zmienia albo usuwa pliki poza wzorcami wskazanymi przy tworzeniu: " + check.pending.join(", ");
  } catch (failure) {
    return errorText(failure);
  }
  if (!run.scheduled || !run.scheduler.settings.consentEachRun) return null;
  const decision = await run.context.permission({ tool: RUN_TOOL, sideEffects: "exec", input: { action: TICK_COMMAND, id: run.definition.id }, target: command });
  if (decision.behavior === "allow") return null;
  return "brak zgody na uruchomienie terminowe" + (decision.reason === undefined ? "" : ": " + decision.reason);
}

/** Wykonuje polecenie zadania w wyznaczonym katalogu z limitem czasu i zwraca jego wynik; odmowa strażnicy kończy wykonanie stanem odrzucenia. */
async function executeCommand(run: Run, command: string): Promise<Execution> {
  const { definition, context } = run;
  const refused = await refusal(run, command);
  if (refused !== null) return { state: "rejected", exit: null, durationMs: 0, body: refused, output: null };
  const directory = definition.cwd === null ? context.cwd : context.guard.check("cwd", definition.cwd);
  const outcome = await context.spawn({
    argv: ["bash", "-c", command],
    cwd: directory,
    timeoutMs: definition.timeout_s * 1000,
    captureChars: CAPTURE_CHARS,
    onLine: (_stream, line) => context.emit(line),
  });
  const state = outcome.timedOut ? "timeout" : outcome.stopped ? "stopped" : outcome.exitCode === 0 ? "ok" : "exit";
  const captured = [outcome.stdout, outcome.stderr].filter((text) => text.trim() !== "").join("\n");
  const clipped = outcome.stdoutChars + outcome.stderrChars > outcome.stdout.length + outcome.stderr.length;
  const body = cleanOutput(captured).trim() + (clipped ? "\n[pełne wyjście: " + outcome.stdoutPath + "]" : "");
  return { state, exit: outcome.exitCode, durationMs: outcome.durationMs, body, output: outcome.stdoutPath };
}

/** Dopisuje komunikat zadania do skrzynki sesji i zwraca wynik oznaczony jako doręczenie komunikatu. */
function executeMessage(run: Run, message: string): Execution {
  run.scheduler.store.appendInbox({ id: run.definition.id, name: run.definition.name, at: run.context.clock.now(), message });
  return { state: "message", exit: null, durationMs: 0, body: message, output: null };
}

/** Składa tekst wyniku uruchomienia: nagłówek z oznaczeniem, wynikiem i czasem trwania oraz, gdy jest, treść wyniku. */
function resultText(definition: TaskDefinition, execution: Execution, label: string, unchanged: boolean): string {
  if (execution.state === "message") return definition.id + ": " + execution.body;
  const head = definition.id + " " + label + " " + runWord(execution) + " " + formatDuration(execution.durationMs);
  if (unchanged) return head + " bez zmian";
  return execution.body === "" ? head : head + "\n" + execution.body;
}

/** Ustawia termin uruchomienia odłożonego (`overlap=queue`) zaraz po zakończeniu bieżącego. */
function requeue(run: Run, runtime: TaskRuntime): void {
  if (!runtime.queued) return;
  const { scheduler, context } = run;
  const id = run.definition.id;
  const now = context.clock.now();
  const current = scheduler.store.find(id);
  if (current !== null && statusOf(current, runtime, now) === "active") {
    scheduler.arm(current, runtime, now);
    return;
  }
  scheduler.store.saveRuntime(id, { ...runtime, queued: false });
}

/** Zapisuje uruchomienie w stanie i historii zadania; zwraca tekst wyniku i znacznik wyciszenia (`deliver=change` bez zmiany). */
function settle(run: Run, execution: Execution): { text: string; silent: boolean } {
  const { definition, scheduler, context, scheduled } = run;
  const runtime = scheduler.store.runtime(definition.id);
  const hash = definition.command === null ? null : createHash("sha256").update(execution.state + "\n" + execution.exit + "\n" + execution.body).digest("hex");
  const unchanged = scheduled && definition.deliver === "change" && hash !== null && hash === runtime.last_hash;
  const entry: RunEntry = { at: run.startedAt, trigger: scheduled ? "schedule" : "manual", state: execution.state, exit: execution.exit, duration_ms: execution.durationMs, work: context.call.id, output: execution.output };
  runtime.history = [...runtime.history, entry].slice(-scheduler.settings.historyKeep);
  runtime.last_run = entry.at;
  runtime.last_exit = entry.exit;
  if (hash !== null) runtime.last_hash = hash;
  runtime.running = null;
  scheduler.store.saveRuntime(definition.id, runtime);
  context.audit({ event: "cron_run", cron: definition.id, trigger: entry.trigger, state: entry.state, exit: entry.exit });
  requeue(run, runtime);
  return { text: resultText(definition, execution, scheduled ? "#" + runtime.run_count : "ręcznie", unchanged), silent: unchanged };
}

/** Wykonuje zadanie (polecenie albo komunikat), utrwala jego wynik i zwraca go jako wynik narzędzia; przerwanie wykonania również zapisuje stan zadania. */
async function perform(run: Run): Promise<ToolResult> {
  const { definition, scheduled } = run;
  let execution: Execution;
  try {
    execution = definition.command === null ? executeMessage(run, definition.message ?? "") : await executeCommand(run, definition.command);
  } catch (failure) {
    settle(run, { state: "stopped", exit: null, durationMs: 0, body: "", output: null });
    throw failure;
  }
  const settled = settle(run, execution);
  const data = { id: definition.id, trigger: scheduled ? "schedule" : "manual", state: execution.state, exit: execution.exit, duration_ms: execution.durationMs, output: execution.output };
  return { text: settled.text, isError: execution.state !== "ok" && execution.state !== "message", keep: "both", silent: settled.silent, data };
}

/** Uruchomienie ręczne: poza terminami, bez zużycia limitu `max_runs`, zawsze doręczane. */
async function runTask(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const id = String(input["id"]);
  const scheduler = schedulerFor(context);
  const definition = scheduler.store.load(id);
  const before = scheduler.store.runtime(id);
  if (scheduler.isRunning(before)) throw new ToolError("busy", "Zadanie " + id + " właśnie trwa (" + before.running + ").", "Wynik uruchomienia zostanie doręczony samoczynnie.");
  scheduler.store.saveRuntime(id, { ...before, running: context.call.id });
  return perform({ definition, scheduler, context, scheduled: false, startedAt: context.clock.now() });
}

/**
 * Termin zgłoszony przez zegar rdzenia. Uruchamia zadanie wyłącznie wtedy, gdy jego termin nadszedł, dlatego
 * wywołanie poza terminem niczego nie wykonuje; pominięcie nie daje zdarzenia.
 */
async function tickTask(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const id = String(input["id"]);
  const scheduler = schedulerFor(context);
  const definition = scheduler.store.find(id);
  if (definition === null) {
    scheduler.disarm(id);
    return { text: id + " usunięte, uruchomienie pominięte" };
  }
  const startedAt = context.clock.now();
  const decision = scheduler.decide(definition, scheduler.store.runtime(id), startedAt);
  if (!decision.launch) return { text: id + " pominięte: " + decision.reason, silent: true, data: { id, trigger: "schedule", state: "skipped", reason: decision.reason } };
  return perform({ definition, scheduler, context, scheduled: true, startedAt });
}

export { runTask, tickTask, checkCommand };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
