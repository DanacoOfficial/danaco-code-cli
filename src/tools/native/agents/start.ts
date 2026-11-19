// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { ToolError, defineTool } from "../core/index.ts";
import type { DeliveryMode, JsonSchemaObject, ToolContext, ToolResult } from "../core/index.ts";
import { AGENT_POOL, optionalService, requirePermission, runtimeOf, turnResult } from "./common.ts";
import type { TasksService } from "./common.ts";
import { money, oneLine, taskPrompt } from "./report.ts";
import { expectHandback } from "./review/handback.ts";
import type { AgentsSettings, RoleDefaults } from "./settings.ts";
import type { AgentRecord } from "./store.ts";
import { armOwnStop, enqueueTurn, runTurn } from "./turn.ts";
import type { AgentsRuntime } from "./turn.ts";
import { MAX_SCOPE_DIRS, normalizeScope, prepareWorkspace, scopeCollision } from "./workspace.ts";

const TYPES = ["ogolny", "orkiestrator", "planowanie", "rozpoznanie", "weryfikator", "wykonawca"] as const;
const ROLES = ["researcher", "executor", "controller", "debugger"] as const;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const NOTIFY = ["none", "finish", "error"] as const;

/** Tryb doręczania rdzenia dla wartości `notify` zgodnych z MCP. */
const NOTIFY_DELIVERY: Record<string, DeliveryMode> = { none: "none", finish: "all", error: "error" };

/** Wejście uruchomienia agenta; nazwy pól zgodne z MCP. */
interface StartInput extends Record<string, unknown> {
  task: string;
  description?: string;
  type?: string;
  role?: string;
  model?: string;
  effort?: string;
  directory?: string;
  max_turns?: number;
  budget_usd?: number;
  write_scope?: string[];
  worktree?: boolean;
  result_schema?: JsonSchemaObject;
  tasks?: string[];
  notify?: string;
}

/** Parametry uruchomienia po walidacji i zastosowaniu wartości roli. */
interface StartParameters {
  task: string;
  description: string;
  type: string;
  role: string;
  model: string;
  effort: string;
  directory: string;
  maxTurns: number;
  budgetUsd: number;
  writeScope: string[];
  worktree: boolean;
  worktreeExplicit: boolean;
  resultSchema: JsonSchemaObject | null;
  tasks: string[];
}

function checkedTask(input: StartInput, settings: AgentsSettings): string {
  const task = input.task.trim();
  if (task.length < settings.taskMinChars || task.length > settings.taskMaxChars)
    throw new ToolError("invalid_argument", "task: wymagane od " + String(settings.taskMinChars) + " do " + String(settings.taskMaxChars) + " znaków.", "Opisz cel, zakres, zakazy, ścieżki bezwzględne i oczekiwany wynik.");
  return task;
}

function checkedModel(input: StartInput, settings: AgentsSettings, defaults: RoleDefaults): string {
  const model = input.model ?? defaults.model ?? settings.defaultModel;
  if (model !== "" && settings.models.length > 0 && !settings.models.includes(model))
    throw new ToolError("invalid_argument", "model: wartość " + model + " jest niedostępna.", "Dostępne: " + settings.models.join(", ") + ".");
  return model;
}

/** Wartość z wywołania, a przy zerze albo braku wartość roli; zgodnie z MCP zero oznacza wartość roli, bez roli brak limitu. */
function orRole(given: number | undefined, fromRole: number | undefined): number {
  return given !== undefined && given > 0 ? given : (fromRole ?? 0);
}

/** Limit tur i budżet w granicach Operatora. */
function checkedLimits(input: StartInput, settings: AgentsSettings, defaults: RoleDefaults): Pick<StartParameters, "maxTurns" | "budgetUsd"> {
  const maxTurns = orRole(input.max_turns, defaults.maxTurns);
  const budgetUsd = Math.round(orRole(input.budget_usd, defaults.budgetUsd) * 100) / 100;
  if (maxTurns > settings.maxTurns) throw new ToolError("limit", "max_turns: najwyżej " + String(settings.maxTurns) + ".");
  if (budgetUsd > settings.maxBudgetUsd) throw new ToolError("limit", "budget_usd: najwyżej " + money(settings.maxBudgetUsd) + ".");
  return { maxTurns, budgetUsd };
}

