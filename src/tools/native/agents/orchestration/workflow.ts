// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: workflow (składowa orkiestracji programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentWorkflow, które uruchamia, wznawia, zatrzymuje
//   i przedstawia drzewa przebiegu agentów w tle, waliduje drzewo, prowadzi je do końca pod limitem
//   równoległości i budżetu oraz utrwala jego stan do wznowienia.
// Zależności: klasa błędu, funkcja definiująca narzędzie poleceń i typy rdzenia narzędzi natywnych
//   oraz funkcje i typy modułów `ports`, `render`, `runner`, `store` i `tree`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { EnvSource, JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../../core/index.ts";
import { AGENTS_SERVICE, usd } from "./ports.ts";
import type { AgentsPort } from "./ports.ts";
import { listLine, renderNode, renderPlan, renderWorkflow } from "./render.ts";
import { WorkflowRunner, placeholders, spentOf } from "./runner.ts";
import type { NodeRecord, WorkflowRecord } from "./runner.ts";
import { RecordStore } from "./store.ts";
import { isRecord, membersOf, parseTree, treeFromShape } from "./tree.ts";
import type { NodeSpec, ParsedTree, RawNode } from "./tree.ts";

type Input = Record<string, unknown>;

interface Prepared {
  parsed: ParsedTree;
  root: NodeSpec;
}

const TOOL = "AgentWorkflow";
const AREA = "agents/workflow";
const SETTING_PREFIX = "DANACO_TOOLS_AGENTS_WORKFLOW_";
const STOP_REASON = "zatrzymanie workflow";

/** Pula równoległości rdzenia wspólna z AgentStart i AgentSend; przebieg nie zajmuje limitu wspólnego narzędzi. */
const POOL = "agent";

/** Kontrolery przebiegów działających w tym procesie; klucz łączy katalog sesji z identyfikatorem workflow. */
const active = new Map<string, AbortController>();

function operatorNumber(env: EnvSource, name: string, fallback: number): number {
  const raw = (env[SETTING_PREFIX + name] ?? "").trim();
  const value = Number(raw);
  return raw === "" || !Number.isFinite(value) || value < 0 ? fallback : value;
}

function workflows(context: ToolContext): RecordStore<WorkflowRecord> {
  return new RecordStore<WorkflowRecord>(context.session, AREA, "wf");
}

function activeKey(context: ToolContext, id: string): string {
  return context.session.dir + "\n" + id;
}

/** Limit równoległości: wartość z wywołania przycięta do limitu Operatora. */
function parallelLimit(env: EnvSource, requested: unknown, fallback?: number): number {
  const top = Math.max(1, Math.floor(operatorNumber(env, "MAX_PARALLEL", 4)));
  return Math.min(typeof requested === "number" ? requested : (fallback ?? top), top);
}

/** Budżet łączny: wartość z wywołania przycięta do limitu Operatora; zero oznacza brak limitu. */
function budgetLimit(env: EnvSource, requested: unknown, fallback = 0): number {
  const top = operatorNumber(env, "BUDGET_USD", 0);
  const wanted = typeof requested === "number" ? requested : fallback;
  if (top === 0) return wanted;
  return wanted === 0 ? top : Math.min(wanted, top);
}

function sourceTree(input: Input): unknown {
  const { tree, shape, tasks } = input;
  if ((tree === undefined) === (shape === undefined)) throw new ToolError("invalid_argument", "Wymagane dokładnie jedno: tree albo shape z tasks.");
  if (tree !== undefined) return tree;
  if (!Array.isArray(tasks) || tasks.length === 0) throw new ToolError("invalid_argument", "Parametr shape wymaga niepustej listy tasks.");
  return treeFromShape(String(shape), tasks as string[]);
}

