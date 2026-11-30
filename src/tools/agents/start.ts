// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: uruchamianie agenta w tle narzędziem AgentStart.
// Odpowiedzialność: moduł waliduje parametry uruchomienia, limity sesji i serwera oraz rozłączność
// zakresów zapisu, tworzy wpis agenta z zadaniem umieszczonym w skrzynce i uruchamia proces agenta w
// tle; tryb śledzenia oczekuje w jednym wywołaniu na koniec tury.
// Zależności: moduł korzysta z funkcji systemu plików i ścieżek, z generatora identyfikatorów i
// uśpienia, z typu źródła środowiska, z klucza czasu życia pamięci podręcznej, z typu błędu i typów
// narzędzia, z opisu agenta, funkcji pomocniczych i środowiska wykonania podsystemu, z uruchamiania
// procesu, magazynu stanu, widoków oraz z odczytu wyniku i procedury zatrzymania.

import { realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { newId, sleep } from "../../shared/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { AGENT_TTL_VARIABLE } from "../../cache/keys.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolResult } from "../tool.ts";
import { agentDescription, MAIN_AGENT } from "./describe.ts";
import { booleanArgument, choiceArgument, numberArgument, requirePermission, runtimeOf, textArgument } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { launchRunner, prepareRunner, spawnQueuedRunner } from "./runner.ts";
import { promoteQueued, queuePosition, remoteAdmission } from "./remote-queue.ts";
import { describeRemoteTarget } from "./remote.ts";
import { LIVE_STATES, WORKING_STATES, countRunningOnServer, isoNow, makeDir, truncate } from "./store.ts";
import type { AgentRecord, AgentStore, RemoteState } from "./store.ts";
import type { AgentsSettings } from "./config.ts";
import { URIS, agentView, directoryLink } from "./views.ts";
import type { ResultLink } from "./views.ts";
import { runResult } from "./result.ts";
import { stopRecord } from "./stop.ts";

/** Wartości pola `notify`. */
const NOTIFY_VALUES = ["none", "finish", "error"] as const;
/** Role zespołu z wartościami domyślnymi. */
const ROLES = ["researcher", "executor", "controller", "debugger"] as const;
/** Role, które domyślnie pracują we własnym drzewie roboczym. */
const WORKTREE_ROLES: readonly string[] = ["executor", "debugger"];
/** Poziomy wysiłku modelu. */
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/**
 * Sprawdza, czy dwie ścieżki nakładają się, to jest są równe albo jedna jest przodkiem drugiej.
 *
 * @param a Pierwsza ścieżka.
 * @param b Druga ścieżka.
 * @returns Wartość logiczna wskazująca, czy ścieżki nakładają się.
 */
function overlap(a: string, b: string): boolean {
  const left = a.replace(/\/+$/, "");
  const right = b.replace(/\/+$/, "");
  return left === right || left.startsWith(right + "/") || right.startsWith(left + "/");
}

/**
 * Rozwija początkowy znak katalogu domowego w ścieżce do katalogu domowego odczytanego z
 * przekazanego środowiska.
 *
 * @param path Ścieżka, która może zaczynać się od znaku katalogu domowego.
 * @param env Źródło zmiennych środowiskowych z katalogiem domowym.
 * @returns Ścieżka z rozwiniętym katalogiem domowym albo ścieżka niezmieniona.
 */
function expandHome(path: string, env: EnvSource): string {
  if (path !== "~" && !path.startsWith("~/")) return path;
  return join(env["HOME"] ?? "", path.slice(1));
}

/**
 * Normalizuje zakres zapisu do listy ścieżek bezwzględnych bez powtórzeń, rozwijając katalog domowy
 * i ścieżki względne oraz rozwiązując ścieżki rzeczywiste; ścieżka zbyt ogólna jest błędem.
 *
 * @param scope Wartość zakresu zapisu z wejścia.
 * @param cwd Katalog roboczy służący do rozwiązania ścieżek względnych.
 * @param settings Ustawienia podsystemu agentów z limitem liczby katalogów zakresu.
 * @param env Źródło zmiennych środowiskowych.
 * @returns Lista ścieżek bezwzględnych zakresu zapisu bez powtórzeń.
 * @throws Błąd niepoprawnego argumentu, gdy zakres nie jest listą niepustych ścieżek albo zawiera ścieżkę zbyt ogólną.
 */
