// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie Agent uruchamiające subagenta.
// Odpowiedzialność: moduł definiuje narzędzie Agent, które w jednym wywołaniu obsługuje subagenta
// synchronicznego i w tle, fork, izolację, budżet, limity zagnieżdżenia i współbieżności oraz
// opcjonalny schemat wyjścia; launcher, kontrola uruchomienia i rejestr definicji wchodzą jako
// zależności wymienne, dzięki czemu moduł nie powiela logiki uruchamiania.
// Zależności: moduł korzysta z konstruktorów widoków, z typu błędu i typów narzędzia, z funkcji
// pomocniczych i środowiska wykonania podsystemu, z magazynu stanu, z rozliczenia, z budowy
// specyfikacji forka, z uruchomienia synchronicznego, z rozstrzygania celu izolacji zdalnej, z limitów,
// z konfiguracji agenta oraz z typów
// specyfikacji i typów współdzielonych agentów.

import { cards, keyValue, viewModel, withId } from "../../view/index.ts";
import type { Card, KeyValueEntry, ViewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { booleanArgument, choiceArgument, flatSchema, numberArgument, requirePermission, runtimeOf, textArgument } from "./common.ts";
import { readAgentsSettings } from "./config.ts";
import type { AgentsSettings } from "./config.ts";
import { WORKING_STATES } from "./store.ts";
import { billableTokens } from "./accounting.ts";
import { buildForkSpec } from "./fork.ts";
import { runSynchronous } from "./sync-run.ts";
import { resolveRemoteExecution } from "./remote.ts";
import { checkSpawnLimits, currentDepth, readAgentToolLimits, resolveEffort, spawnLimitsOf } from "./limits.ts";
import type { AgentToolLimits } from "./limits.ts";
import { readAgentConfig } from "../../agents/keys.ts";
import type { AgentSpec, Budget, Effort } from "../../agents/types.ts";
import type {
  AgentCompletion,
  AgentDefinition,
  AgentLauncher,
  AgentToolInput,
  AgentToolIsolation,
  DefinitionRegistry,
  EffortSetting,
  OutputSchema,
  SpawnGate,
} from "../../agents/shared-types.ts";

/** Fabryka launchera wiązanego z kontekstem wywołania narzędzia. */
type AgentLauncherFactory = (context: ToolContext) => AgentLauncher;

/** Zależności wymienne narzędzia Agent: fabryka launchera, kontrola uruchomienia i rejestr definicji. */
interface AgentToolDeps {
  launcher: AgentLauncherFactory;
  spawnGate?: SpawnGate;
  definitions?: DefinitionRegistry;
}

/** Dozwolone tryby izolacji uruchomienia subagenta. */
const ISOLATIONS: readonly AgentToolIsolation[] = ["stdio", "worktree", "remote"];
/** Dozwolone ustawienia poziomu wysiłku: wartości bezwzględne oraz względne lower i higher. */
const EFFORT_SETTINGS = ["low", "medium", "high", "xhigh", "max", "lower", "higher"] as const;

/**
 * Odczytuje i waliduje opcjonalny budżet z wartości wejścia, sprawdzając, że każdy limit jest
 * liczbą nieujemną.
 *
 * @param value Wartość budżetu z wejścia.
 * @returns Struktura budżetu albo wartość niezdefiniowana przy braku wartości.
 * @throws Błąd niepoprawnego argumentu, gdy budżet nie jest obiektem albo zawiera niepoprawny limit.
 */
function parseBudget(value: unknown): Budget | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new ToolError("invalid_argument", "Field budget must be an object with optional numeric limits.");
  const source = value as Record<string, unknown>;
  const budget: Budget = {};
  for (const key of ["tokens", "costUsd", "toolCalls", "wallclockSeconds"] as const) {
    const item = source[key];
    if (item === undefined) continue;
    if (typeof item !== "number" || !Number.isFinite(item) || item < 0) throw new ToolError("invalid_argument", "Field budget." + key + " must be a number greater than or equal to zero.");
    budget[key] = item;
  }
  return budget;
}

/**
 * Odczytuje opcjonalny schemat wyjścia z wartości wejścia, przyjmując zarówno postać z polami
 * schematu i trybu ścisłego, jak i sam schemat.
 *
 * @param value Wartość schematu wyjścia z wejścia.
 * @returns Struktura schematu wyjścia albo wartość niezdefiniowana przy braku wartości.
 * @throws Błąd niepoprawnego argumentu, gdy wartość nie jest obiektem schematu.
 */