function prepare(tree: unknown, defaults: RawNode, env: EnvSource): Prepared {
  const limits = { maxAgents: Math.floor(operatorNumber(env, "MAX_AGENTS", 32)), maxDepth: Math.floor(operatorNumber(env, "MAX_DEPTH", 8)) };
  const parsed = parseTree(tree, defaults, limits);
  const known = new Set(parsed.nodes.map((node) => node.id));
  for (const agent of parsed.agents)
    for (const id of placeholders(agent.request.task)) if (!known.has(id)) parsed.problems.push(agent.id + ".task: odwołanie {{node:" + id + "}} do nieznanego węzła");
  if (parsed.root === null || parsed.problems.length > 0)
    throw new ToolError("invalid_tree", "Drzewo workflow niepoprawne: " + parsed.problems.join("; ") + ".", "Polecenie plan pokazuje plan bez uruchamiania agentów.");
  return { parsed, root: parsed.root };
}

function freshNode(spec: NodeSpec, depth: number): NodeRecord {
  return { id: spec.id, kind: spec.kind, depth, state: "pending", agent: null, cost_usd: 0, turns: 0, result: "", result_path: "", reason: "", started_at: null, ended_at: null };
}

function nodeRecords(spec: NodeSpec, depth: number): NodeRecord[] {
  return [freshNode(spec, depth), ...membersOf(spec).flatMap((member) => nodeRecords(member, depth + 1))];
}

