// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/services.ts
// Responsibility:   Moduł services.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { agentsService } from "./agents/index.ts";
import type { AgentView, StartInput } from "./agents/index.ts";
import type { AgentRequest, AgentSnapshot, AgentState } from "./agents/orchestration/index.ts";
import type { AgentRecord, PanelOutcome, PanelRequest } from "./agents/review/index.ts";
import { ToolError, contextual, validateCall } from "./core/index.ts";
import type { ContextualService, DeliveryChannel, DeliveryEvent, PermissionDecision, PermissionRequest, SideEffects, ToolContext, ToolRegistry } from "./core/index.ts";
import { filesApi } from "./files/index.ts";
import { service as gitService } from "./git/index.ts";
import { api as lspApi } from "./lsp/index.ts";
import type { LanguageProblem, LanguageRenameRequest, LanguageRenameResult } from "./lsp/code/index.ts";
import { programsCards } from "./programs/index.ts";
import type { SyntaxProblem } from "./safety/index.ts";
import type { MediaAdvisor } from "./session/attach/index.ts";
import { CheckpointStore, capturePoint, currentTurn } from "./session/checkpoint/index.ts";
import { sessionBudget } from "./session/operator/index.ts";
import { createWorkspaceAccess } from "./session/workspace/index.ts";
import type { WorkspaceCheckpoints, WorkspaceSearch } from "./session/workspace/index.ts";
import type { AgentInfo, EvidenceItem, Status } from "./tasks/index.ts";
import { createTasksService } from "./tasks/index.ts";
import type { TaskCard, TaskChange, TaskPriority } from "./tasks/dispatch/index.ts";
import { reviewCommand, sessionsService } from "./terminal/index.ts";
import { verifyService } from "./verify/index.ts";

/** Ile sekund kontrola po zapisie pliku czeka na diagnostykę serwera języka. */
const WRITE_DIAGNOSTICS_TIMEOUT_S = 5;
/** Stała dotyczy: granice wyszukiwania SessionWorkspace: liczba plików korzenia, rozmiar pliku, długość wiersza i wzorca. */
const SEARCH_FILES_MAX = 20_000;
const SEARCH_FILE_BYTES = 1_048_576;
const SEARCH_LINE_CHARS = 2000;
const SEARCH_PATTERN_CHARS = 500;
/** Stała dotyczy: polecenie MediaRead według kategorii załącznika. */
const MEDIA_COMMANDS: Readonly<Record<string, string | undefined>> = { image: "image", audio: "audio", video: "video" };
const PORT_STATES: Readonly<Record<string, AgentState>> = { working: "running", finished: "done", failed: "error", stopped: "stopped" };
const SEVERITIES: Readonly<Record<string, NonNullable<LanguageProblem["severity"]>>> = { error: "error", warning: "warning", info: "information", hint: "hint" };

/** Typ dotyczy: stan agenta w postaci wspólnej dla programów `agents`, `tasks` i `session`. */
interface AgentCard extends AgentSnapshot {
  type: string;
  model: string;
  task: string;
}

type AgentListener = (snapshot: AgentSnapshot) => void;

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function agentCard(view: AgentView): AgentCard {
  return {
    number: view.number,
    state: PORT_STATES[view.state] ?? "lost",
    description: view.description,
    cost_usd: view.costUsd,
    turns: view.turns,
    result: view.resultPath === "" ? "" : readText(view.resultPath),
    result_path: view.resultPath,
    write_scope: [...view.writeScope],
    type: view.type,
    model: view.model,
    task: view.description,
  };
}

/** Odbiorca wstępny zdarzeń: `true` oznacza zdarzenie przejęte, którego nie przekazuje się do Code CLI. */
type EventFilter = (event: DeliveryEvent) => boolean;

/**
 * Kanał pośredni między wykonawcą a Code CLI: przekazuje zdarzenia dalej (do podłączenia kanału
 * trzyma je w pamięci); zdarzenia przejęte przez odbiorcę wstępnego nie trafiają do agenta głównego.
 */
class RelayChannel implements DeliveryChannel {
  readonly #pending: DeliveryEvent[] = [];
  readonly #filters: EventFilter[] = [];
  #target: DeliveryChannel | null;

  constructor(target: DeliveryChannel | null) {
    this.#target = target;
  }