function parseOutputSchema(value: unknown): OutputSchema | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new ToolError("invalid_argument", "Field output_schema must be a JSON Schema object.");
  const source = value as Record<string, unknown>;
  const inner = source["schema"];
  if (typeof inner === "object" && inner !== null && !Array.isArray(inner))
    return { schema: inner as Record<string, unknown>, strict: source["strict"] === true };
  return { schema: source, strict: false };
}

/**
 * Odczytuje i waliduje wejście narzędzia Agent, składając znormalizowaną strukturę wejścia z
 * zadaniem, trybem uruchomienia, izolacją, katalogiem roboczym oraz opcjonalnymi polami.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param context Kontekst wywołania narzędzia z katalogiem roboczym.
 * @param settings Ustawienia podsystemu agentów.
 * @param limits Limity narzędzia Agent.
 * @returns Znormalizowane wejście narzędzia Agent.
 * @throws Błąd niepoprawnego argumentu, gdy pola wejścia nie spełniają ograniczeń.
 */
function readAgentToolInput(input: Record<string, unknown>, context: ToolContext, settings: AgentsSettings, limits: AgentToolLimits): AgentToolInput {
  const prompt = textArgument(input, "prompt", true, settings.TASK_MIN_CHARS, settings.TASK_MAX_CHARS);
  const subagentType = textArgument(input, "subagent_type", false, 1, settings.MODEL_MAX_CHARS) || undefined;
  const name = textArgument(input, "name", false, 1, settings.DESCRIPTION_MAX_CHARS) || undefined;
  const description = textArgument(input, "description", false, 1, settings.DESCRIPTION_MAX_CHARS) || undefined;
  const background = booleanArgument(input, "run_in_background", !limits.SYNC_DEFAULT) ?? !limits.SYNC_DEFAULT;
  const fork = booleanArgument(input, "fork", false) ?? false;
  const isolation = choiceArgument(input, "isolation", ISOLATIONS, "stdio") as AgentToolIsolation;
  const cwd = textArgument(input, "cwd", false, 1, settings.DIRECTORY_MAX_CHARS) || context.cwd;
  const model = textArgument(input, "model", false, 1, settings.MODEL_MAX_CHARS) || undefined;
  const effortChoice = choiceArgument(input, "effort", EFFORT_SETTINGS, "");
  const maxTurns = numberArgument(input, "max_turns", 0, 0, settings.MAX_TURNS);
  const result: AgentToolInput = { prompt, runMode: background ? "background" : "sync", fork, isolation, cwd };
  if (subagentType !== undefined) result.subagentType = subagentType;
  if (name !== undefined) result.name = name;
  if (description !== undefined) result.description = description;
  if (model !== undefined) result.model = model;
  if (effortChoice.length > 0) result.effort = effortChoice as EffortSetting;
  if (maxTurns > 0) result.maxTurns = maxTurns;
  const budget = parseBudget(input["budget"]);
  if (budget !== undefined) result.budget = budget;
  const outputSchema = parseOutputSchema(input["output_schema"]);
  if (outputSchema !== undefined) result.outputSchema = outputSchema;
  const writeScope = parseWriteScope(input["write_scope"], settings);
  if (writeScope !== undefined) result.writeScope = writeScope;
  return result;
}

/**
 * Odczytuje opcjonalny zakres zapisu z wartości wejścia jako listę niepustych ścieżek bez powtórzeń
 * typu; brak wartości daje wartość niezdefiniowaną.
 *
 * @param value Wartość zakresu zapisu z wejścia.
 * @param settings Ustawienia podsystemu agentów z limitem liczby katalogów zakresu.
 * @returns Lista ścieżek zakresu zapisu albo wartość niezdefiniowana.
 * @throws Błąd niepoprawnego argumentu, gdy wartość nie jest listą niepustych ścieżek we właściwych granicach.
 */
function parseWriteScope(value: unknown, settings: AgentsSettings): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > settings.MAX_SCOPE_DIRS || !value.every((item) => typeof item === "string" && item.trim().length > 0))
    throw new ToolError("invalid_argument", "Field write_scope must be a list of at most " + String(settings.MAX_SCOPE_DIRS) + " non-empty paths.");
  return (value as string[]).map((item) => item.trim());
}