async function requirePermission(context: ToolContext, input: Input, target: string): Promise<void> {
  const decision = await context.permission({ tool: TOOL, sideEffects: "exec", input, target });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na uruchomienie agentów workflow" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

function resultData(record: WorkflowRecord, store: RecordStore<WorkflowRecord>): Record<string, unknown> {
  return { workflow_id: record.id, state: record.state, spent_usd: record.spent_usd, state_path: store.path(record.id), agents: record.nodes.filter((node) => node.agent !== null).map((node) => node.agent) };
}

/** Prowadzi przebieg do końca drzewa; zadanie w tle trwa tyle, co workflow, a wynik doręcza rdzeń. */
async function execute(record: WorkflowRecord, root: NodeSpec, context: ToolContext, agents: AgentsPort): Promise<ToolResult> {
  const store = workflows(context);
  const key = activeKey(context, record.id);
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  if (context.signal.aborted) controller.abort();
  else context.signal.addEventListener("abort", onAbort, { once: true });
  active.set(key, controller);
  store.save(record);
  context.audit({ event: "workflow_run", workflow: record.id, run: record.runs, agents: record.nodes.filter((node) => node.kind === "agent").length });
  try {
    const runner = new WorkflowRunner(record, {
      agents,
      clock: context.clock,
      signal: controller.signal,
      graceMs: context.settings.stopGraceMs,
      save: (changed) => void store.save(changed),
      emit: (note) => context.emit(note),
    });
    const state = await runner.run(root);
    context.audit({ event: "workflow_end", workflow: record.id, state, spent_usd: record.spent_usd });
    return { text: renderWorkflow(record, false), isError: state !== "done", data: resultData(record, store) };
  } finally {
    active.delete(key);
    context.signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Realizuje polecenie uruchomienia drzewa przebiegu: rozpoznaje i waliduje drzewo, składa rekord
 * przebiegu i wykonuje go do końca.
 *
 * @param input Parametry wywołania opisujące drzewo, limity i wejście przebiegu.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z zestawieniem przebiegu i danymi strukturalnymi.
 * @throws ToolError, gdy drzewo jest niepoprawne albo zgoda na uruchomienie agentów nie została udzielona.
 */
async function runCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const tree = sourceTree(input);
  const defaults = isRecord(input["defaults"]) ? input["defaults"] : {};
  const { parsed, root } = prepare(tree, defaults, context.env);
  const agents = context.service<AgentsPort>(AGENTS_SERVICE);
  const budget = budgetLimit(context.env, input["budget_usd"]);
  await requirePermission(context, input, parsed.agents.length + " agentów" + (budget > 0 ? ", budżet " + usd(budget) : ""));
  const now = context.clock.now();
  const record: WorkflowRecord = {
    id: workflows(context).nextId(),
    name: typeof input["name"] === "string" ? input["name"] : "",
    state: "running",
    work: context.call.id,
    runs: 1,
    tree,
    defaults,
    input: typeof input["input"] === "string" ? input["input"] : "",
    max_parallel: parallelLimit(context.env, input["max_parallel"]),
    budget_usd: budget,
    handoff_chars: typeof input["handoff_chars"] === "number" ? input["handoff_chars"] : 2000,
    spent_usd: 0,
    carried_usd: 0,
    created_at: now,
    started_at: now,
    updated_at: now,
    nodes: nodeRecords(root, 0),
  };
  return execute(record, root, context, agents);
}

/**
 * Realizuje polecenie planu przebiegu: waliduje drzewo i zwraca plan bez uruchamiania agentów.
 *
 * @param input Parametry wywołania opisujące drzewo i limity.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z planem przebiegu.
 * @throws ToolError, gdy drzewo jest niepoprawne.
 */
async function planCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const defaults = isRecord(input["defaults"]) ? input["defaults"] : {};
  const { parsed, root } = prepare(sourceTree(input), defaults, context.env);
  const maxParallel = parallelLimit(context.env, input["max_parallel"]);
  const budget = budgetLimit(context.env, input["budget_usd"]);
  return { text: renderPlan(parsed, root, maxParallel, budget), data: { agents: parsed.agents.length, nodes: parsed.nodes.length, max_parallel: maxParallel, budget_usd: budget } };
}

function loadWorkflow(context: ToolContext, input: Input): WorkflowRecord {
  const id = String(input["workflow_id"]);
  const record = workflows(context).load(id);
  if (record === undefined) throw new ToolError("not_found", "Brak workflow " + id + ".", "Polecenie list podaje identyfikatory.");
  return record;
}

/**
 * Przygotowuje węzły do wznowienia: zakończone zostają, pozostałe wracają do stanu oczekiwania; agent działający
 * zostaje do ponownego podłączenia. Zwraca, czy poddrzewo jest zakończone.
 */
function resetNodes(record: WorkflowRecord, spec: NodeSpec, rerun: Set<string>, forced: boolean): boolean {
  const index = record.nodes.findIndex((node) => node.id === spec.id);
  const node = record.nodes[index];
  if (node === undefined) throw new ToolError("invalid_state", "Stan workflow " + record.id + " nie zawiera węzła " + spec.id + ".");
  const force = forced || rerun.has(spec.id);
  const membersDone = membersOf(spec).map((member) => resetNodes(record, member, rerun, force)).every(Boolean);
  if (node.state === "done" && !force && membersDone) return true;
  if (spec.kind === "agent" && node.state === "running" && node.agent !== null && !force) return false;
  record.carried_usd += node.kind === "agent" ? node.cost_usd : 0;
  record.nodes[index] = freshNode(spec, node.depth);
  return false;
}

function applyResumeLimits(record: WorkflowRecord, input: Input, env: EnvSource): void {
  record.max_parallel = parallelLimit(env, input["max_parallel"], record.max_parallel);
  record.budget_usd = budgetLimit(env, input["budget_usd"], record.budget_usd);
  const spent = spentOf(record);
  if (record.budget_usd > 0 && record.budget_usd <= spent)
    throw new ToolError("budget_exhausted", "Budżet " + usd(record.budget_usd) + " jest wyczerpany (wydano " + usd(spent) + ").", "Wznowienie wymaga większego budget_usd.");
}

/**
 * Realizuje polecenie wznowienia przebiegu od węzłów niezakończonych, z opcjonalnym ponownym
 * wykonaniem wskazanych węzłów.
 *
 * @param input Parametry wywołania z identyfikatorem przebiegu i węzłami do ponownego wykonania.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z zestawieniem wznowionego przebiegu.
 * @throws ToolError, gdy przebieg działa już w innym zadaniu, jest zakończony w całości albo budżet jest wyczerpany.
 */
async function resumeCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = loadWorkflow(context, input);
  if (active.has(activeKey(context, record.id))) throw new ToolError("conflict", record.id + " działa w zadaniu " + record.work + ".");
  const { root, parsed } = prepare(record.tree, record.defaults, context.env);
  const rerun = new Set((input["rerun"] as string[] | undefined) ?? []);
  const unknown = [...rerun].filter((id) => !parsed.nodes.some((node) => node.id === id));
  if (unknown.length > 0) throw new ToolError("not_found", "Nieznane węzły w rerun: " + unknown.join(", ") + ".");
  if (resetNodes(record, root, rerun, false)) throw new ToolError("nothing_to_resume", record.id + " jest zakończony w całości.", "Parametr rerun wskazuje węzły do ponownego wykonania.");
  applyResumeLimits(record, input, context.env);
  const agents = context.service<AgentsPort>(AGENTS_SERVICE);
  const open = record.nodes.filter((node) => node.kind === "agent" && node.state !== "done").length;
  await requirePermission(context, input, record.id + ": " + open + " agentów do wykonania");
  record.state = "running";
  record.work = context.call.id;
  record.runs += 1;
  record.started_at = context.clock.now();
  return execute(record, root, context, agents);
}

