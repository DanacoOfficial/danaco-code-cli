// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Uruchomienie agenta w tle (launcher narzędzia Agent): waliduje parametry uruchomienia, limity sesji i serwera oraz rozłączność
// zakresów zapisu, tworzy wpis agenta z zadaniem w skrzynce i startuje proces w tle. Tryb FOLLOW
// czeka w jednym wywołaniu na koniec tury.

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
import { launchRunner } from "./runner.ts";
import { WORKING_STATES, countRunningOnServer, isoNow, makeDir, truncate } from "./store.ts";
import type { AgentRecord, AgentStore } from "./store.ts";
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

/** Czy dwie ścieżki nakładają się: równe albo jedna jest przodkiem drugiej. */
function overlap(a: string, b: string): boolean {
  const left = a.replace(/\/+$/, "");
  const right = b.replace(/\/+$/, "");
  return left === right || left.startsWith(right + "/") || right.startsWith(left + "/");
}

/** Rozwija początkowe `~` do katalogu domowego z przekazanego środowiska. */
function expandHome(path: string, env: EnvSource): string {
  if (path !== "~" && !path.startsWith("~/")) return path;
  return join(env["HOME"] ?? "", path.slice(1));
}

/** `write_scope` jako lista ścieżek bezwzględnych bez powtórzeń; zbyt ogólna ścieżka to błąd. */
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

/** Opis kolizji zakresu z zakresem pracującego agenta sesji albo `null`. */
function scopeCollision(scope: string[], agents: AgentRecord[]): string | null {
  for (const agent of agents) {
    if (!WORKING_STATES.includes(agent.state)) continue;
    for (const theirs of agent.writeScope) for (const mine of scope) if (overlap(mine, theirs))
      return mine + " overlaps " + theirs + " of agent #" + String(agent.number) + " (" + (agent.roleName || agent.type) + ")";
  }
  return null;
}

/** Parametry uruchomienia po walidacji. */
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
  cacheTtl?: string;
}

/** TTL cache z definicji agenta zastępuje wartość odziedziczoną po procesie wywołującym. */
function withAgentTtl(env: EnvSource, cacheTtl: string | undefined): EnvSource {
  const { [AGENT_TTL_VARIABLE]: _inherited, ...rest } = env;
  return cacheTtl === undefined ? rest : { ...rest, [AGENT_TTL_VARIABLE]: cacheTtl };
}

/** Waliduje pola wejścia `AgentStart` i uzupełnia wartości domyślne z ustawień. */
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

/** Sprawdza głębokość (agent w tle nie uruchamia agentów) i limity sesji oraz serwera. */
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

/** Nowy wpis agenta w stanie `starting`. */
function buildRecord(store: AgentStore, number: number, parameters: StartParameters, settings: AgentsSettings, nowMs: number): AgentRecord {
  const description = parameters.description.length > 0 ? parameters.description : parameters.task;
  return {
    number, id: randomUUID(), session: store.session, type: parameters.type, model: parameters.model,
    description: truncate(description, settings.GOAL_LIMIT), task: parameters.task, state: "starting",
    startedAt: isoNow(nowMs), endedAt: null, systemAccount: store.account, modelAccount: null,
    workingDirectory: parameters.directory, lastStep: "", result: "", error: "", turns: 0, runnerPid: null, processPid: null,
    role: parameters.role, roleName: parameters.role, effort: parameters.effort, maxTurns: parameters.maxTurns,
    budgetUsd: parameters.budgetUsd, writeScope: parameters.writeScope, worktree: parameters.worktree, totalCostUsd: 0,
    notify: parameters.notify, resumes: 0, cliSession: "", cliSessionCreated: false, channelKey: newId("ch").slice(-16), lastRequest: null,
  };
}

/** Sprawdza limity, zapisuje wpis agenta z zadaniem w skrzynce i uruchamia proces w tle; błąd startu usuwa wpis. */
function launch(runtime: AgentsRuntime, parameters: StartParameters, nowMs: number): AgentRecord {
  const { store, settings, env } = runtime;
  checkLimits(runtime, parameters, nowMs);
  makeDir(store.sessionDir());
  const number = (store.numbers().at(-1) ?? 0) + 1;
  const record = buildRecord(store, number, parameters, settings, nowMs);
  store.save(record);
  try {
    store.appendMessage(number, MAIN_AGENT, parameters.task, nowMs);
    const pid = launchRunner(store.agentDir(number), withAgentTtl(env, parameters.cacheTtl));
    const current = store.peek(number) ?? record;
    store.save({ ...current, runnerPid: current.runnerPid ?? pid });
  } catch (failure) {
    store.remove(number);
    throw new ToolError("internal", "Starting the background process failed (" + (failure instanceof Error ? failure.message : String(failure)) + ").");
  }
  return store.load(number, nowMs);
}

/** Czeka krótko, aż proces w tle przypisze konto modelu, żeby odpowiedź je zawierała. */
async function waitForModelAccount(store: AgentStore, number: number, settings: AgentsSettings, context: ToolContext): Promise<AgentRecord> {
  const deadline = context.clock.monotonicNow() + settings.START_WAIT_S * 1000;
  let record = store.load(number, context.clock.now());
  while (record.modelAccount === null && WORKING_STATES.includes(record.state) && context.clock.monotonicNow() < deadline) {
    await sleep(settings.START_POLL_MS, context.clock);
    record = store.load(number, context.clock.now());
  }
  return record;
}

/** Odnośniki wyniku uruchomienia: stan agenta i katalog agenta. */
function startLinks(store: AgentStore, number: number): ResultLink[] {
  return [
    { uri: URIS.status(number), description: "agent state", mime: "text/markdown", name: "agent #" + String(number) },
    directoryLink(store, number, "agent directory: wynik.txt after the agent finishes", "agent directory #" + String(number)),
  ];
}

/** Tryb FOLLOW: czeka krokami `AgentResult` do końca tury; anulowanie zatrzymuje agenta. */
async function follow(runtime: AgentsRuntime, record: AgentRecord, text: string, context: ToolContext): Promise<string> {
  for (;;) {
    if (context.signal.aborted) {
      await stopRecord(runtime, record.number, context);
      return text + "\n\nCall cancelled: agent #" + String(record.number) + " stopped.";
    }
    const final = await runResult(runtime, { number: record.number, wait_s: runtime.settings.FOLLOW_STEP_S }, context, runtime.settings.FOLLOW_STEP_S);
    if (!WORKING_STATES.includes(final.record.state)) return text + "\n\n--- result of agent #" + String(record.number) + " ---\n" + final.text;
  }
}

/** Wykonanie `AgentStart`. */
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
  if (settings.FOLLOW) text = await follow(runtime, record, text, context);
  return { view: agentView(record, settings, nowMs), data: { agent: record, links: startLinks(store, record.number) }, text };
}

export { EFFORTS, NOTIFY_VALUES, ROLES, expandHome, launch, normalizeScope, overlap, readParameters, runStart, scopeCollision, withAgentTtl };
export type { StartParameters };