/**
 * Rozstrzyga model agenta: wymuszony model z limitów ma pierwszeństwo, następnie model z wejścia,
 * z definicji i model domyślny; brak wartości oznacza model dziedziczony.
 *
 * @param toolInput Znormalizowane wejście narzędzia Agent.
 * @param limits Limity narzędzia Agent z ewentualnym wymuszonym modelem.
 * @param settings Ustawienia podsystemu agentów z modelem domyślnym.
 * @param definition Opcjonalna definicja agenta z modelem.
 * @returns Nazwa modelu albo wartość oznaczająca dziedziczenie modelu.
 */
function resolveModel(toolInput: AgentToolInput, limits: AgentToolLimits, settings: AgentsSettings, definition?: AgentDefinition): string {
  if (limits.MODEL_FORCE.length > 0) return limits.MODEL_FORCE;
  const resolved = toolInput.model ?? definition?.model ?? settings.DEFAULT_MODEL;
  return resolved !== undefined && resolved.length > 0 ? resolved : "inherit";
}

/** Zwraca definicję pasującą do typu subagenta; dla typu nieznanego zwraca `undefined`, a rola przyjmuje nazwę typu. */
function resolveDefinition(registry: DefinitionRegistry | undefined, subagentType: string | undefined): AgentDefinition | undefined {
  if (registry === undefined || subagentType === undefined) return undefined;
  return registry.resolve(subagentType);
}

/** Prompt definicji (jej rola systemowa) poprzedza zadanie z wywołania narzędzia. */
function composePrompt(definition: AgentDefinition | undefined, task: string): string {
  if (definition === undefined || definition.prompt.trim().length === 0) return task;
  return definition.prompt.trim() + "\n\n---\n\n" + task;
}

/** Przenosi metadane definicji (opis, narzędzia, zakazy, źródło) na specyfikację uruchomienia. */
function applyDefinition(spec: AgentSpec, definition: AgentDefinition): void {
  if (definition.description.length > 0) spec.whenToUse = definition.description;
  if (definition.source !== undefined) spec.source = definition.source;
  if (definition.tools !== undefined) spec.tools = definition.tools;
  if (definition.disallowedTools !== undefined) spec.disallowedTools = definition.disallowedTools;
  if (definition.omitDanacoMd !== undefined) spec.omitDanacoMd = definition.omitDanacoMd;
  if (definition.modelInheritCap !== undefined) spec.modelInheritCap = definition.modelInheritCap;
  if (definition.cacheTtl !== undefined) spec.cacheTtl = definition.cacheTtl;
}

/**
 * Rozstrzyga poziom wysiłku specyfikacji: ustawienie z wejścia rozwiązywane jest względem poziomu
 * agenta nadrzędnego, a w razie jego braku stosowany jest poziom z definicji.
 *
 * @param toolInput Znormalizowane wejście narzędzia Agent.
 * @param parentEffort Poziom wysiłku agenta nadrzędnego.
 * @param definition Opcjonalna definicja agenta z poziomem wysiłku.
 * @returns Rozstrzygnięty poziom wysiłku albo wartość niezdefiniowana.
 */
function resolveSpecEffort(toolInput: AgentToolInput, parentEffort: Effort, definition: AgentDefinition | undefined): Effort | undefined {
  if (toolInput.effort !== undefined) return resolveEffort(parentEffort, toolInput.effort, true);
  return definition?.effort;
}

/**
 * Buduje specyfikację subagenta ze znormalizowanego wejścia, limitów, ustawień, poziomu wysiłku
 * agenta nadrzędnego oraz opcjonalnej definicji; przy włączonym forku zwraca specyfikację forka.
 *
 * @param toolInput Znormalizowane wejście narzędzia Agent.
 * @param limits Limity narzędzia Agent.
 * @param settings Ustawienia podsystemu agentów.
 * @param parentEffort Poziom wysiłku agenta nadrzędnego.
 * @param definition Opcjonalna definicja agenta.
 * @returns Specyfikacja subagenta.
 * @throws Błąd niepoprawnego argumentu, gdy forka nie da się zbudować przy wyłączonej funkcji forka.
 */