/** Przebieg zapisany jako działający, którego nie prowadzi ten proces, jest przerwany i czeka na wznowienie. */
function isInterrupted(record: WorkflowRecord, context: ToolContext): boolean {
  return record.state === "running" && !active.has(activeKey(context, record.id));
}

/**
 * Realizuje polecenie odczytu zapisanego stanu przebiegu albo wyniku jednego węzła.
 *
 * @param input Parametry wywołania z identyfikatorem przebiegu i opcjonalnym węzłem.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik ze stanem przebiegu albo wynikiem wskazanego węzła.
 * @throws ToolError, gdy przebieg albo wskazany węzeł nie istnieje.
 */
async function statusCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = loadWorkflow(context, input);
  const store = workflows(context);
  if (typeof input["node"] !== "string") return { text: renderWorkflow(record, isInterrupted(record, context)), data: resultData(record, store) };
  const node = record.nodes.find((item) => item.id === input["node"]);
  if (node === undefined) throw new ToolError("not_found", "Workflow " + record.id + " nie ma węzła " + input["node"] + ".");
  return { text: renderNode(record, node), data: { workflow_id: record.id, node } };
}

async function listCommand(_input: Input, context: ToolContext): Promise<ToolResult> {
  const records = workflows(context).list();
  if (records.length === 0) return { text: "brak workflow w sesji" };
  return { text: records.map((record) => listLine(record, isInterrupted(record, context))).join("\n"), data: { count: records.length } };
}

/**
 * Realizuje polecenie zatrzymania przebiegu i jego agentów.
 *
 * @param input Parametry wywołania z identyfikatorem przebiegu i opcjonalnym powodem.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z opisem zatrzymania przebiegu.
 * @throws ToolError, gdy przebieg o podanym identyfikatorze nie istnieje.
 */
async function stopCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = loadWorkflow(context, input);
  const reason = typeof input["reason"] === "string" ? input["reason"] : STOP_REASON;
  const controller = active.get(activeKey(context, record.id));
  context.audit({ event: "workflow_stop", workflow: record.id, reason });
  if (controller !== undefined) {
    controller.abort();
    return { text: record.id + ": zatrzymywanie; wynik doręczy zadanie " + record.work };
  }
  if (record.state !== "running") return { text: record.id + " " + record.state + ": przebieg już zakończony" };
  const agents = context.service<AgentsPort>(AGENTS_SERVICE);
  const running = record.nodes.filter((node) => node.state === "running" && node.agent !== null);
  for (const node of running) agents.stop(node.agent ?? 0, reason);
  record.state = "stopped";
  record.updated_at = context.clock.now();
  workflows(context).save(record);
  return { text: record.id + " stopped: zatrzymano agentów " + (running.map((node) => "#" + node.agent).join(", ") || "—") };
}

const WORKFLOW_ID: JsonSchemaProperty = { type: "string", pattern: "^wf-[0-9]+$", description: "Identyfikator workflow z wyniku uruchomienia albo wykazu. Domyślnie brak (wymagany)." };
const MAX_PARALLEL: JsonSchemaProperty = {
  type: "integer",
  minimum: 1,
  maximum: 64,
  description: "Najwyższa liczba agentów workflow pracujących jednocześnie, przycinana do limitu Operatora. Domyślnie limit Operatora (4).",
};
const BUDGET: JsonSchemaProperty = {
  type: "number",
  minimum: 0,
  description: "Budżet łączny workflow w USD; agent bez własnego budżetu dostaje równą część wolnej kwoty, a po wyczerpaniu dalsze węzły są pomijane. Domyślnie 0 (limit Operatora albo brak limitu).",
};