/** Katalog roboczy, zakres zapisu i worktree; wartości domyślne z roli. */
function checkedPlace(input: StartInput, context: ToolContext, defaults: RoleDefaults): Pick<StartParameters, "directory" | "writeScope" | "worktree" | "worktreeExplicit"> {
  const directory = input.directory ?? context.cwd;
  if (!isAbsolute(directory)) throw new ToolError("invalid_argument", "directory: wymagana ścieżka bezwzględna.");
  const scope = input.write_scope ?? defaults.writeScope ?? [];
  const fromRole = defaults.worktree ?? false;
  return {
    directory: context.guard.check("read", directory),
    writeScope: normalizeScope(scope, directory),
    worktree: input.worktree ?? fromRole,
    worktreeExplicit: input.worktree === true,
  };
}

function readParameters(input: StartInput, runtime: AgentsRuntime): StartParameters {
  const { settings, context } = runtime;
  const task = checkedTask(input, settings);
  const role = input.role ?? "";
  const defaults = settings.roles[role] ?? {};
  const typeFromRole = defaults.type ?? settings.defaultType;
  const effortFromRole = defaults.effort ?? "";
  return {
    task,
    description: oneLine(input.description ?? task, settings.goalChars),
    type: input.type ?? typeFromRole,
    role,
    model: checkedModel(input, settings, defaults),
    effort: input.effort ?? effortFromRole,
    ...checkedPlace(input, context, defaults),
    ...checkedLimits(input, settings, defaults),
    resultSchema: input.result_schema ?? null,
    tasks: input.tasks ?? [],
  };
}

/** Sprawdza głębokość (agent w tle nie uruchamia agentów), limity sesji, budżet i rozłączność zakresów zapisu. */
function checkLimits(runtime: AgentsRuntime, parameters: StartParameters): void {
  const { store, settings, context } = runtime;
  if (context.env["DANACO_SUBAGENT"] === "1")
    throw new ToolError("permission_denied", "Agent w tle nie uruchamia kolejnych agentów w tle.", "Wykonaj pracę samodzielnie albo opisz potrzebę w wyniku.");
  const agents = store.all();
  const working = agents.filter((agent) => agent.state === "working");
  if (working.length >= settings.maxParallel)
    throw new ToolError("limit", "W sesji pracuje już " + String(working.length) + " agentów (limit " + String(settings.maxParallel) + ").", "Wynik każdego nadejdzie sam; zbędnego zatrzymuje AgentStop.");
  if (agents.length >= settings.totalLimit) throw new ToolError("limit", "Sesja osiągnęła limit " + String(settings.totalLimit) + " agentów.");
  const spent = agents.reduce((sum, agent) => sum + agent.costUsd, 0);
  if (settings.budgetTotalUsd > 0 && spent >= settings.budgetTotalUsd)
    throw new ToolError("budget", "Budżet agentów sesji jest wyczerpany (" + money(spent) + " z " + money(settings.budgetTotalUsd) + ").", "Budżet ustala Operator.");
  const collision = scopeCollision(parameters.writeScope, agents);
  if (collision !== null)
    throw new ToolError("scope_conflict", "write_scope " + collision.mine + " nakłada się na zakres " + collision.theirs + " pracującego agenta #" + String(collision.number) + ".", "Przydziel inny katalog albo uruchom agenta po zakończeniu tamtego.");
}

function newRecord(runtime: AgentsRuntime, number: number, parameters: StartParameters): AgentRecord {
  const now = runtime.context.clock.now();
  return {
    number,
    id: randomUUID(),
    type: parameters.type,
    role: parameters.role,
    model: parameters.model,
    effort: parameters.effort,
    description: parameters.description,
    task: parameters.task,
    state: "working",
    startedAt: now,
    endedAt: null,
    updatedAt: now,
    directory: parameters.directory,
    baseDirectory: parameters.directory,
    branch: "",
    baseCommit: "",
    writeScope: parameters.writeScope,
    maxTurns: parameters.maxTurns,
    budgetUsd: parameters.budgetUsd,
    costUsd: 0,
    turns: 0,
    runs: 0,
    steps: 0,
    lastStep: "",
    error: "",
    cliSession: "",
    works: [runtime.context.call.id],
    currentWork: runtime.context.call.id,
    host: process.pid,
    generation: 0,
    resultSchema: parameters.resultSchema,
    tasks: parameters.tasks,
    resultPath: runtime.store.resultPath(number),
  };
}