function normalizeScope(scope: unknown, cwd: string, settings: AgentsSettings, env: EnvSource): string[] {
  if (scope === undefined || scope === null) return [];
  if (!Array.isArray(scope) || scope.length > settings.MAX_SCOPE_DIRS || !scope.every((item) => typeof item === "string" && item.trim().length > 0))
    throw new ToolError("invalid_argument", "Field write_scope must be a list of at most " + String(settings.MAX_SCOPE_DIRS) + " non-empty paths.");
  const out: string[] = [];
  for (const item of scope as string[]) {
    const expanded = expandHome(item.trim(), env);
    const absolute = isAbsolute(expanded) ? expanded : resolve(cwd, expanded);
    let real = absolute;
    try {
      real = realpathSync(absolute);
    } catch {
      real = resolve(absolute);
    }
    if ((real.match(/\//g) ?? []).length < 2)
      throw new ToolError("invalid_argument", "write_scope: path " + JSON.stringify(real) + " is too general (give a project directory or its part).");
    if (!out.includes(real)) out.push(real);
  }
  return out;
}

/**
 * Wyszukuje kolizję zakresu zapisu z zakresem pracującego agenta sesji i opisuje ją tekstem; brak
 * kolizji daje wartość pustą.
 *
 * @param scope Lista ścieżek zakresu zapisu nowego agenta.
 * @param agents Lista wpisów agentów sesji.
 * @returns Opis pierwszej kolizji albo wartość pusta, gdy kolizji nie ma.
 */
function scopeCollision(scope: string[], agents: AgentRecord[]): string | null {
  for (const agent of agents) {
    if (!LIVE_STATES.includes(agent.state)) continue;
    for (const theirs of agent.writeScope) for (const mine of scope) if (overlap(mine, theirs))
      return mine + " overlaps " + theirs + " of agent #" + String(agent.number) + " (" + (agent.roleName || agent.type) + ")";
  }
  return null;
}

/** Zweryfikowane parametry uruchomienia agenta w tle obejmujące zadanie, typ, rolę, model, zakres zapisu i limity. */
interface StartParameters {
  task: string;
  description: string;
  type: string;
  notify: string;
  role: string;
  model: string;
  effort: string;
  directory: string;
  maxTurns: number;
  budgetUsd: number;
  writeScope: string[];
  worktree: boolean;
  remote?: boolean;
  cacheTtl?: string;
}

/**
 * Ustala środowisko z czasem życia pamięci podręcznej z definicji agenta, zastępując wartość
 * odziedziczoną po procesie wywołującym albo usuwając ją, gdy definicja nie podaje wartości.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param cacheTtl Czas życia pamięci podręcznej z definicji agenta albo wartość niezdefiniowana.
 * @returns Środowisko z ustawionym albo usuniętym czasem życia pamięci podręcznej.
 */
function withAgentTtl(env: EnvSource, cacheTtl: string | undefined): EnvSource {
  const { [AGENT_TTL_VARIABLE]: _inherited, ...rest } = env;
  return cacheTtl === undefined ? rest : { ...rest, [AGENT_TTL_VARIABLE]: cacheTtl };
}

/**
 * Waliduje pola wejścia narzędzia AgentStart i uzupełnia wartości domyślne z ustawień, zwracając
 * zweryfikowane parametry uruchomienia.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param context Kontekst wywołania narzędzia z katalogiem roboczym i środowiskiem.
 * @param settings Ustawienia podsystemu agentów.
 * @returns Zweryfikowane parametry uruchomienia.
 * @throws Błąd niepoprawnego argumentu, gdy pola wejścia nie spełniają ograniczeń.
 */
function readParameters(input: Record<string, unknown>, context: ToolContext, settings: AgentsSettings): StartParameters {
  const task = textArgument(input, "task", true, settings.TASK_MIN_CHARS, settings.TASK_MAX_CHARS);
  const notify = choiceArgument(input, "notify", NOTIFY_VALUES, settings.NOTIFY_DEFAULT);
  const type = choiceArgument(input, "type", settings.TYPES, settings.DEFAULT_TYPE);
  const description = textArgument(input, "description", false, 1, settings.DESCRIPTION_MAX_CHARS);
  const model = textArgument(input, "model", false, 1, settings.MODEL_MAX_CHARS) || settings.DEFAULT_MODEL;
  if (model.length > 0 && settings.MODELS.length > 0 && !settings.MODELS.includes(model))
    throw new ToolError("invalid_argument", "Model " + JSON.stringify(model) + " is not allowed; available: " + settings.MODELS.join(", ") + ".");
  const directory = textArgument(input, "directory", false, 1, settings.DIRECTORY_MAX_CHARS) || context.cwd;
  const role = choiceArgument(input, "role", ROLES, "");
  const effort = choiceArgument(input, "effort", EFFORTS, "");
  const maxTurns = numberArgument(input, "max_turns", 0, 0, settings.MAX_TURNS);
  const budgetUsd = Math.round(numberArgument(input, "budget_usd", 0, 0, settings.MAX_BUDGET_USD, false) * 100) / 100;
  const writeScope = normalizeScope(input["write_scope"], directory, settings, context.env);
  const worktree = booleanArgument(input, "worktree", null) ?? WORKTREE_ROLES.includes(role);
  return { task, description, type, notify, role, model, effort, directory, maxTurns, budgetUsd, writeScope, worktree };
}

/**
 * Sprawdza głębokość zagnieżdżenia, w której proces agenta w tle nie uruchamia dalszych agentów,
 * oraz limity współbieżności sesji, rozłączność zakresów zapisu i limit łączny serwera.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param parameters Zweryfikowane parametry uruchomienia.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Wartość pusta po pomyślnym sprawdzeniu limitów.
 * @throws Błąd uprawnienia albo błąd limitu, gdy uruchomienie narusza głębokość, współbieżność, rozłączność zakresów albo limit serwera.
 */
function checkLimits(runtime: AgentsRuntime, parameters: StartParameters, nowMs: number): void {
  const { store, settings, env } = runtime;
  if (env["DANACO_SUBAGENT"] === "1")
    throw new ToolError("permission", "A background agent does not start further background agents (allowed depth: 1).", "Do the work yourself or describe the need in the report.");
  const agents = store.all(nowMs);
  const working = agents.filter((agent) => WORKING_STATES.includes(agent.state));
  if (working.length >= settings.RUNNING_LIMIT)
    throw new ToolError("limit", "Limit of " + String(settings.RUNNING_LIMIT) + " concurrently working agents in this session.", "Wait for a result (AgentResult) or stop one (AgentStop).");
  const collision = scopeCollision(parameters.writeScope, agents);
  if (collision !== null)
    throw new ToolError("limit", "write_scope overlaps the scope of a working agent (" + collision + ").", "Agents of one session write in disjoint directories: assign another directory or wait for that agent.");
  const onServer = countRunningOnServer(settings, store.account, nowMs);
  if (onServer >= settings.TOTAL_LIMIT)
    throw new ToolError("limit", String(onServer) + " background agents are already running on the server (total limit " + String(settings.TOTAL_LIMIT) + ").", "Wait for one to finish (AgentResult) or stop one (AgentStop).");
}

/**
 * Tworzy nowy wpis agenta w stanie rozpoczynania na podstawie numeru i parametrów uruchomienia.
 *
 * @param store Magazyn stanu agentów sesji.
 * @param number Numer nowego agenta.
 * @param parameters Zweryfikowane parametry uruchomienia.
 * @param settings Ustawienia podsystemu agentów.
 * @param nowMs Bieżący czas w milisekundach.
 * @param queued Wartość prawdziwa, gdy agent zdalny trafia do kolejki oczekujących zamiast startować od razu.
 * @param target Etykieta celu zdalnego zapisywana w stanie zdalnym agenta zdalnego.
 * @returns Nowy wpis agenta w stanie rozpoczynania albo oczekiwania w kolejce.
 */
function buildRecord(store: AgentStore, number: number, parameters: StartParameters, settings: AgentsSettings, nowMs: number, queued = false, target = ""): AgentRecord {
  const description = parameters.description.length > 0 ? parameters.description : parameters.task;
  const remoteState: RemoteState | undefined = parameters.remote === true
    ? { target, stage: queued ? "queued" : "connecting", binaryPath: "", reconnects: 0, lastError: "", updatedAt: isoNow(nowMs) }
    : undefined;
  return {
    ...(remoteState !== undefined ? { remoteState } : {}),
    number, id: randomUUID(), session: store.session, type: parameters.type, model: parameters.model,
    description: truncate(description, settings.GOAL_LIMIT), task: parameters.task, state: queued ? "queued" : "starting",
    startedAt: isoNow(nowMs), endedAt: null, systemAccount: store.account, modelAccount: null,
    workingDirectory: parameters.directory, lastStep: "", result: "", error: "", turns: 0, runnerPid: null, processPid: null,
    role: parameters.role, roleName: parameters.role, effort: parameters.effort, maxTurns: parameters.maxTurns,
    budgetUsd: parameters.budgetUsd, writeScope: parameters.writeScope, worktree: parameters.worktree, remote: parameters.remote === true, totalCostUsd: 0,
    notify: parameters.notify, resumes: 0, cliSession: "", cliSessionCreated: false, channelKey: newId("ch").slice(-16), lastRequest: null,
  };
}

/**
 * Sprawdza limity, zapisuje wpis agenta z zadaniem umieszczonym w skrzynce i uruchamia proces agenta
 * w tle; niepowodzenie uruchomienia usuwa wpis agenta.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param parameters Zweryfikowane parametry uruchomienia.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Wpis uruchomionego agenta.
 * @throws Błąd limitu albo błąd wewnętrzny, gdy limity nie pozwalają na uruchomienie albo proces w tle nie wystartuje.
 */
function launch(runtime: AgentsRuntime, parameters: StartParameters, nowMs: number): AgentRecord {
  const { store, settings, env } = runtime;
  promoteQueued(store, settings, nowMs, spawnQueuedRunner);
  checkLimits(runtime, parameters, nowMs);
  const admission = parameters.remote === true ? remoteAdmission(store.all(nowMs), settings) : { decision: "start" as const };
  if (admission.decision === "reject")
    throw new ToolError("limit", admission.message ?? "Remote agent limit reached.", "Wait for a remote agent to finish (AgentResult) or stop one (AgentStop), or raise the matching DANACO_TOOLS_AGENTS_REMOTE limit.");
  const queued = admission.decision === "queue";
  makeDir(store.sessionDir());
  const number = (store.numbers().at(-1) ?? 0) + 1;
  const record = buildRecord(store, number, parameters, settings, nowMs, queued, parameters.remote === true ? describeRemoteTarget(env) : "");
  store.save(record);
  try {
    store.appendMessage(number, MAIN_AGENT, parameters.task, nowMs);
    if (queued) {
      prepareRunner(store.agentDir(number), withAgentTtl(env, parameters.cacheTtl), true);
    } else {
      const pid = launchRunner(store.agentDir(number), withAgentTtl(env, parameters.cacheTtl), record.remote === true);
      const current = store.peek(number) ?? record;
      store.save({ ...current, runnerPid: current.runnerPid ?? pid });
    }
  } catch (failure) {
    store.remove(number);
    throw new ToolError("internal", "Starting the background process failed (" + (failure instanceof Error ? failure.message : String(failure)) + ").");
  }
  return store.load(number, nowMs);
}

/**
 * Oczekuje krótko, aż proces agenta w tle przypisze konto modelu, aby odpowiedź narzędzia je
 * zawierała.
 *
 * @param store Magazyn stanu agentów sesji.
 * @param number Numer agenta w bieżącej sesji.
 * @param settings Ustawienia podsystemu agentów z czasem i odstępem oczekiwania.
 * @param context Kontekst wywołania narzędzia z zegarem.
 * @returns Wpis agenta po oczekiwaniu na konto modelu.
 */
async function waitForModelAccount(store: AgentStore, number: number, settings: AgentsSettings, context: ToolContext): Promise<AgentRecord> {
  const deadline = context.clock.monotonicNow() + settings.START_WAIT_S * 1000;
  let record = store.load(number, context.clock.now());
  while (record.modelAccount === null && WORKING_STATES.includes(record.state) && context.clock.monotonicNow() < deadline) {
    await sleep(settings.START_POLL_MS, context.clock);
    record = store.load(number, context.clock.now());
  }
  return record;
}

/**
 * Buduje odnośniki wyniku uruchomienia: stan agenta oraz katalog agenta.
 *
 * @param store Magazyn stanu agentów sesji.
 * @param number Numer agenta w bieżącej sesji.
 * @returns Lista odnośników wyniku uruchomienia.
 */
function startLinks(store: AgentStore, number: number): ResultLink[] {
  return [
    { uri: URIS.status(number), description: "agent state", mime: "text/markdown", name: "agent #" + String(number) },
    directoryLink(store, number, "agent directory: wynik.txt after the agent finishes", "agent directory #" + String(number)),
  ];
}

/**
 * Realizuje tryb śledzenia: odczytuje wynik agenta krokami aż do końca tury i dołącza go do opisu;
 * anulowanie przez sygnał zatrzymuje agenta.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param record Wpis uruchomionego agenta.
 * @param text Początkowy opis tekstowy agenta.
 * @param context Kontekst wywołania narzędzia z sygnałem anulowania.
 * @returns Opis tekstowy uzupełniony o wynik końcowy albo informację o zatrzymaniu.
 */
async function follow(runtime: AgentsRuntime, record: AgentRecord, text: string, context: ToolContext): Promise<string> {
  for (;;) {
    if (context.signal.aborted) {
      await stopRecord(runtime, record.number, context);
      return text + "\n\nCall cancelled: agent #" + String(record.number) + " stopped.";
    }
    const final = await runResult(runtime, { number: record.number, wait_s: runtime.settings.FOLLOW_STEP_S }, context, runtime.settings.FOLLOW_STEP_S);
    if (!LIVE_STATES.includes(final.record.state)) return text + "\n\n--- result of agent #" + String(record.number) + " ---\n" + final.text;
  }
}

/**
 * Wykonuje narzędzie AgentStart: waliduje parametry, sprawdza uprawnienie uruchomienia w katalogu
 * docelowym, uruchamia agenta, oczekuje na przypisanie konta modelu i zwraca wynik z widokiem, danymi
 * strukturalnymi oraz opisem tekstowym; przy włączonym trybie śledzenia oczekuje na koniec tury.
 *
 * @param input Obiekt wejścia narzędzia z parametrami uruchomienia.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik narzędzia z widokiem agenta, danymi strukturalnymi i opisem tekstowym.
 * @throws Błąd uprawnienia, błąd niepoprawnego argumentu albo błąd limitu zgodnie z walidacją i kontrolą uruchomienia.
 */
async function runStart(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const { settings, store } = runtime;
  const parameters = readParameters(input, context, settings);
  await requirePermission(context, "AgentStart", "exec", input, parameters.directory);
  const started = launch(runtime, parameters, context.clock.now());
  const record = await waitForModelAccount(store, started.number, settings, context);
  const nowMs = context.clock.now();
  let text = agentDescription(record, store, settings, nowMs, { withResult: false, withTask: true });
  if (WORKING_STATES.includes(record.state)) text += "\nWork runs in the background; result: AgentResult, further order: AgentSend.";
  else if (record.state === "queued")
    text += "\nThe remote agent waits in the queue at position " + String(queuePosition(store.all(nowMs), record.number)) + " and starts when a remote slot frees; result: AgentResult, cancel: AgentStop.";
  if (settings.FOLLOW) text = await follow(runtime, record, text, context);
  return { view: agentView(record, settings, nowMs), data: { agent: record, links: startLinks(store, record.number) }, text };
}

export { EFFORTS, NOTIFY_VALUES, ROLES, expandHome, launch, normalizeScope, overlap, readParameters, runStart, scopeCollision, withAgentTtl };
export type { StartParameters };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