  attach(target: DeliveryChannel): void {
    this.#target = target;
    for (const event of this.#pending.splice(0)) target.deliver(event);
  }

  intercept(filter: EventFilter): void {
    this.#filters.push(filter);
  }

  deliver(event: DeliveryEvent): void {
    if (this.#filters.some((filter) => filter(event))) return;
    if (this.#target === null) this.#pending.push(event);
    else this.#target.deliver(event);
  }
}

function startInput(request: AgentRequest & { tasks?: string[] }): StartInput {
  return { ...request };
}

function panelInput(request: PanelRequest): StartInput {
  const input: StartInput = { task: request.task, description: request.description, type: request.type, directory: request.directory, result_schema: request.resultSchema };
  if (request.model !== undefined) input.model = request.model;
  if (request.effort !== undefined) input.effort = request.effort;
  if (request.maxTurns !== undefined) input.max_turns = request.maxTurns;
  if (request.budgetUsd !== undefined) input.budget_usd = request.budgetUsd;
  return input;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Prowadzi agenta tylko do odczytu do końca tury i zwraca jego wynik; sygnał wywołującego zatrzymuje samą turę agenta. */
async function runPanel(context: ToolContext, request: PanelRequest): Promise<PanelOutcome> {
  const started = await agentsService.start(context, panelInput(request));
  request.onProgress?.("agent #" + String(started.number) + " uruchomiony");
  const onAbort = (): void => {
    agentsService.stop(context, started.number, "zatrzymano przegląd");
  };
  request.signal.addEventListener("abort", onAbort, { once: true });
  try {
    const view = await started.finished;
    const card = agentCard(view);
    const state = card.state === "done" ? "done" : card.state === "stopped" ? "stopped" : "error";
    return { number: view.number, state, text: card.result === "" ? view.error : card.result, result: parseJson(card.result), costUsd: view.costUsd };
  } finally {
    request.signal.removeEventListener("abort", onAbort);
  }
}

function reviewRecord(context: ToolContext, number: number): AgentRecord | undefined {
  const view = agentsService.get(context, number);
  const place = agentsService.workspace(context, number);
  if (view === null || place === null) return undefined;
  const own = place.branch !== "";
  return { number, active: view.state === "working", directory: place.baseDirectory, worktree: own ? place.directory : null, branch: own ? place.branch : null, writeScope: view.writeScope };
}

function assigneeInfo(context: ToolContext, assignee: string): AgentInfo | null {
  const number = Number(/(\d+)$/.exec(assignee)?.[1] ?? Number.NaN);
  const view = Number.isInteger(number) ? agentsService.get(context, number) : null;
  if (view === null) return null;
  return view.error === "" ? { id: "agent-" + String(view.number), state: view.state } : { id: "agent-" + String(view.number), state: view.state, note: view.error };
}

/** Funkcja dotyczy: interfejs `agents`: uruchamianie i stan agentów dla AgentWorkflow, AgentWait, TaskDispatch, AgentReview, AgentMerge, TaskGet i Status. */
function agentsFacade() {
  return contextual((context) => {
    const cards = (): AgentCard[] => agentsService.list(context).map(agentCard);
    function describe(target: number): AgentRecord | undefined;
    function describe(target: string): AgentInfo | null;
    function describe(target: number | string): AgentRecord | AgentInfo | null | undefined {
      return typeof target === "number" ? reviewRecord(context, target) : assigneeInfo(context, target);
    }
    return {
      async start(request: AgentRequest & { tasks?: string[] }): Promise<AgentSnapshot> {
        const started = await agentsService.start(context, startInput(request));
        const view = agentsService.get(context, started.number);
        if (view === null) throw new ToolError("internal", "Agent #" + String(started.number) + " nie ma wpisu po uruchomieniu.");
        return agentCard(view);
      },
      get(number: number): AgentCard | undefined {
        const view = agentsService.get(context, number);
        return view === null ? undefined : agentCard(view);
      },
      list: cards,
      revision: (): string => cards().map((card) => String(card.number) + ":" + card.state + ":" + String(card.turns)).join(","),
      stop(number: number, reason: string): void {
        agentsService.stop(context, number, reason);
      },
      subscribe: (listener: AgentListener): (() => void) => agentsService.subscribe(context, (view) => listener(agentCard(view))),
      describe,
      run: (request: PanelRequest): Promise<PanelOutcome> => runPanel(context, request),
      cost: () => agentsService.cost(context),
    };
  });
}

/** Typ dotyczy: zadanie w postaci wspólnej dla programów `agents`, `verify`, `session` i narzędzia TaskDispatch. */
interface TaskView extends TaskCard {
  blockedBy: string[];
  assignee?: string;
  summary?: string;
  overdue: boolean;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function listOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function taskView(view: Record<string, unknown>, overdue: ReadonlySet<string>): TaskView {
  const id = textOf(view["id"]);
  const criterion = view["done_when"];
  const budget = (typeof view["budget"] === "object" && view["budget"] !== null ? view["budget"] : {}) as { cost?: unknown };
  const card: TaskView = {
    id,
    subject: textOf(view["subject"]),
    description: textOf(view["description"]),
    status: textOf(view["status"]),
    priority: (textOf(view["priority"]) || "normal") as TaskPriority,
    tags: listOf(view["tags"]),
    owner: textOf(view["owner"]),
    done_when: criterion === undefined ? "" : typeof criterion === "string" ? criterion : JSON.stringify(criterion),
    write_scope: listOf(view["write_scope"]),
    budget_usd: typeof budget.cost === "number" ? budget.cost : 0,
    blockedBy: listOf(view["blockedBy"]),
    overdue: overdue.has(id),
  };
  if (card.owner !== "") card.assignee = card.owner;
  if (textOf(view["done_summary"]) !== "") card.summary = textOf(view["done_summary"]);
  return card;
}

/** Funkcja dotyczy: interfejs `tasks`: odczyt i zmiana listy zadań sesji dla AgentStart, TaskDispatch, EvidenceVerify, Status i Report. */
function tasksFacade() {
  return contextual((context) => {
    const service = createTasksService({ session: context.session, clock: context.clock, env: context.env });
    const late = (): Set<string> => new Set(service.overdue());
    /** Jedna postać zmiany dla programów `agents` i `tasks`: identyfikator zadania w polu `taskId`, notatka jako komentarz zadania. */
    function update(change: TaskChange & { taskId: string }): void {
      service.update(change.taskId, {
        ...(change.status === undefined ? {} : { status: change.status as Status }),
        ...(change.owner === undefined ? {} : { owner: change.owner }),
        ...(change.note === undefined ? {} : { comment: change.note }),
      });
    }
    return {
      get(id: string): TaskView | undefined {
        const view = service.get(id);
        return view === null ? undefined : taskView(view, late());
      },
      list(): TaskView[] {
        const overdue = late();
        return service.list().map((view) => taskView(view, overdue));
      },
      ready(): TaskView[] {
        const overdue = late();
        return service.ready().flatMap((id) => {
          const view = service.get(id);
          return view === null ? [] : [taskView(view, overdue)];
        });
      },
      revision: (): string => "r" + String(service.rev()),
      update,
    };
  });
}

/** Funkcja dotyczy: interfejs `verify`: dowody zadania dla TaskGet i TaskUpdate oraz dowody i werdykty sesji dla Status i Report. */
function verifyFacade() {
  return contextual((context) => ({
    async evidence(taskId: string): Promise<EvidenceItem[]> {
      const views = await verifyService.evidence(context, { taskId });
      return views.map((view) => {
        const item: EvidenceItem = { id: view.id, name: view.name, claim: view.claim, passed: view.status === "AKTUALNY" || view.status === "NIEAKTUALNY", fresh: view.status === "AKTUALNY" };
        if (view.command !== null) item.command = view.command;
        return item;
      });
    },
    async list(): Promise<Array<{ id: string; kind: string; verdict: string; text: string; ref?: string }>> {
      const views = await verifyService.evidence(context);
      const entries: Array<{ id: string; kind: string; verdict: string; text: string; ref?: string }> = views.map((view) => ({ id: view.id, kind: "evidence", verdict: view.status, text: view.claim, ...(view.taskId === null ? {} : { ref: view.taskId }) }));
      const run = verifyService.lastTestRun(context);
      if (run !== null) entries.push({ id: run.id, kind: "test", verdict: run.status, text: run.framework + " " + JSON.stringify(run.counts) });
      const gate = verifyService.lastGate(context);
      if (gate !== null) entries.push({ id: gate.id, kind: "gate", verdict: gate.verdict, text: "bramka jakości" });
      const analysis = verifyService.lastAnalysis(context);
      if (analysis !== null) entries.push({ id: analysis.id, kind: "analysis", verdict: analysis.verdict, text: "analiza kodu" });
      return entries;
    },
    taskEvidence: (taskId: string) => verifyService.taskEvidence(context, taskId),
    doneWhen: (taskId: string | null, doneWhen: unknown, dir?: string) => verifyService.doneWhen(context, taskId, doneWhen, dir),
    lastTestRun: (dir?: string) => verifyService.lastTestRun(context, dir),
    lastGate: (dir?: string) => verifyService.lastGate(context, dir),
    lastAnalysis: (dir?: string) => verifyService.lastAnalysis(context, dir),
  }));
}

async function describeRevision(context: ToolContext, root: string, hash: string): Promise<{ hash: string; subject: string; files?: number }> {
  try {
    const outcome = await context.spawn({ argv: ["git", "-C", root, "show", "--name-only", "--format=%s", hash], env: { LC_ALL: "C" }, timeoutMs: 10_000, captureChars: 20_000 });
    const lines = outcome.stdout.split("\n").filter((line) => line.trim() !== "");
    if (outcome.exitCode !== 0 || lines.length === 0) return { hash, subject: "" };
    return { hash, subject: lines[0] ?? "", files: lines.length - 1 };
  } catch {
    return { hash, subject: "" };
  }
}

/** Funkcja dotyczy: interfejs `git`: punkt kontrolny dla AgentStop oraz rewizje sesji dla Report. */
function gitFacade() {
  return contextual((context) => ({
    async checkpoint(request: { directory: string; label: string }): Promise<{ id: string }> {
      const made = await gitService.checkpoint(context, request.directory, request.label);
      return { id: made.id };
    },
    async revisions(sinceMs: number): Promise<Array<{ hash: string; subject: string; files?: number }>> {
      const commits = gitService.commits(context).filter((entry) => entry.at >= sinceMs);
      return Promise.all(commits.map((entry) => (entry.subject === undefined ? describeRevision(context, entry.root, entry.hash) : { hash: entry.hash, subject: entry.subject, ...(entry.files === undefined ? {} : { files: entry.files }) })));
    },
    changeStat: (repo: string) => gitService.changeStat(context, repo),
  }));
}

/** Funkcja dotyczy: interfejs `cost`: stan budżetu sesji z narzędzia SessionCost dla sekcji budżetu narzędzia Status. */
function costFacade() {
  return contextual((context) => ({
    async budget(): Promise<{ spent: number; limit: number | null; unit: string }> {
      const state = await sessionBudget(context);
      return { spent: state.spentUsd, limit: state.limitUsd, unit: "USD" };
    },
  }));
}

async function writeDiagnostics(context: ToolContext, path: string): Promise<SyntaxProblem[]> {
  try {
    const found = await lspApi.diagnostics({ file: path, timeout_s: WRITE_DIAGNOSTICS_TIMEOUT_S }, context);
    if (found.analysis === "syntax") return [];
    return found.items.filter((item) => item.severity === "error").map((item) => ({ line: item.line, column: item.column, message: item.message, checker: found.analysis }));
  } catch {
    return [];
  }
}

async function languageDiagnostics(context: ToolContext, request: { file: string; root: string; timeoutMs: number }): Promise<LanguageProblem[] | null> {
  try {
    const found = await lspApi.diagnostics({ file: request.file, root: request.root, timeout_s: Math.max(1, Math.ceil(request.timeoutMs / 1000)) }, context);
    if (found.analysis === "syntax") return null;
    return found.items.map((item) => ({ line: item.line, column: item.column, message: item.message, severity: SEVERITIES[item.severity] ?? "error" }));
  } catch {
    return null;
  }
}

async function languageRename(context: ToolContext, request: LanguageRenameRequest): Promise<LanguageRenameResult | null> {
  try {
    const plan = await lspApi.rename({ file: request.file, line: request.line, column: request.column, new_name: request.newName, root: request.root, timeout_s: Math.max(1, Math.ceil(request.timeoutMs / 1000)) }, context);
    if (plan.analysis === "text" || request.signal.aborted) return null;
    const edits = plan.files.flatMap((file) => {
      const path = isAbsolute(file.path) ? file.path : join(plan.root, file.path);
      return file.edits.map((edit) => ({ path, line: edit.line, column: edit.column, endLine: edit.end_line, endColumn: edit.end_column, newText: edit.new_text }));
    });
    return { edits, server: plan.analysis };
  } catch {
    return null;
  }
}

/** Funkcja dotyczy: interfejs `lsp`: diagnostyka po zapisie dla Write, Edit i NotebookEdit oraz zmiana nazwy i diagnostyka dla CodeRename. */
function lspFacade() {
  return contextual((context) => {
    function diagnostics(path: string): Promise<SyntaxProblem[]>;
    function diagnostics(request: { file: string; root: string; timeoutMs: number }): Promise<LanguageProblem[] | null>;
    function diagnostics(target: string | { file: string; root: string; timeoutMs: number }): Promise<SyntaxProblem[] | LanguageProblem[] | null> {
      return typeof target === "string" ? writeDiagnostics(context, target) : languageDiagnostics(context, target);
    }
    return {
      diagnostics,
      rename: (request: LanguageRenameRequest) => languageRename(context, request),
      references: (request: Parameters<typeof lspApi.references>[0]) => lspApi.references(request, context),
      definitions: (request: Parameters<typeof lspApi.definitions>[0]) => lspApi.definitions(request, context),
    };
  });
}

/** Funkcja dotyczy: interfejs `terminal`: wykaz sesji terminala dla Work oraz strażnica poleceń czekających i interaktywnych dla ProgramsRun. */
function terminalFacade() {
  return contextual((context) => ({
    sessions: () => sessionsService(context.session).sessions(),
    review: (command: string): string | null => reviewCommand(command, "bash", { env: context.env }),
  }));
}

/** Interfejs `reads`: wymóg odczytu pliku przed zmianą w Write, Edit i NotebookEdit na stanie odczytów narzędzia Read. */
function readsFacade() {
  return contextual((context) => ({
    seen: (path: string): string | null => filesApi.seen(context, path),
    note: (path: string, sha256: string): void => filesApi.note(context, path, sha256),
  }));
}

/** Interfejs `files`: wykaz plików projektu dla CodeProfile; błąd wykazu daje `null` (narzędzie użyje własnego przejścia). */
function filesFacade() {
  return contextual((context) => ({
    async list(request: { root: string; limit: number }): Promise<string[] | null> {
      try {
        return await filesApi.list(context, request);
      } catch {
        return null;
      }
    },
  }));
}

/** Interfejs `workspace`: przestrzeń robocza sesji dla SessionAttach, SessionCheckpoint, SessionRewind i terminala; korzeń niesie pole `writable`. */
function workspaceFacade() {
  return contextual((context) => {
    const access = createWorkspaceAccess(context);
    return { ...access, roots: () => access.roots().map((root) => ({ ...root, writable: root.mode === "write" })) };
  });
}

/** Funkcja dotyczy: dopasowanie nazwy pliku: wzorzec glob względem korzenia albo samej nazwy, napis bez znaków wzorca jako fragment nazwy. */
function nameMatcher(pattern: string): (path: string) => boolean {
  if (!/[*?[{]/.test(pattern)) return (path) => basename(path).includes(pattern);
  const glob = new Bun.Glob(pattern);
  return (path) => glob.match(path) || glob.match(basename(path));
}

async function fileHits(path: string, expression: RegExp): Promise<Array<{ path: string; line: number; text: string }>> {
  try {
    if ((await stat(path)).size > SEARCH_FILE_BYTES) return [];
    const text = await readFile(path, "utf8");
    if (text.includes("\u0000")) return [];
    return text.split("\n").flatMap((line, index) => (expression.test(line.slice(0, SEARCH_LINE_CHARS)) ? [{ path, line: index + 1, text: line }] : []));
  } catch {
    return [];
  }
}

function searchExpression(pattern: string): RegExp {
  if (pattern.length > SEARCH_PATTERN_CHARS) throw new ToolError("invalid_argument", "Wzorzec wyszukiwania ma ponad " + String(SEARCH_PATTERN_CHARS) + " znaków.");
  try {
    return new RegExp(pattern);
  } catch {
    throw new ToolError("invalid_argument", "Niepoprawne wyrażenie regularne: " + pattern + ".");
  }
}

/** Funkcja dotyczy: interfejs `workspace_search`: wyszukiwanie SessionWorkspace na wykazie plików programu `files`. */
function workspaceSearch() {
  return contextual((context): WorkspaceSearch => {
    const listed = async (root: string): Promise<string[]> => (await filesApi.list(context, { root, limit: SEARCH_FILES_MAX })).map((path) => join(root, path));
    return {
      async files(request) {
        const wanted = nameMatcher(request.pattern);
        return (await listed(request.root)).filter((path) => wanted(path.slice(request.root.length + 1))).slice(0, request.limit);
      },
      async content(request) {
        const expression = searchExpression(request.pattern);
        const wanted = request.glob === undefined ? () => true : nameMatcher(request.glob);
        const hits: Array<{ path: string; line: number; text: string }> = [];
        for (const path of await listed(request.root)) {
          if (hits.length >= request.limit || context.signal.aborted) break;
          if (!wanted(path.slice(request.root.length + 1))) continue;
          hits.push(...(await fileHits(path, expression)));
        }
        return hits.slice(0, request.limit);
      },
    };
  });
}

/** Korzeń do zapisu z zakresem zapisu: sam katalog korzenia leży poza zakresem, a punkt kontrolny git zapisuje wyłącznie w `.git`. */
function scopedWriteRoot(context: ToolContext, path: string): boolean {
  const root = createWorkspaceAccess(context)
    .roots()
    .find((item) => item.path === path);
  return root !== undefined && root.mode === "write" && root.scope.length > 0;
}

/** Funkcja dotyczy: interfejs `workspace_checkpoint`: punkt rollback korzenia; repozytorium przez punkt kontrolny git, katalog bez repozytorium przez punkt sesji. */
function workspaceCheckpoints() {
  return contextual(
    (context): WorkspaceCheckpoints => ({
      async create(request) {
        if (request.repository) return { id: (await gitService.checkpoint(context, request.path, request.label, scopedWriteRoot(context, request.path) ? "read" : "write")).id };
        const store = new CheckpointStore(context);
        return { id: capturePoint(context, store, { kind: "manual", label: request.alias + ": " + request.label, turn: currentTurn(store) }).point.id };
      },
    }),
  );
}

/** Funkcja dotyczy: interfejs `media`: wskazanie polecenia MediaRead w opisie załącznika multimedialnego. */
function mediaAdvisor(): MediaAdvisor {
  return {
    hint(file) {
      const command = MEDIA_COMMANDS[file.category] ?? (file.format === "pdf" ? "ocr" : null);
      return command === null ? null : "odczyt treści: MediaRead action=" + command + " file_path=" + file.path;
    },
  };
}

/** Funkcja dotyczy: interfejs `tools`: skutek uboczny i naruszenia schematu wywołania z rejestru narzędzi dla SessionPolicy. */
function toolsCatalog(registry: ToolRegistry, limit: () => number) {
  return {
    describe(name: string, input: Record<string, unknown>): { sideEffects: SideEffects; problems?: readonly string[] } | null {
      const tool = registry.get(name);
      if (tool === undefined) return null;
      try {
        const call = validateCall(tool, input, limit());
        const entry = call.command === null ? undefined : tool.commands?.entries[call.command];
        return { sideEffects: entry?.sideEffects ?? tool.sideEffects };
      } catch (failure) {
        return { sideEffects: tool.sideEffects, problems: [failure instanceof Error ? failure.message : String(failure)] };
      }
    },
  };
}

/** Podgląd decyzji bramki uprawnień bez pytania Operatora; podłączany tylko wtedy, gdy Code CLI przekazał taką funkcję. */
function permissionsPreview(preview: (request: PermissionRequest) => PermissionDecision | Promise<PermissionDecision>) {
  return { preview };
}

/** Interfejsy niezależne od wykonawcy: każdy powstaje dla kontekstu wywołującego narzędzia. */
function contextualServices(): Record<string, ContextualService<unknown> | object> {
  return {
    agents: agentsFacade(),
    tasks: tasksFacade(),
    verify: verifyFacade(),
    git: gitFacade(),
    cost: costFacade(),
    lsp: lspFacade(),
    terminal: terminalFacade(),
    reads: readsFacade(),
    files: filesFacade(),
    programs: programsCards,
    workspace: workspaceFacade(),
    workspace_search: workspaceSearch(),
    workspace_checkpoint: workspaceCheckpoints(),
    media: mediaAdvisor(),
  };
}

export { RelayChannel, agentCard, contextualServices, toolsCatalog, permissionsPreview };
export type { AgentCard, AgentListener, EventFilter, TaskView };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