/** Przypisuje agentowi zadania listy sesji; brak usługi `tasks` daje notę zamiast błędu. */
async function assignTasks(context: ToolContext, record: AgentRecord): Promise<string> {
  if (record.tasks.length === 0) return "";
  const service = optionalService<TasksService>(context, "tasks");
  if (service === null) return "zadania nieprzypisane: brak usługi tasks";
  try {
    for (const taskId of record.tasks) await service.update({ taskId, owner: "agent-" + String(record.number), status: "in_progress" });
    return "zadania " + record.tasks.join(",") + " przypisane";
  } catch (failure) {
    return "zadania nieprzypisane: " + oneLine(failure instanceof Error ? failure.message : String(failure), 120);
  }
}

/** Rejestruje schemat wyniku dla AgentHandback; schemat odrzucony przez rejestr daje notę, a wynik sprawdza wtedy sama tura. */
function registerHandback(context: ToolContext, record: AgentRecord): string {
  if (record.resultSchema === null) return "";
  try {
    expectHandback(context, record.number, record.resultSchema);
    return "";
  } catch (failure) {
    return "zwrot wyniku przez AgentHandback niedostępny: " + oneLine(failure instanceof Error ? failure.message : String(failure), 120);
  }
}

/** Uruchomiony agent: wpis, noty przygotowania i obietnica końca pierwszej tury. */
interface LaunchedAgent {
  record: AgentRecord;
  note: string;
  turn: Promise<AgentRecord>;
}

/**
 * Waliduje wejście, rezerwuje numer i zakres zapisu, przygotowuje miejsce pracy i ustawia pierwszą
 * turę agenta w zadaniu bieżącego wywołania. Kontrola limitów i rezerwacja są jednym krokiem synchronicznym.
 */
async function launchAgent(context: ToolContext, input: StartInput, ownStop = false): Promise<LaunchedAgent> {
  const runtime = runtimeOf(context);
  const parameters = readParameters(input, runtime);
  await requirePermission(context, "exec", input, parameters.directory);
  checkLimits(runtime, parameters);
  const number = runtime.store.allocate();
  if (ownStop) armOwnStop(runtime.store, number);
  let record = newRecord(runtime, number, parameters);
  runtime.store.save(record);
  try {
    const workspace = await prepareWorkspace(context, runtime.store, number, parameters.directory, parameters.worktree, parameters.worktreeExplicit);
    record = { ...record, directory: workspace.directory, branch: workspace.branch, baseCommit: workspace.baseCommit };
    runtime.store.save(record);
    const notes = [workspace.note, await assignTasks(context, record), registerHandback(context, record)].filter((note) => note !== "");
    context.emit("#" + String(number) + " " + record.type + (record.model === "" ? "" : " " + record.model) + (record.branch === "" ? "" : " worktree=" + record.directory));
    return { record, note: notes.join("; "), turn: enqueueTurn(runtime.store, number, () => runTurn(runtime, number, taskPrompt(record))) };
  } catch (failure) {
    runtime.store.save({ ...record, state: "failed", error: failure instanceof Error ? failure.message : String(failure), currentWork: null, endedAt: context.clock.now() });
    throw failure;
  }
}

async function runStart(input: StartInput, context: ToolContext): Promise<ToolResult> {
  const launched = await launchAgent(context, input);
  const notify = input.notify ?? runtimeOf(context).settings.notify;
  context.delivery(NOTIFY_DELIVERY[notify] ?? "all");
  const record = await launched.turn;
  return turnResult(runtimeOf(context), record, launched.note);
}

const START_DESCRIPTION =
  "Uruchamia agenta w tle jako osobny proces Code CLI na koncie tej sesji; agent nie widzi rozmowy.\n\n" +
  "# Instrukcje\n" +
  "- task musi być samowystarczalne: cel, zakres, zakazy, ścieżki bezwzględne i oczekiwany wynik.\n" +
  "- Wywołanie wraca od razu z identyfikatorem zadania w tle; wynik tury agenta (stan, podsumowanie, zmiany, testy, pytania, koszt) nadchodzi sam po jej zakończeniu. Niczego nie odpytuj.\n" +
  "- Przed końcem tury agenta wskazuje work_id z potwierdzenia (AgentSend, AgentStop, AgentResult); numer #N podaje wynik i AgentList.\n" +
  "- Typy: ogolny (odczyt, zmiany, polecenia), rozpoznanie (odczyt bez zmian), wykonawca (wydzielona część zadania do końca), weryfikator (sprawdzenie bez zmian), orkiestrator (praca etapami), planowanie (plan bez zmian plików).\n" +
  "- role ustawia wartości domyślne typu i worktree; write_scope to jedyne katalogi zapisu agenta, rozłączne z zakresami pracujących agentów (kolizja jest odmową z numerem agenta); worktree daje osobne drzewo git na osobnej gałęzi.\n" +
  "- result_schema wymusza wynik w podanym schemacie JSON; wynik niezgodny wraca jako błąd z wykazem naruszeń.\n" +
  "- notify ogranicza samoczynne doręczenie wyniku: error doręcza tylko błąd, none niczego; wynik zawsze zostaje w pliku i w AgentResult.\n\n" +
  "NIE należy używać do krótkiego odczytu ani jednego polecenia; służą do tego Read i Bash. NIE należy używać do pracy wymagającej kontekstu rozmowy. Agent w tle nie uruchamia kolejnych agentów.\n\n" +
  "Przykład: task „Sprawdź testy w /ścieżka/projekt; nie zmieniaj plików; podaj listę nieprzechodzących”, type „rozpoznanie”.";