function buildSpec(toolInput: AgentToolInput, limits: AgentToolLimits, settings: AgentsSettings, parentEffort: Effort, definition?: AgentDefinition): AgentSpec {
  const spec: AgentSpec = {
    role: definition?.name ?? toolInput.subagentType ?? "general-purpose",
    modelCode: resolveModel(toolInput, limits, settings, definition),
    launchMode: "nested",
    isolation: "process",
    prompt: composePrompt(definition, toolInput.prompt),
  };
  if (definition !== undefined) applyDefinition(spec, definition);
  const effort = resolveSpecEffort(toolInput, parentEffort, definition);
  if (effort !== undefined) spec.effort = effort;
  if (toolInput.budget !== undefined) spec.budget = toolInput.budget;
  if (!toolInput.fork) return spec;
  const forkContext = spec.disallowedTools !== undefined ? { messages: [], parentDisallowedTools: spec.disallowedTools } : { messages: [] };
  const forked = buildForkSpec(spec, forkContext, limits.FORK_ENABLE);
  if (!forked.ok) throw new ToolError("invalid_argument", forked.error);
  return forked.value;
}

/**
 * Poddaje specyfikację kontroli uruchomienia: odmowa kończy się błędem uprawnienia, a zgoda
 * zwraca ewentualnie zmienioną specyfikację.
 *
 * @param spec Specyfikacja subagenta.
 * @param gate Opcjonalna kontrola uruchomienia.
 * @returns Specyfikacja po kontroli uruchomienia.
 * @throws Błąd uprawnienia, gdy kontrola uruchomienia odmówi zgody.
 */
function applyGate(spec: AgentSpec, gate: SpawnGate | undefined): AgentSpec {
  if (gate === undefined) return spec;
  const decision = gate.evaluate(spec);
  if (decision.type === "deny") throw new ToolError("permission", "Agent spawn was denied by a hook: " + decision.reason + ".");
  return decision.spec;
}

/**
 * Egzekwuje limity uruchomienia subagenta na podstawie bieżącego zużycia sesji: głębokość
 * zagnieżdżenia, współbieżność i liczbę agentów na sesję.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param limits Limity narzędzia Agent.
 * @returns Wartość pusta po pomyślnym sprawdzeniu limitów.
 * @throws Błąd limitu, gdy uruchomienie narusza któryś z limitów.
 */
function enforceLimits(context: ToolContext, limits: AgentToolLimits): void {
  const { store } = runtimeOf(context);
  const now = context.clock.now();
  const agents = store.all(now);
  const usage = { depth: currentDepth(context.env), concurrent: agents.filter((agent) => WORKING_STATES.includes(agent.state)).length, perSession: agents.length };
  const check = checkSpawnLimits(spawnLimitsOf(limits), usage);
  if (!check.allowed) throw new ToolError("limit", check.message, "Finish or stop a running agent, or raise the matching DANACO_AGENT limit.");
}

/**
 * Wyodrębnia wartość w formacie JSON z tekstu, próbując kolejno całego tekstu, zawartości bloku
 * kodu oraz fragmentu objętego nawiasami klamrowymi.
 *
 * @param text Tekst mogący zawierać wartość w formacie JSON.
 * @returns Odczytana wartość albo wartość niezdefiniowana, gdy nie uda się odczytać formatu JSON.
 */
function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const brace = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  const candidates = [trimmed];
  if (fence !== null) candidates.push((fence[1] ?? "").trim());
  if (brace >= 0 && end > brace) candidates.push(trimmed.slice(brace, end + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      continue;
    }
  }
  return undefined;
}

/**
 * Konfrontuje treść wyniku ze schematem wyjścia: wyodrębnia wartość w formacie JSON i sprawdza
 * obecność pól wymaganych, zwracając wartość strukturalną, ewentualną uwagę oraz znacznik
 * naruszenia.
 *
 * @param completion Wynik agenta z treścią.
 * @param schema Opcjonalny schemat wyjścia.
 * @returns Obiekt z wartością strukturalną, uwagą i znacznikiem naruszenia, zależnie od zgodności.
 */
function applyOutputSchema(completion: AgentCompletion, schema: OutputSchema | undefined): { structured?: unknown; note?: string; violation?: boolean } {
  if (schema === undefined) return {};
  const parsed = extractJson(completion.text);
  if (typeof parsed !== "object" || parsed === null) return { note: "Output did not contain JSON matching the requested schema.", violation: true };
  const required = Array.isArray(schema.schema["required"]) ? (schema.schema["required"] as string[]) : [];
  const missing = required.filter((key) => !(key in (parsed as Record<string, unknown>)));
  if (missing.length > 0) return { structured: parsed, note: "Structured output is missing required keys: " + missing.join(", ") + ".", violation: true };
  return { structured: parsed };
}