const TREE_PROPERTIES: Record<string, JsonSchemaProperty> = {
  tree: {
    type: "object",
    description:
      "Drzewo workflow. Węzły: agent {task, id, description, type, role, model, effort, directory, max_turns, budget_usd, write_scope, worktree}, wachlarz {children, max_parallel, min_success}, potok {steps}, panel sędziów {judges, quorum, early_stop}; napis w miejscu węzła oznacza agenta z tym zadaniem. W task działają wstawki {{input}}, {{previous}} i {{node:id}}. Domyślnie brak (wymagany, gdy shape jest pominięty).",
  },
  shape: { type: "string", enum: ["fanout", "pipeline", "panel"], description: "Kształt drzewa składanego z listy tasks: wachlarz, potok albo panel sędziów. Domyślnie brak." },
  tasks: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1, maxItems: 64, description: "Zadania agentów dla parametru shape, po jednym na agenta. Domyślnie brak." },
  defaults: { type: "object", description: "Pola agenta stosowane do każdego węzła agenta, który ich nie podaje (bez task). Domyślnie brak." },
  max_parallel: MAX_PARALLEL,
  budget_usd: BUDGET,
};

/**
 * Definicja narzędzia AgentWorkflow; przebieg trwa w tle do końca drzewa, a jego wynik doręcza
 * Code CLI samoczynnie.
 */
const agentWorkflow: ToolDefinition = defineCommandTool({
  name: TOOL,
  description:
    "Uruchamia i wznawia drzewo workflow agentów w tle (wachlarz, potok, panel sędziów) pod limitem równoległości i budżetu. Wynik całego drzewa zostaje doręczony samoczynnie po jego zakończeniu; stan pośredni przychodzi w zdarzeniach stanu.",
  sideEffects: "exec",
  defaultCommand: "run",
  commands: {
    run: {
      description: "uruchamia drzewo workflow",
      pool: POOL,
      properties: {
        ...TREE_PROPERTIES,
        name: { type: "string", maxLength: 80, description: "Nazwa workflow do wykazu. Domyślnie brak." },
        input: { type: "string", description: "Tekst wejściowy dostępny w zadaniach jako {{input}} i jako {{previous}} pierwszego kroku. Domyślnie pusty." },
        handoff_chars: { type: "integer", minimum: 200, maximum: 20000, description: "Najwyższa liczba znaków wyniku węzła przekazywana następnemu agentowi. Domyślnie 2000." },
      },
      run: runCommand,
    },
    plan: { description: "waliduje drzewo i pokazuje plan bez uruchamiania agentów", sideEffects: "read", control: true, properties: TREE_PROPERTIES, run: planCommand },
    resume: {
      description: "wznawia workflow od węzłów niezakończonych",
      pool: POOL,
      properties: {
        workflow_id: WORKFLOW_ID,
        rerun: { type: "array", items: { type: "string" }, maxItems: 64, description: "Identyfikatory węzłów zakończonych do ponownego wykonania wraz z poddrzewem. Domyślnie brak." },
        max_parallel: MAX_PARALLEL,
        budget_usd: BUDGET,
      },
      required: ["workflow_id"],
      run: resumeCommand,
    },
    status: {
      description: "zwraca zapisany stan workflow albo wynik jednego węzła",
      sideEffects: "read",
      control: true,
      properties: { workflow_id: WORKFLOW_ID, node: { type: "string", description: "Identyfikator węzła, którego wynik ma zostać zwrócony. Domyślnie brak (stan całego drzewa)." } },
      required: ["workflow_id"],
      run: statusCommand,
    },
    list: { description: "wykaz workflow sesji", sideEffects: "read", control: true, run: listCommand },
    stop: {
      description: "zatrzymuje workflow i jego agentów",
      control: true,
      properties: { workflow_id: WORKFLOW_ID, reason: { type: "string", maxLength: 200, description: "Powód zatrzymania zapisywany w dzienniku. Domyślnie zatrzymanie workflow." } },
      required: ["workflow_id"],
      run: stopCommand,
    },
  },
});

export { agentWorkflow };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