const agentStart = defineTool<StartInput>({
  name: "AgentStart",
  title: "Uruchomienie agenta w tle",
  description: START_DESCRIPTION,
  sideEffects: "exec",
  pool: AGENT_POOL,
  inputSchema: {
    type: "object",
    properties: {
      task: { type: "string", minLength: 1, description: "Pełne zadanie: cel, zakres, zakazy, ścieżki bezwzględne i oczekiwany wynik; długość w granicach Operatora (zmienne DANACO_TOOLS_AGENTS_TASK_MIN_CHARS i DANACO_TOOLS_AGENTS_TASK_MAX_CHARS, domyślnie od 20 do 100000 znaków), krótsze zadanie jest odrzucane. Domyślnie brak (wymagany)." },
      description: { type: "string", minLength: 1, maxLength: 120, description: "Krótki opis celu do wykazu agentów. Domyślnie początek task." },
      type: { type: "string", enum: TYPES, description: "Typ agenta i jego uprawnienia. Domyślnie typ z roli, bez roli typ domyślny konta." },
      notify: { type: "string", enum: NOTIFY, description: "Samoczynne doręczenie wyniku tury: finish (zawsze), error (tylko błąd) albo none. Domyślnie wartość Operatora (finish)." },
      role: { type: "string", enum: ROLES, description: "Rola ustawiająca wartości domyślne pozostałych pól. Domyślnie brak roli." },
      model: { type: "string", minLength: 1, maxLength: 200, description: "Model agenta: nazwa krótka albo pełny identyfikator z listy konta. Domyślnie model roli, bez roli model konta." },
      effort: { type: "string", enum: EFFORTS, description: "Wysiłek modelu: low, medium, high, xhigh albo max. Domyślnie wartość roli, bez roli wartość konta." },
      directory: { type: "string", minLength: 1, maxLength: 4096, description: "Katalog roboczy agenta jako ścieżka bezwzględna. Domyślnie katalog roboczy tej sesji." },
      max_turns: { type: "integer", minimum: 0, description: "Limit tur agenta łącznie ze wznowieniami. Domyślnie 0 (wartość roli, bez roli brak limitu)." },
      budget_usd: { type: "number", minimum: 0, description: "Budżet w USD łącznie ze wznowieniami; po przekroczeniu agent zostaje zatrzymany, a wynik częściowy doręczony. Domyślnie 0 (wartość roli, bez roli brak budżetu własnego)." },
      write_scope: { type: "array", items: { type: "string", minLength: 1 }, maxItems: MAX_SCOPE_DIRS, description: "Jedyne katalogi zapisu agenta, rozłączne z zakresami pracujących agentów. Domyślnie zakres roli, bez roli brak zakresu." },
      worktree: { type: "boolean", description: "Przydziela agentowi własny git worktree na osobnej gałęzi. Domyślnie wartość z roli (executor i debugger: true), bez roli false." },
      result_schema: { type: "object", description: "Schemat JSON wyniku wymagany od agenta; wynik jest sprawdzany przed doręczeniem. Domyślnie brak (wynik tekstowy)." },
      tasks: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 50, description: "Numery zadań listy sesji przekazanych agentowi; przypisanie i status ustawiane automatycznie. Domyślnie brak." },
    },
    required: ["task"],
    additionalProperties: false,
  },
  run: runStart,
});

export { EFFORTS, NOTIFY, ROLES, TYPES, agentStart, launchAgent };
export type { LaunchedAgent, StartInput };
