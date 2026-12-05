// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/agents/control.ts
// Responsibility:   moduł definiuje narzędzie AgentControl, które wykonuje czasowniki sterujące (logs, attach, stop, kill, respawn, rm) na agentach w tle bieżącej sesji, wsadowo na liście celów i pod kontrolą uprawnień; operacje na procesach dostarczane są jako zależności wymienne, aby logika poddawała się sprawdzeniu bez uruchamiania procesów.
// Dependencies:     moduł korzysta z funkcji odczytu pliku i łączenia ścieżek, z typu zegara i źródła środowiska, z konstruktorów widoków, z typu błędu i typów narzędzia, z funkcji pomocniczych i środowiska wykonania podsystemu, z magazynu stanu, z uruchamiania i zatrzymania procesu oraz z czasowników sterujących i ich typów.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { cards, viewModel, withId } from "../../view/index.ts";
import type { Card, KeyValueEntry, Severity, ViewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { SideEffects, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { flatSchema, requirePermission, runtimeOf } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import type { AgentsSettings } from "./config.ts";
import { FILES, FINAL_STATES, QUEUED_STATES, WORKING_STATES, isoNow, processAlive } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import { launchRunner, stopAgent, terminateRunner } from "./runner.ts";
import { DAEMON_VERBS, DEFAULT_VERB_LIMITS, executeVerbRequest, normalizeVerbRequest } from "../../agents/daemon-verbs.ts";
import type { VerbBackend, VerbSignal, VerbTarget } from "../../agents/daemon-verbs.ts";
import type { DaemonVerb } from "../../agents/shared-types.ts";

/** Czasowniki sterujące o charakterze wyłącznie odczytu. */
const READ_VERBS: readonly DaemonVerb[] = ["logs", "attach"];

/** Zależności wymienne operacji na procesach: uruchomienie, sygnał do grupy procesu i zatrzymanie. */
interface ControlDeps {
  launch: (directory: string, env: EnvSource, remote?: boolean) => number;
  killGroup: (pid: number, signal: VerbSignal) => void;
  stop: (runtime: AgentsRuntime, record: AgentRecord, clock: Clock) => Promise<void>;
}

/**
 * Wysyła sygnał do grupy procesu o podanym identyfikatorze; przy niepowodzeniu wysyłki do grupy
 * próbuje wysłać sygnał do pojedynczego procesu. Martwy proces jest pomijany.
 *
 * @param pid Identyfikator procesu.
 * @param signal Sygnał do wysłania.
 * @returns Wartość pusta po próbie wysłania sygnału.
 */
function killGroup(pid: number, signal: VerbSignal): void {
  const nodeSignal = signal === "KILL" ? "SIGKILL" : "SIG" + signal;
  if (!processAlive(pid)) return;
  try {
    process.kill(-pid, nodeSignal as NodeJS.Signals);
  } catch {
    try {
      process.kill(pid, nodeSignal as NodeJS.Signals);
    } catch {
      return;
    }
  }
}

/** Rzeczywiste zależności operacji na procesach wiążące uruchomienie, sygnał do grupy i zatrzymanie. */
const REAL_DEPS: ControlDeps = {
  launch: launchRunner,
  killGroup,
  stop: (runtime, record, clock) => stopAgent(runtime.store, record, runtime.settings, clock),
};

/**
 * Odczytuje końcowe wiersze pliku tekstowego; brak pliku albo błąd odczytu daje listę pustą.
 *
 * @param path Ścieżka pliku.
 * @param lines Liczba końcowych wierszy do zwrócenia.
 * @returns Lista końcowych wierszy pliku albo lista pusta.
 */
function tailFile(path: string, lines: number): string[] {
  try {
    const parts = readFileSync(path, "utf8").split("\n");
    if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
    return parts.slice(-lines);
  } catch {
    return [];
  }
}

/**
 * Rozwiązuje token celu na opis celu czasownika: sprawdza, czy token jest poprawnym numerem agenta
 * istniejącego w sesji, i ustala, czy proces agenta pracuje oraz czy agent jest w stanie końcowym.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param token Token celu z wejścia.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Opis celu czasownika albo wartość niezdefiniowana, gdy token nie wskazuje istniejącego agenta.
 */
function targetOf(runtime: AgentsRuntime, token: string, nowMs: number): VerbTarget | undefined {
  const number = Number.parseInt(token, 10);
  if (!Number.isInteger(number) || number <= 0 || String(number) !== token) return undefined;
  const record = runtime.store.peek(number);
  if (record === null) return undefined;
  const running = WORKING_STATES.includes(record.state) && processAlive(record.runnerPid);
  return { token, name: "agent-" + String(number), number, running, final: FINAL_STATES.includes(record.state) || (!running && !QUEUED_STATES.includes(record.state)) };
}

/**
 * Ponownie uruchamia agenta: usuwa znacznik zatrzymania, startuje nowy proces i zapisuje wpis w
 * stanie pracy z podniesionym licznikiem wznowień.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param target Opis celu czasownika.
 * @param deps Zależności operacji na procesach.
 * @param clock Zegar dostarczający czas bieżący.
 * @returns Opis tekstowy ponownego uruchomienia z identyfikatorem nowego procesu.
 */
async function respawn(runtime: AgentsRuntime, target: VerbTarget, deps: ControlDeps, clock: Clock): Promise<string> {
  const number = target.number ?? 0;
  const record = runtime.store.load(number, clock.now());
  runtime.store.removeMarker(number, FILES.stopMarker);
  const pid = deps.launch(runtime.store.agentDir(number), runtime.env, record.remote === true);
  runtime.store.save({ ...record, runnerPid: pid, state: "working", endedAt: null, resumes: record.resumes + 1 });
  return "respawned as pid " + String(pid);
}

/**
 * Wymusza zakończenie agenta: wysyła sygnał do grupy procesu agenta i zapisuje wpis w stanie
 * zatrzymania.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param target Opis celu czasownika.
 * @param signal Sygnał do wysłania.
 * @param deps Zależności operacji na procesach.
 * @param clock Zegar dostarczający czas bieżący.
 * @returns Wartość pusta po zakończeniu agenta.
 */
async function killTarget(runtime: AgentsRuntime, target: VerbTarget, signal: VerbSignal, deps: ControlDeps, clock: Clock): Promise<void> {
  const number = target.number ?? 0;
  const record = runtime.store.load(number, clock.now());
  deps.killGroup(record.runnerPid ?? 0, signal);
  runtime.store.save({ ...record, state: "stopped", endedAt: record.endedAt ?? isoNow(clock.now()) });
}

/**
 * Buduje migawkę stanu agenta dla czasownika dołączenia: stan, ostatni krok oraz obecność pliku
 * wyniku.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param target Opis celu czasownika.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Opis tekstowy migawki stanu agenta.
 */
function attachSnapshot(runtime: AgentsRuntime, target: VerbTarget, nowMs: number): string {
  const record = runtime.store.load(target.number ?? 0, nowMs);
  const result = runtime.store.hasResultFile(target.number ?? 0) ? "yes" : "no";
  return "state=" + record.state + " · last step: " + (record.lastStep || "-") + " · result file: " + result;
}

/**
 * Buduje warstwę wykonawczą czasowników sterujących opartą na magazynie stanu i procesie agenta.
 * Operacje na procesach pochodzą z zależności wymiennych, co pozwala sprawdzać logikę bez
 * uruchamiania procesów.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param clock Zegar dostarczający czas bieżący.
 * @param deps Zależności operacji na procesach; domyślnie zależności rzeczywiste.
 * @returns Warstwa wykonawcza czasowników sterujących.
 */
function agentVerbBackend(runtime: AgentsRuntime, clock: Clock, deps: ControlDeps = REAL_DEPS): VerbBackend {
  return {
    resolve: (token) => targetOf(runtime, token, clock.now()),
    logs: async (target, tailLines) => {
      const dir = runtime.store.agentDir(target.number ?? 0);
      const log = tailFile(join(dir, FILES.runnerLog), tailLines);
      return log.length > 0 ? log : tailFile(runtime.store.resultPath(target.number ?? 0), tailLines);
    },
    attach: async (target) => attachSnapshot(runtime, target, clock.now()),
    stop: async (target) => deps.stop(runtime, runtime.store.load(target.number ?? 0, clock.now()), clock),
    kill: (target, signal) => killTarget(runtime, target, signal, deps, clock),
    respawn: (target) => respawn(runtime, target, deps, clock),
    rm: async (target) => runtime.store.remove(target.number ?? 0),
  };
}

/**
 * Ustala rodzaj efektów ubocznych czasownika: odczyt dla czasowników odczytu, zapis dla pozostałych.
 *
 * @param verb Czasownik sterujący.
 * @returns Rodzaj efektów ubocznych czasownika.
 */
function effectsFor(verb: DaemonVerb): SideEffects {
  return READ_VERBS.includes(verb) ? "read" : "write";
}

/**
 * Odwzorowuje powodzenie wykonania na wagę prezentacyjną karty.
 *
 * @param ok Wartość logiczna powodzenia wykonania.
 * @returns Waga prezentacyjna: powodzenie albo ostrzeżenie.
 */
function severityOf(ok: boolean): Severity {
  return ok ? "success" : "warning";
}

/**
 * Buduje model widoku wyniku sterowania z kartami wykonań czasownika na poszczególnych celach.
 *
 * @param verb Czasownik sterujący.
 * @param executions Lista wykonań z celem, powodzeniem, opisem i opcjonalnymi wierszami treści.
 * @returns Model widoku wyniku sterowania.
 */
function controlView(verb: DaemonVerb, executions: { target: string; ok: boolean; detail: string; lines?: string[] }[]): ViewModel {
  const items: Card[] = executions.map((execution) => {
    const fields: KeyValueEntry[] = [{ key: "result", value: execution.detail, severity: severityOf(execution.ok) }];
    const body = execution.lines !== undefined && execution.lines.length > 0 ? execution.lines.join("\n") : undefined;
    const card: Card = { title: verb + " " + execution.target, id: "control-" + execution.target, severity: severityOf(execution.ok), fields };
    return body === undefined ? card : { ...card, body };
  });
  return viewModel(withId(cards(items), "agents-control"));
}

/**
 * Wykonuje narzędzie AgentControl: normalizuje żądanie czasownika, sprawdza uprawnienie właściwe
 * rodzajowi efektów, wykonuje czasownik wsadowo na celach i zwraca wynik z widokiem, danymi
 * strukturalnymi oraz opisem tekstowym.
 *
 * @param input Obiekt wejścia narzędzia z czasownikiem, celami i parametrami.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik narzędzia z widokiem wyniku sterowania; wsadowe niepowodzenie wszystkich celów oznaczane jest jako błąd.
 * @throws Błąd walidacji żądania albo błąd uprawnienia zgodnie z kontrolą wejścia i uprawnień.
 */
async function runControl(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const normalized = normalizeVerbRequest(input);
  if (!normalized.ok) throw new ToolError(normalized.error.code, normalized.error.message, "See the AgentControl schema for allowed verbs, targets and signals.");
  const request = normalized.value;
  const runtime = runtimeOf(context);
  await requirePermission(context, "AgentControl", effectsFor(request.verb), input, runtime.store.sessionDir());
  const backend = agentVerbBackend(runtime, context.clock);
  const batch = await executeVerbRequest(request, backend);
  const text = request.verb + ": " + String(batch.okCount) + " ok, " + String(batch.failCount) + " failed";
  const result: ToolResult = { view: controlView(request.verb, batch.executions), data: { batch }, text };
  if (batch.okCount === 0 && batch.failCount > 0) result.isError = true;
  return result;
}

/**
 * Buduje definicję narzędzia AgentControl wraz z opisem i schematem wejścia; limity żądania
 * obejmujące liczbę celów i liczbę wierszy dziennika pochodzą z domyślnych limitów czasowników.
 *
 * @param _settings Ustawienia podsystemu agentów; nieużywane w budowie definicji.
 * @returns Definicja narzędzia AgentControl.
 */
function agentControlTool(_settings: AgentsSettings): ToolDefinition {
  return {
    name: "AgentControl",
    title: "Control background agents",
    description: "Runs a daemon verb on background agents of this session, in one batched call over many targets.\n\n# Instructions\n- `verb` is one of: logs, attach, stop, kill, respawn, rm.\n- `targets` lists agent numbers; stop and kill accept many at once.\n- `rm` removes a finished agent entry; stop or kill a running agent first.\n\nDo NOT use it to read one agent result; `AgentResult` serves that.\n\nExample: verb \"stop\", targets [3, 4].",
    inputSchema: flatSchema(
      {
        verb: { type: "string", enum: [...DAEMON_VERBS], description: "Daemon verb: logs, attach, stop, kill, respawn or rm. Default: none (required)." },
        targets: { type: "array", items: { type: ["integer", "string"] }, description: "Agent numbers of this session; many targets run in one batch, at most " + String(DEFAULT_VERB_LIMITS.maxTargets) + ". Default: none (required)." },
        tailLines: { type: "integer", minimum: 1, maximum: DEFAULT_VERB_LIMITS.maxTailLines, description: "For logs: number of trailing log lines. Default: " + String(DEFAULT_VERB_LIMITS.defaultTailLines) + "." },
        signal: { type: "string", enum: ["TERM", "INT", "HUP", "KILL"], description: "Signal for stop and kill. Default: TERM for stop, KILL for kill." },
      },
      ["verb", "targets"],
    ),
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: runControl,
  };
}

export { REAL_DEPS, agentControlTool, agentVerbBackend, controlView, killGroup, runControl, tailFile, targetOf };
export type { ControlDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