/**
 * Buduje kartę prezentacyjną wyniku synchronicznego z polami statusu, rodzaju dziecka, tokenów,
 * kosztu, możliwości kontynuacji oraz ewentualnego błędu.
 *
 * @param completion Wynik agenta.
 * @returns Karta prezentacyjna wyniku.
 */
function completionCard(completion: AgentCompletion): Card {
  const severity = completion.status === "completed" ? "success" : completion.status === "failed" ? "error" : "warning";
  const fields: KeyValueEntry[] = [
    { key: "status", value: completion.status, severity },
    { key: "child", value: completion.childKind },
    { key: "tokens", value: String(billableTokens(completion.accounting.usage)) },
    { key: "cost", value: completion.accounting.spent.costUsd.toFixed(2) + " USD" },
    { key: "continue", value: String(completion.canContinueAgent) },
  ];
  if (completion.error !== undefined) fields.push({ key: "error", value: completion.error, severity: "error" });
  return { title: "agent (" + completion.childKind + "): " + completion.status, id: "agent-sync", severity, fields };
}

/**
 * Składa wynik narzędzia dla trybu synchronicznego: konfrontuje treść ze schematem wyjścia i
 * buduje widok, dane strukturalne oraz opis tekstowy, oznaczając niepowodzenie albo naruszenie
 * schematu jako błąd.
 *
 * @param completion Wynik agenta.
 * @param schema Opcjonalny schemat wyjścia.
 * @returns Wynik narzędzia dla trybu synchronicznego.
 */
function syncResult(completion: AgentCompletion, schema: OutputSchema | undefined): ToolResult {
  const applied = applyOutputSchema(completion, schema);
  const data: Record<string, unknown> = { completion };
  if (applied.structured !== undefined) data["structured"] = applied.structured;
  const note = applied.note !== undefined ? "\n\n[" + applied.note + "]" : "";
  const failed = completion.status !== "completed" || applied.violation === true;
  return { view: viewModel(withId(cards([completionCard(completion)]), "agents")), data, text: completion.text + note, isError: failed };
}

/**
 * Składa wynik narzędzia dla trybu w tle: buduje widok i dane strukturalne z identyfikatorem i
 * numerem agenta oraz opis tekstowy wskazujący odczyt wyniku narzędziem odczytu.
 *
 * @param agentId Identyfikator uruchomionego agenta.
 * @param number Numer agenta w bieżącej sesji.
 * @param spec Specyfikacja subagenta z rolą.
 * @returns Wynik narzędzia dla trybu w tle.
 */
function backgroundResult(agentId: string, number: number, spec: AgentSpec): ToolResult {
  const entries: KeyValueEntry[] = [
    { key: "agent", value: "#" + String(number) },
    { key: "agentId", value: agentId },
    { key: "role", value: spec.role },
    { key: "mode", value: "background" },
  ];
  return {
    view: viewModel(withId(keyValue(entries), "agents")),
    data: { agentId, number, role: spec.role },
    text: "Agent #" + String(number) + " started in the background (role " + spec.role + "); read its result with AgentResult.",
  };
}

/**
 * Realizuje logikę narzędzia Agent: waliduje wejście, rozstrzyga cel izolacji zdalnej na podstawie
 * konfiguracji celu wykonania (brak celu albo wyłączenie funkcji kończy się jawnym błędem
 * niedostępności), sprawdza uprawnienie i limity, buduje specyfikację pod kontrolą uruchomienia, a następnie
 * uruchamia subagenta synchronicznie albo w tle.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param context Kontekst wywołania narzędzia.
 * @param deps Zależności wymienne narzędzia Agent.
 * @returns Wynik narzędzia dla trybu synchronicznego albo w tle.
 * @throws Błąd niedostępności, uprawnienia, limitu albo niepoprawnego argumentu zgodnie z walidacją i kontrolą uruchomienia.
 */
async function runAgent(input: Record<string, unknown>, context: ToolContext, deps: AgentToolDeps): Promise<ToolResult> {
  const settings = readAgentsSettings(context.env);
  const limits = readAgentToolLimits(context.env);
  const toolInput = readAgentToolInput(input, context, settings, limits);
  if (toolInput.isolation === "remote") resolveRemoteExecution(context.env, limits.REMOTE_ENABLE);
  await requirePermission(context, "Agent", "exec", input, toolInput.cwd);
  enforceLimits(context, limits);
  const parentEffort = readAgentConfig(context.env).DEFAULT_EFFORT as Effort;
  const definition = resolveDefinition(deps.definitions, toolInput.subagentType);
  const spec = applyGate(buildSpec(toolInput, limits, settings, parentEffort, definition), deps.spawnGate);
  const launcher = deps.launcher(context);
  if (toolInput.runMode === "sync") {
    const completion = await runSynchronous(launcher, spec, toolInput, context.signal, limits.SYNC_WAIT_MAX_S);
    return syncResult(completion, toolInput.outputSchema);
  }
  const launched = await launcher.launchBackground(spec, toolInput);
  return backgroundResult(launched.agentId, launched.number, spec);
}

/**
 * Buduje tekst opisu narzędzia Agent prezentowany w jego definicji.
 *
 * @returns Tekst opisu narzędzia Agent.
 */
function agentDescriptionText(): string {
  return "Launches a subagent in one call: synchronous (run_in_background=false, result returns to the conversation with status completed) or background (run_in_background=true, read later with AgentResult). Supports fork (inherits the parent conversation without raising permissions), isolation (stdio, worktree, remote), a per-call budget, nesting and concurrency limits, and an optional output schema for a machine-readable result.";
}

/**
 * Buduje definicję narzędzia Agent wraz z opisem i schematem wejścia, w którym granice długości i
 * limity pól pochodzą z przekazanych ustawień; zależności wymienne wiązane są z funkcją
 * wykonawczą.
 *
 * @param settings Ustawienia podsystemu agentów z granicami długości i limitami pól.
 * @param deps Zależności wymienne narzędzia Agent.
 * @returns Definicja narzędzia Agent.
 */
function agentTool(settings: AgentsSettings, deps: AgentToolDeps): ToolDefinition {
  return {
    name: "Agent",
    title: "Launch a subagent",
    description: agentDescriptionText(),
    inputSchema: flatSchema({
      prompt: { type: "string", minLength: settings.TASK_MIN_CHARS, maxLength: settings.TASK_MAX_CHARS, description: "Self-sufficient task for the subagent: goal, scope, prohibitions, absolute paths, expected result. Default: none (required)." },
      subagent_type: { type: "string", maxLength: settings.MODEL_MAX_CHARS, description: "Agent type or definition name. Default: general-purpose." },
      name: { type: "string", maxLength: settings.DESCRIPTION_MAX_CHARS, description: "Teammate name; present only for team members. Default: none (plain subagent)." },
      description: { type: "string", maxLength: settings.DESCRIPTION_MAX_CHARS, description: "Short description for the agent list. Default: none." },
      run_in_background: { type: "boolean", description: "true runs in the background (AgentResult later); false runs synchronously and returns the result now. Default: background unless DANACO_AGENT_SYNC_DEFAULT is set." },
      fork: { type: "boolean", default: false, description: "Fork inherits the parent conversation context without raising permissions. Default: false." },
      isolation: { type: "string", enum: [...ISOLATIONS], description: "Execution isolation: stdio, worktree or remote. Default: stdio." },
      cwd: { type: "string", maxLength: settings.DIRECTORY_MAX_CHARS, description: "Working directory as an absolute path. Default: the working directory of this session." },
      model: { type: "string", maxLength: settings.MODEL_MAX_CHARS, description: "Agent model short name or full identifier. Default: inherited or the account default." },
      effort: { type: "string", enum: [...EFFORT_SETTINGS], description: "Model effort: an absolute level (low..max) or lower/higher relative to the parent. Default: inherited." },
      max_turns: { type: "integer", minimum: 0, maximum: settings.MAX_TURNS, default: 0, description: "Turn limit of the agent. Default: 0 (no limit)." },
      budget: { type: "object", description: "Budget object with optional tokens, costUsd, toolCalls, wallclockSeconds; the agent stops once any is exceeded. Default: none." },
      output_schema: { type: "object", description: "JSON Schema (or {schema, strict}) that the synchronous result is parsed and validated against. Default: none." },
      write_scope: { type: "array", items: { type: "string", minLength: 1 }, description: "The only directories the agent writes to, disjoint from working agents. Default: none." },
    }, ["prompt"]),
    sideEffects: "exec",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    run: (input, context) => runAgent(input, context, deps),
  };
}

export {
  agentTool,
  applyGate,
  applyOutputSchema,
  buildSpec,
  composePrompt,
  enforceLimits,
  extractJson,
  parseBudget,
  parseOutputSchema,
  readAgentToolInput,
  resolveDefinition,
  resolveModel,
  runAgent,
};
export type { AgentLauncherFactory, AgentToolDeps };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
