// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/agent-session.ts
// Responsibility:   moduł składa gotowe sektory w działającą sesję Code CLI, obejmującą ustawienia, logowanie, klient API, narzędzia z kontrolą uprawnień, plan cache oraz historię rozmowy. Hooki działają przy starcie sesji, przy każdej wiadomości oraz przed i po każdym narzędziu.
// Dependencies:     moduł korzysta z szerokiej warstwy produktu, w tym sektorów config, sdk, auth, api, agents, cache, core, tools, hooks, session, programs, skills, plugins, memory, output-styles i view oraz z pozostałych modułów warstwy pętli agenta.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { join } from "node:path";
import { homedir, userInfo } from "node:os";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { createClient } from "@danaco-code-cli/sdk/client.ts";
import { NOT_LOGGED_IN_MESSAGE, createApiSession } from "../api/session.ts";
import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";
import { AgentRegistry } from "../agents/registry.ts";
import type { Client } from "@danaco-code-cli/sdk/client.ts";
import type { Message, MessageCreateParams, MessageParam, ToolDefinition as WireToolDefinition } from "@danaco-code-cli/sdk/types.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import { createCacheRequestContext, resolveCacheKeys } from "../cache/index.ts";
import type { CacheKeys } from "../cache/index.ts";
import { catalogWindowInfo, contextReport, loadModelCatalog, resolveCoreConfig } from "../core/index.ts";
import type { ContextReport, WindowSetting } from "../core/index.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "../tools/registry.ts";
import { configureWorkflow } from "../tools/workflow/workflow-tool.ts";
import { workflowRunnerFor } from "../tools/workflow/wiring.ts";
import { builtinWorkflowScripts } from "../tools/workflow/builtin-scripts.ts";
import type { PermissionDecision, PermissionRequest, ToolRegistry } from "../tools/tool.ts";
import { nativeSessions } from "../tools/native-adapter/session.ts";
import type { Delivered } from "../tools/native-adapter/contract.ts";
import { catalogWire, deferredTools, startCatalog, withStartCatalog } from "../tools/native-adapter/catalog.ts";
import { metaTools } from "../tools/meta/index.ts";
import type { DeferredTool } from "../tools/meta/index.ts";
import { interactionTools } from "../tools/interaction/index.ts";
import type { AskHandler } from "../tools/interaction/index.ts";
import { planTools } from "../tools/plan/index.ts";
import { conversationTools } from "../tools/conversation/index.ts";
import type { ConversationPorts } from "../tools/conversation/index.ts";
import { askConversationPorts, askHostRequestPorts } from "./conversation-ports.ts";
import { autoMemoryPort, memoryTools, workspaceTools } from "../tools/workspace/index.ts";
import type { WorkspacePorts } from "../tools/workspace/index.ts";
import { CodeApiClient } from "../cloud/client.ts";
import { designTools } from "../tools/design/tools.ts";
import { hostRequestTools } from "../tools/host/requests.ts";
import type { HostRequestPorts } from "../tools/host/requests.ts";
import { runnerTools } from "../tools/runners/index.ts";
import type { RunnerPorts } from "../tools/runners/index.ts";
import { artifactTools } from "../tools/artifacts/index.ts";
import { TriggerStore, projectAndTriggerTools, startTriggerServer } from "../tools/projects/index.ts";
import type { ProjectPorts, TriggerDispatch, TriggerPorts, TriggerServer } from "../tools/projects/index.ts";
import { CONVERSATION_AREA, postInbox, setSessionGoal } from "../tools/conversation/index.ts";
import type { PlanController } from "../tools/plan/index.ts";
import { extractionPrompt } from "../tools/native-adapter/prototype-fields.ts";
import type { FetchExtractor } from "../tools/native-adapter/prototype-fields.ts";
import { resolveModel } from "@danaco-code-cli/config/models.ts";
import type { StartCatalog } from "../tools/native-adapter/catalog.ts";
import { isNativeTool } from "../tools/native-adapter/tools.ts";
import { CHILD_LABEL, followChild, isChildCall } from "../tools/bindings/agents/listing.ts";
import { readSettings as readNativeSettings } from "../tools/native/core/index.ts";
import type { PluginRegistry } from "../plugins/loader.ts";
import { markdown, viewModel } from "../view/index.ts";
import type { ViewModel } from "../view/index.ts";
import { createEngineHooks } from "../hooks/session-hooks.ts";
import type { EngineHooks, SessionStartSource } from "../hooks/session-hooks.ts";
import { DanacoError, ok } from "@danaco-code-cli/shared/index.ts";
import { readEngineKeys } from "./keys.ts";
import type { EngineKeys } from "./keys.ts";
import { runLoop } from "./loop.ts";
import { createContextManagement } from "./context-management.ts";
import { openCompactor } from "./compactor.ts";
import type { CompactRequest, CompactionOutcome } from "./compactor.ts";
import { DeliveryInbox } from "./deliveries.ts";
import { createHostWorks, fixedInput, withoutFixed } from "./host-work.ts";
import type { HostOutcome, HostWorks } from "./host-work.ts";
import { createNativeLink } from "./native-link.ts";
import { createEngineTelemetry } from "./telemetry-link.ts";
import { runProvisioning } from "./provisioning-step.ts";
import type { ProvisioningStepDeps } from "./provisioning-step.ts";
import type { TelemetryProvider, ToolSample } from "../telemetry/index.ts";
import { loopSignals, releaseLoopSignals } from "./signals.ts";
import type { LoopSignals } from "./signals.ts";
import { conversationFor, createConversation, registerConversation, releaseConversation } from "./conversation.ts";
import { nativeCall, readChain, sessionPorts, transcriptLedger } from "../session/rewind.ts";
import type { Rewinder } from "../session/rewind.ts";
import { resumeConversation, resumeInput, sessionModel } from "../session/resume.ts";
import type { RestoredSession, SessionRecord } from "../session/resume.ts";
import { connectOperator } from "./operator-link.ts";
import { operatorSessions } from "../operator/session.ts";
import { createCacheInspector } from "../cache/inspection.ts";
import type { CacheInspection } from "../cache/inspection.ts";
import { createMarkerSelector, plannerName } from "../cache/planner-select.ts";
import { SNAPSHOT_FILE } from "../cache/request-snapshot.ts";
import { TurnDriver } from "./turns.ts";
import type { FinishedTurn, SendOptions, TurnRecord, WakePort } from "./turns.ts";
import { connectPrograms } from "../programs/connectors.ts";
import type { ProgramConnectors } from "../programs/connectors.ts";
import { registryTools, scopedRoots } from "../programs/index.ts";
import type { McpToolsRuntime } from "../programs/index.ts";
import { mcpTools } from "../tools/mcp/index.ts";
import {
  loadSkills,
  skillTool,
  SKILLS,
  skillDirectoriesFromEnv,
  bundledSkillsDirectory,
  resolveOverrides,
  catalogTools,
} from "../skills/index.ts";
import {
  PLUGINS,
  buildSources,
  createPluginHost,
  registryMcp,
  toInitPlugin,
  nodePluginFs,
  pluginModelTools,
  loadMarketplaces,
  registerPluginHooks,
} from "../plugins/index.ts";
import type { InitPluginView, RegisteredPluginHooks } from "../plugins/index.ts";
import type { ServerRequestConsent } from "../programs/index.ts";
import { readGroup, isGroupEnabled, memberName } from "@danaco-code-cli/config/index.ts";
import { openInstructions } from "./instructions.ts";
import { segmentTexts } from "../memory/instructions.ts";
import type { InstructionsView } from "./instructions.ts";
import { composeSystemPrompt } from "../cache/system-blocks.ts";
import { SYSTEM_PROMPT_DYNAMIC_BOUNDARY } from "../core/prompt-assembly.ts";
import {
  DEFAULT_STYLE_NAME,
  StyleReminders,
  buildOutputStyleRegistry,
  composeStyledSystem,
  listOutputStyles,
  loadOutputStyleDirectory,
  resolveOutputStyle,
  resolveOutputStyleConfig,
} from "../output-styles/index.ts";
import type { OutputStyle, OutputStyleEntry } from "../output-styles/index.ts";
import { diskPorts, openSessionStore } from "../session/store.ts";
import type { SessionEntrypoint, SessionLaunch } from "../session/types.ts";
import type { EnvelopedEvent } from "../core/event.ts";
import { createCacheSession } from "../cache/session-ledger.ts";
import { BASELINE_FILE } from "../cache/baseline.ts";
import { settledUsage } from "@danaco-code-cli/sdk/usage.ts";
import type { LoopEvents, LoopOptions, LoopResult, PrepareHint, RequestBase, SentRequest, ToolCall, ToolOutcome } from "./loop.ts";
import { classifierModelPort } from "./classifier-port.ts";
import type { ClassifierModelPort } from "../permissions/types.ts";
import { openAutoMemory } from "../memory/auto-memory.ts";
import type { AutoMemory } from "../memory/auto-memory.ts";

/** Typ opisuje funkcję rozstrzygającą wywołania narzędzi wymagające zgody Operatora. */
type PermissionFn = (request: PermissionRequest) => Promise<PermissionDecision>;

const AGENT_TOOL = "Agent";
const HOST_RECEIPT = " (wynik nadejdzie zdarzeniem doręczenia)";
/** Narzędzia przebudowy, których jedynym działaniem jest oczekiwanie; nie są oferowane modelowi. */
const WAITING_TOOLS: readonly string[] = ["WaitForMcpServers"];

/**
 * `permission` rozstrzyga wywołania wymagające zgody, `emit` odbiera widoki postępu narzędzi i
 * komunikaty hooków, a `group` wskazuje grupę sesji, której aktywne konto uwierzytelnia żądania.
 */
interface EngineOptions {
  env: EnvSource;
  cwd: string;
  permission: PermissionFn;
  emit?(view: ViewModel): void;
  model?: string;
  hooks?: EngineHooks;
  // Tryb usługi musi wystartować bez konta, bo klient okienkowy loguje użytkownika już po
  // starcie.
  allowNoAuth?: boolean;
  agents?: AgentRegistry;
  // Pole określa sposób otwarcia sesji; domyślnie otwierana jest nowa sesja z zapisem na dysk.
  launch?: SessionLaunch;
  entrypoint?: SessionEntrypoint;
  group?: string;
  // Źródło zapytania wątku głównego w łańcuchu TTL cache; tryb usługi podaje `sdk`.
  querySource?: string;
  // Odbiera port modelu klasyfikatora uprawnień, gdy klient API sesji jest gotowy.
  onClassifierPort?(port: ClassifierModelPort): void;
  // Pytania AskUserQuestion do Operatora; bez portu narzędzie nie jest oferowane modelowi.
  ask?: AskHandler;
  // Tryb planu w stanie uprawnień sesji dla EnterPlanMode i ExitPlanMode; bez portu narzędzia nie są oferowane.
  plan?: PlanController;
  // Porty hosta narzędzi rozmowy (doręczanie wiadomości, powiadomienia, zakończenie rozmowy, zgłoszenia jakości);
  // decyzję o celu i wybór roli bez portu własnego obsługuje port `ask`.
  conversation?: ConversationPorts;
  // Dostawca telemetrii sesji; bez niego powstaje ze zmiennych DANACO_TELEMETRY_*, a przy ich braku jest pusty.
  telemetry?: TelemetryProvider;
  // Zależności kroku provisioningu przy starcie; bez nich krok używa zależności produkcyjnych.
  provisioning?: ProvisioningStepDeps;
}

/**
 * Fasada działającej sesji Code CLI. Udostępnia metadane sesji, rejestr narzędzi i agentów, prowadzenie
 * tur rozmowy, doręczenia zadań w tle, kompakcję na żądanie, przeładowanie podsystemów oraz wgląd w
 * cache i zajętość kontekstu.
 */
interface Engine {
  model: string;
  session: { id: string; dir: string };
  toolNames: string[];
  hooks: EngineHooks;
  group: string;
  // Tryb usługi dokłada w trakcie sesji narzędzia serwerów MCP klienta i czyta rejestr agentów.
  tools: ToolRegistry;
  agents: AgentRegistry;
  programs: ProgramConnectors;
  skills: string[];
  // Pole zawiera załadowane pluginy w kształcie wiersza init protokołu usługi.
  plugins: InitPluginView[];
  /** Pole udostępnia instrukcje projektu sesji, czyli pliki, segmenty warstw instrukcji i przeładowanie. */
  instructions: InstructionsView;
  /**
   * Tura z wiadomości Operatora; po niej biegną tury ze zdarzeń zadań w tle, o ile `follow` nie ma wartości `false`.
   * `uuid` to identyfikator wiersza klienta usługi, którym żądanie `rewind_conversation` wskazuje turę.
   */
  send(text: string, events: LoopEvents, signal: AbortSignal, options?: SendOptions & { uuid?: string }): Promise<LoopResult>;
  /** Jedna tura ze zdarzeń doręczenia czekających na agenta; `undefined`, gdy nic nie czeka. */
  resume(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  settle(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  wake: WakePort;
  /** Metoda przekazuje warstwie prezentacji zdarzenia doręczenia kontekstu agenta w chwili ich nadejścia. */
  /** `inContext` ma wartość `false` dla zdarzeń wyłącznie dla Operatora. */
  onDelivery(listener: (delivered: Delivered, inContext: boolean) => void): () => void;
  signals: LoopSignals;
  turns(): readonly TurnRecord[];
  /** Pole udostępnia pamięć automatyczną sesji, czyli tryb, wpisy, polecenie `/memory` i wyciąg po turze. */
  memory: AutoMemory;
  /** Zamyka narzędzia sesji: zadania w tle, procesy usługowe i zadania odroczone. */
  close(reason?: string): Promise<void>;
  setModel(model: string): void;
  /** Metoda wykonuje kompakcję na żądanie w kolejce tur: pełną z instrukcjami albo częściową od tury `turn` w kierunku `direction`. */
  compact(request: CompactRequest, events: LoopEvents, signal: AbortSignal): Promise<CompactionOutcome>;
  // Przeładowanie podsystemów na żądanie polecenia; zwraca komunikat dla operatora.
  reloadPlugins(): string;
  reloadSkills(): string;
  /** Zapisuje cel sesji ustawiony poleceniem `/goal` (plik `conversation/goal.json`). */
  setGoal(goal: string): void;
  /** Zmienia styl odpowiedzi poleceniem `/output-style`; nieznana nazwa pozostawia styl bieżący. Zwraca komunikat dla Operatora. */
  setOutputStyle(style: string): string;
  /** Metoda zwraca wykaz dostępnych stylów odpowiedzi z opisem, pochodzeniem i oznaczeniem stylu bieżącego. */
  outputStyles(): OutputStyleEntry[];
  /** Metoda zwraca cache promptu sesji dla Operatora, czyli stan z dziennika i panel liczony na żądanie. */
  cache(): CacheInspection;
  /** Metoda zwraca zajętość kontekstu wobec okna modelu i progu autokompakcji. */
  context(): SessionContext;
  /** Ustawia okno autokompakcji sesji; zwraca komunikat dla Operatora. */
  setAutoCompact(tokens: number): string;
  /** Pole zawiera stan wznowienia sesji i ma wartość `undefined` dla sesji nowej. */
  readonly restored: RestoredSession | undefined;
  /** Metoda uruchamia turę kontynuacji tury przerwanej końcem poprzedniego procesu bez wiadomości Operatora i zwraca `undefined`, gdy kontynuacji brak. */
  continueInterrupted(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  rewind: Rewinder;
  record(entry: SessionRecord): void;
  /** Metoda zwraca sposób otwarcia nowej sesji poleceniem `/clear` z tą sesją jako rodzicem. */
  clearLaunch(): SessionLaunch;
}

/** Raport zajętości kontekstu rozszerzony o nazwę modelu oraz informację o włączeniu kompakcji. */
interface SessionContext extends ContextReport {
  model: string;
  compactEnabled: boolean;
}

/** Funkcja zwraca narzędzia natywne wywołane w wiadomościach, w kolejności pierwszego wywołania. */
function nativeToolsIn(messages: readonly MessageParam[], registry: ToolRegistry): string[] {
  const names = new Set<string>();
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const block of message.content) {
      const tool = block.type === "tool_use" ? registry.get(block.name) : undefined;
      if (tool !== undefined && isNativeTool(tool)) names.add(tool.name);
    }
  }
  return [...names];
}

/** Wyznacza źródło startu sesji dla hooka SessionStart na podstawie sposobu otwarcia sesji. */
function startSourceOf(launch: SessionLaunch | undefined): SessionStartSource {
  if (launch?.kind === "resume") return "resume";
  return launch?.clearOf === undefined ? "startup" : "clear";
}

/** Koniec ostatniej zakończonej tury wczytanej sesji; brak tur daje `undefined`. */
function lastTurnEnd(turns: readonly TurnRecord[]): number | undefined {
  const ends = turns.flatMap((turn) => (turn.endedAt === null ? [] : [turn.endedAt]));
  return ends.length === 0 ? undefined : Math.max(...ends);
}

/** Przycina tekst do zadanej długości, dołączając informację o liczbie pominiętych znaków. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + `\n[output truncated: ${text.length - max} more characters]`;
}

type ToolCallResult = Awaited<ReturnType<typeof runBuiltinTool>>;

/** Błąd narzędzia wraca do modelu jako wynik z oznaczeniem błędu, a nie jako wyjątek. */
function hostOutcome(result: ToolCallResult): HostOutcome {
  if (!result.ok) {
    const hint = result.error.hint ? `\n${result.error.hint}` : "";
    return { text: `${result.error.code}: ${result.error.message}${hint}`, isError: true };
  }
  const value = result.value;
  const text = value.text ?? (value.data === undefined ? "(no output)" : JSON.stringify(value.data));
  return { text, isError: value.isError === true, data: value.data, view: value.view };
}

/** Numer agenta uruchomionego narzędziem Agent; jego koniec przychodzi osobnym zdarzeniem `sub-N`. */
function childOf(tool: string, outcome: HostOutcome): number | undefined {
  if (tool !== AGENT_TOOL || outcome.isError) return undefined;
  const data = outcome.data as { number?: unknown } | undefined;
  return typeof data?.number === "number" ? data.number : undefined;
}

/** Narzędzia natywne wracają potwierdzeniem rdzenia; pozostałe wykonują się w tle jako prace `host-N`. */
function toolExecutor(
  registry: ToolRegistry,
  options: EngineOptions,
  session: { id: string; dir: string },
  keys: EngineKeys,
  host: HostWorks,
  hookVariables: () => Record<string, string> = () => ({}),
  sample: (sample: ToolSample) => void = () => {},
  cwd: () => string = () => options.cwd,
): (call: ToolCall, signal: AbortSignal) => Promise<ToolOutcome> {
  const context = (signal: AbortSignal, emit = options.emit ?? (() => {})) =>
    createToolContext({ env: { ...options.env, ...hookVariables() }, cwd: cwd(), signal, session, emit, permission: options.permission });
  const follow = (number: number): void =>
    void host.submit(AGENT_TOOL, async (signal) => hostOutcome(ok(await followChild(number, context(signal, () => {})))), CHILD_LABEL + String(number));
  const background = (call: ToolCall): ToolOutcome => {
    const submittedAt = Date.now();
    const id = host.submit(call.name, async (signal) => {
      const startedAt = Date.now();
      const outcome = hostOutcome(await runBuiltinTool(registry, call.name, fixedInput(call.name, call.input), context(signal)));
      const endedAt = Date.now();
      sample({ tool: call.name, queuedMs: startedAt - submittedAt, runMs: endedAt - startedAt, totalMs: endedAt - submittedAt, error: outcome.isError });
      const child = childOf(call.name, outcome);
      if (child !== undefined) follow(child);
      return outcome;
    });
    return { content: id + HOST_RECEIPT, isError: false };
  };
  return async (call, signal) => {
    const tool = registry.get(call.name);
    if (tool !== undefined && (!isNativeTool(tool) || isChildCall(call.name, call.input))) return background(call);
    const startedAt = Date.now();
    const outcome = hostOutcome(await runBuiltinTool(registry, call.name, call.input, context(signal)));
    const elapsed = Date.now() - startedAt;
    sample({ tool: call.name, runMs: elapsed, totalMs: elapsed, error: outcome.isError });
    return { content: clip(outcome.text, keys.toolResultMaxChars), isError: outcome.isError };
  };
}

/** Buduje listę definicji narzędzi dla modelu, usuwając parametry o wartości stałej. */
function wireTools(registry: ToolRegistry): WireToolDefinition[] {
  return registry.wire().map((tool) =>
    withoutFixed({
      name: tool.name,
      description: tool.description,
      input_schema: { ...tool.input_schema },
    }),
  );
}

/** Pluginy narzędzi wbudowanych załadowane przez mechanizm pluginów Code CLI. */
function loadedBuiltinPlugins(registry: PluginRegistry): Set<string> {
  return new Set(registry.plugins.filter((plugin) => plugin.origin === "builtin").map((plugin) => plugin.name));
}

/** Narzędzia natywne pluginów niezaładowanych przez Code CLI znikają z rejestru sesji. */
function withholdUnloaded(registry: ToolRegistry, catalog: StartCatalog): void {
  for (const tool of registry.list()) if (isNativeTool(tool) && !catalog.pluginOf.has(tool.name)) registry.unregister(tool.name);
}

/**
 * Wyłącznie treść systemowa Danaco; literał tożsamości toru subskrypcji dokłada sektor SDK jako
 * pierwszy blok `system`. Część stała leży przed markerem granicy, katalog roboczy i platforma za
 * nim, a instrukcje projektu (`DANACO.md`) na końcu, o ile istnieją, kolejnymi segmentami warstw w osobnych
 * blokach; marker usuwa plan cache.
 */
function systemPrompt(keys: EngineKeys, cwd: string, instructions: string | readonly string[] = "", boundaryMarker = SYSTEM_PROMPT_DYNAMIC_BOUNDARY): string {
  return composeSystemPrompt({ stable: [keys.systemPrompt], dynamic: [`Working directory: ${cwd}\nPlatform: ${process.platform}`], instructions }, boundaryMarker);
}

/**
 * Część stała treści systemowej z uwzględnieniem stylu odpowiedzi: styl jawny dodaje wydzieloną sekcję
 * z zasadą pierwszeństwa i może zdjąć instrukcje kodu, a styl domyślny (null) zostawia prompt bazowy
 * bez zmian. Składanie sekcji wykonuje moduł stylów odpowiedzi.
 */
function styledSystemBase(keys: EngineKeys, style: OutputStyle | null): string {
  return composeStyledSystem(keys.systemPrompt, style);
}

/**
 * Dokłada instrukcję obsługi narzędzi za promptem systemowym. Instrukcja jest osobną funkcją silnika: prompt
 * systemowy zastępuje flaga --system-prompt, a instrukcja narzędzi zostaje zawsze; pusta instrukcja nie dodaje sekcji.
 */
function withToolPrompt(base: string, toolPrompt: string): string {
  return toolPrompt.trim() === "" ? base : `${base}\n\n${toolPrompt}`;
}

/** Aktywny styl odpowiedzi wraz z jego nazwą kanoniczną i komunikatem o nieznanej nazwie przy starcie sesji. */
interface ChosenOutputStyle {
  name: string;
  style: OutputStyle | null;
  notice: string | undefined;
}

/**
 * Rozstrzyga nazwę stylu odpowiedzi przy starcie sesji. Nazwa spoza rejestru nie jest ignorowana po cichu:
 * wynik zawiera styl domyślny oraz komunikat z żądaną nazwą, podpowiedzią, listą dostępnych stylów i
 * informacją o obowiązywaniu stylu domyślnego.
 */
function chooseOutputStyle(registry: ReturnType<typeof buildOutputStyleRegistry>, requested: string): ChosenOutputStyle {
  const resolution = resolveOutputStyle(registry, requested);
  if (resolution.kind === "resolved") return { name: resolution.name, style: resolution.style, notice: undefined };
  return { name: DEFAULT_STYLE_NAME, style: null, notice: `${resolution.message} Obowiązuje styl domyślny (${DEFAULT_STYLE_NAME}).` };
}

/**
 * Buduje rejestr stylów odpowiedzi z warstw konta i projektu oraz zbiera ostrzeżenia z odczytu plików
 * stylów, w tym o plikach pominiętych z powodu rozmiaru, braku treści albo zastrzeżonej nazwy.
 */
function buildSessionOutputStyleRegistry(config: ReturnType<typeof resolveOutputStyleConfig>, cwd: string, accountConfigDir: string): {
  registry: ReturnType<typeof buildOutputStyleRegistry>;
  warnings: string[];
} {
  const user = loadOutputStyleDirectory(join(accountConfigDir, config.directory), "user", config.maxFileBytes);
  const project = loadOutputStyleDirectory(join(cwd, config.directory), "project", config.maxFileBytes);
  const registry = buildOutputStyleRegistry({ user: user.styles, project: project.styles });
  return { registry, warnings: [...user.warnings, ...project.warnings] };
}

/**
 * Funkcja tworzy i uruchamia sesję Code CLI na podstawie opcji środowiska. Przy starcie wykonuje obowiązkowe
 * dociągnięcie komponentów, gdy skonfigurowano DANACO_PROVISIONING_*, i uruchamia dostawcę telemetrii
 * zgodnie z DANACO_TELEMETRY_*, zamykanego razem z sesją. Rozwiązuje adres interfejsu danaco-code i
 * logowanie użytkownika Danaco, katalog modeli, rejestr narzędzi z kontrolą uprawnień, instrukcje
 * projektu oraz potok kompakcji, a następnie zwraca fasadę sesji. Żądania modeli trafiają wyłącznie na adres
 * `/v1/messages` interfejsu z tokenem użytkownika. Brak adresu kończy się błędem `ERR_API_URL_MISSING`.
 * Brak logowania kończy się błędem `ERR_ENGINE_NO_AUTH`.
 *
 * @param options Opcje sesji obejmujące środowisko, katalog roboczy, funkcję uprawnień oraz hooki.
 * @returns Fasada działającej sesji Code CLI.
 */
async function createEngine(options: EngineOptions): Promise<Engine> {
  const keys = readEngineKeys(options.env);
  const sectorKeys = readSectorKeys(options.env);
  const group = options.group ?? "default";
  // Katalog domowy sesji pochodzi ze środowiska sesji, aby konta, dzienniki żądań i stan hooków trafiały tam, gdzie wskazuje HOME sesji.
  const home = options.env["HOME"] ?? homedir();
  // Obowiązkowe dociągnięcie komponentów przy starcie, gdy skonfigurowano DANACO_PROVISIONING_*; bez konfiguracji bez skutku.
  await runProvisioning(options.env, options.provisioning);
  const telemetry = createEngineTelemetry(options.env, options.telemetry);
  // Wszystkie żądania Code CLI idą do interfejsu danaco-code z tokenem użytkownika Danaco; brak adresu albo logowania kończy start błędem.
  const api = await createApiSession({ env: options.env, home, allowPending: options.allowNoAuth === true });
  const noAuth = (): DanacoError => new DanacoError("ERR_ENGINE_NO_AUTH", NOT_LOGGED_IN_MESSAGE);
  const client: Client = await createClient({
    keys: sectorKeys,
    auth: { kind: "accounts", source: api.authSource, url: api.url },
    fetch: api.fetch,
  });
  const registered = createBuiltinRegistry(options.env);
  if (!registered.ok) throw registered.error;
  const registry = registered.value;
  // Katalog konfiguracji konta przechowuje stan hooków, porty programów i warstwę stylów odpowiedzi konta.
  const accountConfigDir = resolvePlatformPaths({ env: options.env, homeDir: home }).configHome;
  // Styl odpowiedzi: rejestr z warstw konta i projektu oraz wybór ze zmiennej; polecenie /output-style go zmienia.
  const outputStyleConfig = resolveOutputStyleConfig(options.env);
  const outputStyleBuilt = buildSessionOutputStyleRegistry(outputStyleConfig, options.cwd, accountConfigDir);
  const outputStyleRegistry = outputStyleBuilt.registry;
  const outputStyleChosen = chooseOutputStyle(outputStyleRegistry, outputStyleConfig.selected);
  let outputStyle = outputStyleChosen.style;
  let outputStyleName = outputStyleChosen.name;
  // Przypomnienia o stylu trafiają do rozmowy na początku tury, po kompakcji i po zmianie stylu.
  const styleReminders = new StyleReminders(outputStyleName);
  const styleNotices = [...outputStyleBuilt.warnings, ...(outputStyleChosen.notice === undefined ? [] : [outputStyleChosen.notice])];
  for (const text of styleNotices) options.emit?.(viewModel(markdown(text), { source: "output-style" }));
  // Zmienne środowiska narzędzi i agentów w tle niosą styl obowiązujący w sesji, także po zmianie poleceniem.
  const sessionVariables = (): Record<string, string> => ({ ...hooks.variables(), [memberName("OUTPUT_STYLE", "SELECTED")]: outputStyleName });
  // Pluginy: odkrycie katalogów i kontenerów, rejestr i komponenty; wyłącznik grupy wyłącza odkrywanie.
  const pluginFs = nodePluginFs();
  const pluginValues = readGroup(PLUGINS, options.env);
  const pluginSources = isGroupEnabled(PLUGINS, options.env)
    ? buildSources({ configDirs: pluginValues.DIRS, cacheDir: pluginValues.CACHE_DIR !== "" ? pluginValues.CACHE_DIR : join(resolvePlatformPaths({ env: options.env, homeDir: home }).dataHome, "plugins"), marketplaceDirs: pluginValues.MARKETPLACES })
    : { pluginDirs: [], containerDirs: [] };
  const pluginHost = createPluginHost({ sources: pluginSources, enabled: pluginValues.ENABLED, projectDir: options.cwd, fs: pluginFs });
  const pluginSkillSource = { skillDirectories: () => pluginHost.registry().plugins.flatMap((plugin) => plugin.components.skillDirs) };
  // Wykaz startowy obejmuje wyłącznie pluginy wbudowane załadowane przez mechanizm pluginów; pole `tools` zostaje bez opisów.
  const toolCatalog = startCatalog(options.env, loadedBuiltinPlugins(pluginHost.registry()));
  withholdUnloaded(registry, toolCatalog);

  // Umiejętności: katalog projektu, użytkownika, lista DIRS i katalogi z pluginów; projekt przesłania resztę.
  const skillValues = readGroup(SKILLS, options.env);
  const skillOverrides = resolveOverrides(undefined, skillValues.DISABLED);
  const CATALOG_SKILL_TOOLS = ["Skill", "ListSkills", "SearchSkills", "SuggestSkills", "ProposeSkills"];
  const buildSkillTools = () => {
    const discovered = loadSkills([...skillDirectoriesFromEnv(options.cwd, options.env, pluginSkillSource), ...(isGroupEnabled(PLUGINS, options.env) ? [bundledSkillsDirectory()] : [])], skillValues.DESCRIPTION_LIMIT);
    if (discovered.length > 0) registry.register(skillTool(discovered, { overrides: skillOverrides }));
    for (const tool of catalogTools(discovered, skillOverrides)) registry.register(tool);
    return discovered;
  };
  let skills = buildSkillTools();

  // Narzędzia modelu podsystemu pluginów obsługują wykaz, wyszukiwanie, propozycję, instalację i publikację.
  const marketplaces = loadMarketplaces(pluginValues.MARKETPLACES, pluginFs).registry;
  for (const tool of pluginModelTools({ registry: () => pluginHost.registry(), marketplaces })) registry.register(tool);

  // Serwery MCP: pojedynczy plik konfiguracji, odkrywanie projektu i serwery z pluginów; żądania
  // serwerów są domyślnie odrzucane.
  const denyConsent: ServerRequestConsent = { confirm: async () => false };
  const programs = await connectPrograms(registry, options.env, {
    cwd: options.cwd,
    pluginServers: registryMcp(pluginHost.registry(), options.cwd).servers,
    consent: denyConsent,
    roots: () => scopedRoots([options.cwd]),
    // Wbudowany serwer programów Danaco używa poświadczenia użytkownika, którego Code CLI używa wobec bramy.
    danaco: { credential: () => api.credential() },
  });
  for (const text of programs.notices) options.emit?.(viewModel(markdown(text), { source: "programs" }));

  // Narzędzia rejestru i łączników MCP działają na danych połączeń.
  const programsRuntime: McpToolsRuntime = {
    connectors: () =>
      programs.servers.map((server) => ({
        name: server.name,
        kind: server.kind === "proxy" ? ("proxy" as const) : ("server" as const),
        ...(server.detail !== undefined ? { description: server.detail } : {}),
      })),
    searchRegistry: async () => ok([]),
    refresh: async () => ok(await programs.refresh()),
    waitForSettled: async () => {
      await programs.settled();
    },
  };
  for (const tool of registryTools(programsRuntime)) if (!WAITING_TOOLS.includes(tool.name)) registry.register(tool);
  // Sesja udostępnia zasoby MCP z realnym providerem połączeń, ToolSearch z wykazem startowym sesji i stanem serwerów MCP
  // oraz narzędzia interakcji wyłącznie z portem hosta.
  let deferred: DeferredTool[] | undefined;
  const sessionTools = [
    ...mcpTools(programs.provider),
    ...metaTools({
      catalog: () => (deferred ??= deferredTools(options.env, loadedBuiltinPlugins(pluginHost.registry()))),
      pendingServers: () => programs.servers.filter((server) => server.status !== "connected" && server.status !== "failed").map((server) => server.name),
      failedServers: () => programs.servers.filter((server) => server.status === "failed").map((server) => ({ name: server.name, ...(server.detail === undefined ? {} : { error: server.detail }) })),
    }),
    ...(options.ask === undefined ? [] : interactionTools({ ask: options.ask })),
    ...(options.plan === undefined ? [] : planTools({ controller: options.plan })),
    ...conversationTools({ ...askConversationPorts(options.ask), setGoal: (goal) => void setSessionGoal(session.dir, goal, Date.now()), ...options.conversation }),
  ];
  for (const tool of sessionTools) {
    registry.unregister(tool.name);
    registry.register(tool);
  }
  // Każde zdarzenie dopisane do dziennika sesji trafia także do telemetrii (zdarzenia, koszty).
  const appendEvent = (event: EnvelopedEvent): void => {
    journal.append(event);
    telemetry.event(event);
  };
  const cacheKeys: CacheKeys = resolveCacheKeys(options.env);
  const models = await loadModelCatalog(options.env);
  const cachePlanner = createMarkerSelector(plannerName(options.env), cacheKeys);
  const cacheRequest = createCacheRequestContext({
    env: options.env,
    cwd: options.cwd,
    keys: cacheKeys,
    accounts: api.accounts,
    group,
    resumed: options.launch?.kind === "resume",
    ...(options.querySource !== undefined ? { mainSource: options.querySource } : {}),
    journal: () => ({ journal, sessionId: session.id }),
    selectMarkers: cachePlanner.select,
  });
  // Zdarzenia dziennika i hooki wczytania instrukcji biegną od pierwszej tury, gdy dziennik i hooki sesji są gotowe.
  const instructions = await openInstructions({
    env: options.env,
    cwd: options.cwd,
    model: () => model,
    window: (name) => models.catalog.contextWindowOf(name),
    sessionId: () => session.id,
    async hook(target, payload) {
      const result = await hooks.run(target, payload, new AbortController().signal).catch((failure: unknown) => {
        telemetry.error(failure);
        notify(failure instanceof Error ? failure.message : String(failure));
        return undefined;
      });
      for (const notice of result?.notices ?? []) notify(notice);
    },
    record: (event) => appendEvent({ ...event, seq: journal.lastSeq + 1, logicalTs: Date.now(), wallTs: Date.now() }),
    notify: (text) => options.emit?.(viewModel(markdown(text), { source: "memory" })),
    // Tryb pamięci automatycznej czytają tekst i pliki instrukcji przed turami, po otwarciu `memory`.
    autoMemory: { active: () => memory.mode() === "on", section: () => memory.section() },
  });
  const store = await openSessionStore(keys, options.launch ?? { kind: "new", persist: true }, {
    env: options.env,
    cwd: options.cwd,
    model: options.model ?? keys.model,
    ...(options.entrypoint === undefined ? {} : { entrypoint: options.entrypoint }),
    ...diskPorts(keys, options.env),
  });
  const session = { id: store.id, dir: store.dir };
  configureWorkflow({
    scripts: builtinWorkflowScripts(),
    runner: workflowRunnerFor(
      createToolContext({
        env: options.env,
        cwd: options.cwd,
        signal: new AbortController().signal,
        session,
        emit: options.emit ?? (() => {}),
        permission: options.permission,
      }),
    ),
  });
  const restored = store.restored;
  let model = sessionModel(options.model, options.env, restored?.model, keys.model);
  const history: MessageParam[] = restored ? [...restored.messages] : [];
  const turnRecords: TurnRecord[] = restored ? [...restored.turns] : [];
  if (restored?.model !== model) store.record({ type: "model", model });
  options.onClassifierPort?.(classifierModelPort((params, call) => client.messages.create(params, call), () => model));
  // Dziennik zdarzeń jądra sesji jest dopisywany; wznowienie wczytuje poprzednie zdarzenia, aby numer rósł dalej.
  const journal = store.journal;
  const persist = (): void => store.sync(history, turnRecords);
  // Wznowienie przygotowuje wyniki zastępcze, wycofanie zgód zakończonego procesu i treść tury kontynuacji.
  const forked = options.launch?.kind === "resume" && options.launch.fork;
  const autoResume = keys.resumeInterruptedTurn || (options.launch?.kind === "resume" && options.launch.replyOnResume === true);
  const resumeOptions = { now: Date.now(), maxAgeMs: keys.resumeInterruptedTurnMaxAgeMs, prompt: keys.resumePrompt, autoResume };
  const resumed = restored === undefined ? undefined : resumeConversation(resumeInput(restored, forked), resumeOptions, { history, record: (entry) => store.record(entry) });
  if (resumed !== undefined) persist();
  // Każda odpowiedź modelu (tura, streszczenie, wyciąg pamięci) zapisuje znormalizowane zużycie jako
  // `usage.settled` (z niego księga kosztów odtwarza koszt) i wynik cache jako zdarzenia `cache.*`.
  // Zapis jest kolejkowany, dlatego `send` opróżnia dziennik na końcu.
  const record = (type: string, payload: unknown, requestId?: string): void => {
    const now = Date.now();
    const event: EnvelopedEvent = {
      seq: journal.lastSeq + 1,
      logicalTs: now,
      wallTs: now,
      sessionId: session.id,
      type,
      ...(requestId !== undefined ? { requestId } : {}),
      actor: type === "usage.settled" ? "model" : "system",
      payload,
    };
    appendEvent(event);
  };
  const recordUsage = (message: Message, requestId: string): void =>
    record("usage.settled", { requestId, model, modelCode: model, attempt: 1, usage: settledUsage(message.usage) }, requestId);
  const cacheSession = createCacheSession({ keys: cacheKeys, sink: record, history: journal.replay(), planner: cachePlanner.name, baseline: () => join(session.dir, BASELINE_FILE) });
  const settle = (sent: SentRequest): void => {
    recordUsage(sent.message, sent.requestId);
    cacheSession.settle(sent);
  };
  const hooks =
    options.hooks ??
    createEngineHooks({ env: options.env, cwd: options.cwd, configurationDirectory: accountConfigDir });
  if (store.persist) hooks.attachTranscript(store.transcriptPath);
  hooks.bind(session, startSourceOf(options.launch));
  // Magazyn pamięci zapisuje zdarzenia w dzienniku sesji; wyciąg po turze wysyła bazę żądania tury.
  const memory = await openAutoMemory({
    env: options.env,
    cwd: options.cwd,
    home,
    sessionId: session.id,
    journal,
    model: {
      request: () => turnRequest(),
      send: (params, abort) => sendRequest(params, abort),
      prepare: (params, hint) => prepareRequest(params, hint),
      recovery: cacheSession.recovery,
      settle,
    },
    notify: (text) => options.emit?.(viewModel(markdown(text), { source: "memory" })),
    reload: (reason) => instructions.reload(reason),
  });
  // Hooki pluginów rejestrują się w istniejącym rejestrze hooków; wykonanie samego działania
  // (polecenia) należy do sektora hooków i bramki uprawnień, dlatego domyślny runner przepuszcza.
  // Uchwyty poprzedniej rejestracji są zwalniane przed kolejną, aby przeładowanie nie dublowało handlerów.
  const pluginHookRunner = (): undefined => undefined;
  let pluginHookHandles: RegisteredPluginHooks[] = [];
  const registerPluginHookSpecs = (): void => {
    for (const handle of pluginHookHandles) handle.dispose();
    pluginHookHandles = pluginHost
      .registry()
      .plugins.map((plugin) =>
        registerPluginHooks(hooks.registry, plugin.name, plugin.components.hookSpecs, { runner: pluginHookRunner }),
      );
  };
  registerPluginHookSpecs();
  const notify = (text: string): void => options.emit?.(viewModel(markdown(text), { source: "hooks" }));
  const title = (text: string): void => {
    store.record({ type: "custom-title", customTitle: text, source: "hook" });
    options.emit?.(viewModel(markdown(text), { source: "session-title" }));
  };
  const confirm = async (call: ToolCall, reason: string): Promise<boolean> => {
    if (reason) notify(reason);
    return (
      (
        await options.permission({
          tool: call.name,
          sideEffects: "exec",
          input: call.input,
        })
      ).behavior === "allow"
    );
  };
  const hostWorks = createHostWorks({
    directory: () => session.dir,
    settings: () => readNativeSettings({ ...options.env, ...hooks.variables() }),
    deliver: (event) => native.deliver(event),
    now: () => Date.now(),
  });
  // Wynik narzędzia na ścieżce pod katalogiem roboczym niesie instrukcje zagnieżdżone, wczytane raz do kompakcji.
  // Katalog roboczy narzędzi silnika; EnterWorktree i ExitWorktree przełączają go na czas sesji.
  let toolCwd = options.cwd;
  const executeTool = toolExecutor(registry, options, session, keys, hostWorks, sessionVariables, (sample) => telemetry.tool(sample), () => toolCwd);
  // Zapis pliku pamięci narzędziem Write albo Edit przechodzi lint pamięci przed wykonaniem, jak w pierwowzorze.
  const linted = async (call: ToolCall, signal: AbortSignal): Promise<ToolOutcome> => {
    const refused = memory.lintToolWrite(call.name, call.input);
    return refused === undefined ? executeTool(call, signal) : { content: refused, isError: true };
  };
  const execute = instructions.nested(hooks.wrapExecute(linted, { confirm, notify }), history);
  const signals = loopSignals(session.id);
  const recorded = store.follow(signals, history, turnRecords);
  const inbox = new DeliveryInbox({
    batchEvents: keys.deliveryBatchEvents,
    batchChars: keys.deliveryBatchChars,
    queueEvents: keys.deliveryQueueEvents,
    wakeDelayMs: keys.deliveryWakeDelayMs,
  });
  // Wyciąg treści strony dla Fetch z `prompt` robi mały model katalogu (h1), jak `web_fetch_apply` pierwowzoru.
  const extract: FetchExtractor = async (request) => {
    const extractModel = resolveModel("h1", options.env);
    const message = await client.messages.create(
      { model: extractModel, max_tokens: keys.maxTokens, messages: [{ role: "user", content: extractionPrompt(request.content, request.prompt) }] },
      { signal: new AbortController().signal },
    );
    record("usage.settled", { requestId: message.id, model: extractModel, modelCode: extractModel, attempt: 1, usage: settledUsage(message.usage) }, message.id);
    return message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
  };
  const native = createNativeLink({
    sessions: nativeSessions,
    inbox,
    extract,
    // Hooki `PostToolUse` i `PostToolUseFailure` widzą wynik zadania w tle, a ich treści wchodzą do rozmowy z wynikiem.
    async review(delivered) {
      const event = delivered.event;
      if (event.type !== "result") return [];
      const notes = await hooks.delivered({ workId: event.id, tool: event.tool, text: delivered.text, isError: event.isError }, new AbortController().signal, { notify });
      return notes.map((note) => "<system-reminder>\n" + note + "\n</system-reminder>");
    },
    context: () => ({
      env: { ...options.env, ...sessionVariables() },
      cwd: options.cwd,
      session,
      permission: options.permission,
      emit: options.emit ?? (() => {}),
    }),
    hostWorks: () => hostWorks.active(),
  });
  // TaskStop zatrzymuje prace silnika (host-N, sub-N) i prace natywne (work-N); narzędzia pamięci działają na pamięci automatycznej.
  const workspacePorts: WorkspacePorts = {
    tasks: {
      list: () => hostWorks.list().map((work) => ({ id: work.id, tool: work.tool, state: "running" })),
      stop: (id) => {
        if (id.startsWith("work-")) {
          const outcome = native.attach().native.executor.stop(id, "zatrzymane przez TaskStop");
          return { found: outcome.found, state: outcome.state };
        }
        return hostWorks.stop(id) ? { found: true, state: "stopped" } : { found: false, state: null };
      },
    },
    setCwd: (path) => {
      toolCwd = path;
    },
    memory: autoMemoryPort(memory),
  };
  for (const tool of [...workspaceTools(workspacePorts), ...memoryTools(workspacePorts)]) {
    registry.unregister(tool.name);
    registry.register(tool);
  }
  // Projekty i wyzwalacze zdalne leżą w katalogu danych konta; doręczony wyzwalacz trafia do skrzynki sesji
  // i jako zdarzenie `notice` do kontekstu modelu, co budzi sesję bezczynną.
  const dataDirectory = resolvePlatformPaths({ env: options.env, homeDir: home }).dataHome;
  const triggerStore = new TriggerStore(join(dataDirectory, "triggers"));
  const dispatchTrigger: TriggerDispatch = (trigger, _run, payload) => {
    const text = trigger.prompt + (payload.trim() === "" ? "" : "\n\nŁadunek:\n" + payload);
    const entry = postInbox(session.dir, { kind: "notification", from: "trigger:" + trigger.name, title: trigger.name, text, files: [] });
    native.deliver({ type: "notice", id: entry, tool: "RemoteTrigger", command: null, at: Date.now(), text: "Wyzwalacz " + trigger.name + ":\n" + text, topic: "trigger:" + trigger.name, chars: text.length, omitted: 0, noticePath: join(session.dir, CONVERSATION_AREA, "inbox.jsonl") });
  };
  const triggersListen = (options.env["DANACO_CODE_CLI_TRIGGERS_LISTEN"] ?? "").trim();
  let triggerServer: TriggerServer | undefined;
  if (triggersListen !== "") {
    try {
      triggerServer = startTriggerServer(triggersListen, triggerStore, dispatchTrigger);
    } catch (failure) {
      notify("Serwer wyzwalaczy nie wystartował: " + (failure instanceof Error ? failure.message : String(failure)));
    }
  }
  const projectPorts: ProjectPorts = { root: () => join(dataDirectory, "projects") };
  const triggerPorts: TriggerPorts = { root: () => triggerStore.root, dispatch: dispatchTrigger, baseUrl: () => triggerServer?.url };
  for (const tool of projectAndTriggerTools(projectPorts, triggerPorts)) {
    registry.unregister(tool.name);
    registry.register(tool);
  }
  for (const tool of artifactTools({ root: () => join(dataDirectory, "artifacts") })) {
    registry.unregister(tool.name);
    registry.register(tool);
  }
  // Programy wykonawcze: pule przez bramę, lokalny program przez ten sam plik wykonywalny, który prowadzi sesję.
  const codeApi = (): CodeApiClient => new CodeApiClient({ env: options.env });
  const entryScript = process.argv[1] ?? "";
  const runnerLaunch = /\.(ts|js|mjs)$/.test(entryScript) ? [process.execPath, entryScript] : [process.execPath];
  const hostRequestPorts: HostRequestPorts = {
    ...askHostRequestPorts(options.ask),
    works: () => hostWorks.list().map((work) => ({ id: work.id, tool: work.tool, state: "running", startedAt: work.startedAt })),
  };
  const runnerPorts: RunnerPorts = {
    pools: () => {
      const api = codeApi();
      return {
        getPool: (pool, signal) => api.getRunnerPool(pool, signal),
        listRunners: (pool, signal) => api.listPoolRunners(pool, signal),
        listSecrets: (pool, signal) => api.listPoolSecrets(pool, signal),
        listSessions: (pool, status, signal) => api.listPoolSessions(pool, status, signal),
        requeue: (runner, sessionId, signal) => api.requeueRunnerSession(runner, sessionId, signal),
      };
    },
    launch: () => runnerLaunch,
    stateDirectory: () => join(dataDirectory, "runner"),
  };
  const designApi = { request: (method: "GET" | "POST" | "PUT" | "DELETE", path: string, body: unknown, signal: AbortSignal) => codeApi().designRequest(method, path, body, signal) };
  for (const tool of [...hostRequestTools(hostRequestPorts), ...runnerTools(runnerPorts), ...designTools({ gateway: () => designApi })]) {
    registry.unregister(tool.name);
    registry.register(tool);
  }
  const cacheInspector = createCacheInspector({ keys: cacheKeys, planner: cachePlanner.name, file: () => join(session.dir, SNAPSHOT_FILE) });
  const contextManagement = createContextManagement({
    env: options.env,
    history,
    now: () => Date.now(),
    directory: () => session.dir,
    record,
    notify,
    lastReplyAt: lastTurnEnd(turnRecords),
  });
  if (models.error !== undefined) notify(models.error.message);
  // Okno autokompakcji ustawione poleceniem `/autocompact` (źródło `settings`) obowiązuje do końca sesji.
  let autoCompactSetting: WindowSetting = undefined;
  const compactor = await openCompactor({
    env: options.env,
    cwd: options.cwd,
    sessionId: session.id,
    hooks,
    record: (input) => {
      const now = Date.now();
      appendEvent({ ...input, seq: journal.lastSeq + 1, logicalTs: now, wallTs: now });
    },
    notify,
    now: () => Date.now(),
    maxTokens: keys.compactMaxTokens,
    promptBody: keys.compactPrompt,
    catalog: models.catalog,
    setting: () => autoCompactSetting,
    beforeRequest: (name) => contextManagement.beforeRequest(name),
    discoveredTools: () => native.definitions(),
  });
  const sessionContext = (): SessionContext => {
    const config = resolveCoreConfig(options.env);
    const input = { usedTokens: compactor.usedTokens(history), model: catalogWindowInfo(models.catalog, model, config), setting: autoCompactSetting, compactEnabled: config.compactEnabled };
    return { ...contextReport(input, config), model, compactEnabled: config.compactEnabled };
  };
  // Jedyna reakcja po kompakcji: definicje narzędzi natywnych użytych w zachowanych wiadomościach
  // wracają od razu, pozostałe są odnotowane jako zdjęte, instrukcje wczytują się ponownie z przyczyną
  // `compact`, transkrypt dostaje granicę i streszczenie, spadek odczytu cache jest oczekiwany, a stan
  // czyszczenia wyników wygasa.
  const afterCompaction = (outcome: CompactionOutcome | undefined): void => {
    const redeliver = nativeToolsIn(outcome?.kept ?? [], registry);
    const dropped = native.compacted(redeliver).filter((name) => !redeliver.includes(name));
    if (dropped.length > 0) record("context.tools_dropped_at_compaction", { dropped: dropped.length, tools: dropped });
    instructions.compacted();
    styleReminders.markDue();
    if (outcome !== undefined) {
      store.compacted(outcome);
      cacheSession.compacted(outcome.request ?? { mode: "replaced_by_hook" });
    }
    contextManagement.compacted();
  };
  // Jedna droga każdego żądania modelu: plan cache, edycja kontekstu serwera, odcisk dla panelu cache
  // i tożsamość toru; odpowiedź zapisuje `settle`.
  const sendRequest = (params: MessageCreateParams, abort: AbortSignal): MessageStreamResult =>
    contextManagement.send(params, (decorated) => cacheRequest.send(decorated, (next) => client.messages.stream(cacheInspector.observe(client.messages.withIdentity(next)), { signal: abort })));
  const prepareRequest = (params: MessageCreateParams, hint?: PrepareHint): MessageCreateParams => contextManagement.decorate(cacheRequest.prepare(params, hint), hint);
  // Baza żądania tury z instrukcjami i sekcją pamięci automatycznej; tę samą bazę wysyła wyciąg pamięci.
  const turnRequest = () => ({
    model,
    maxTokens: keys.maxTokens,
    system: systemPrompt({ ...keys, systemPrompt: withStartCatalog(withToolPrompt(styledSystemBase(keys, outputStyle), keys.toolPrompt), toolCatalog) }, options.cwd, segmentTexts(instructions.segments()), cacheKeys.boundaryMarker),
    tools: catalogWire(wireTools(registry), toolCatalog),
  });
  const requestBase = (signal: AbortSignal): RequestBase => ({
    ...turnRequest(),
    history,
    send: sendRequest,
    prepare: prepareRequest,
    recovery: cacheSession.recovery,
    settle,
    signal,
  });
  const loopOptions = (events: LoopEvents, signal: AbortSignal): LoopOptions => {
    native.attach();
    return {
      ...requestBase(signal),
      maxTokens: keys.maxTokens,
      maxTurns: keys.maxTurns,
      execute,
      compaction: compactor,
      // Dziennik żądań pisze obok widoków przekazanych przez warstwę prezentacji.
      events: recorded(events),
      // Zdarzenia doręczenia poprzedzają przypomnienie o stylu, które trafia do rozmowy wraz z nimi.
      deliveries: () => [...driver.step(), ...styleReminders.take(outputStyle, outputStyleConfig.reminder, native.background() > 0)],
    };
  };
  // Instrukcje są porównywane z dyskiem przed każdą turą, więc prompt systemowy tury ma ich bieżącą treść.
  const loop = async (events: LoopEvents, signal: AbortSignal): Promise<LoopResult> => {
    await instructions.refresh();
    styleReminders.markDue();
    return runLoop(loopOptions(events, signal));
  };
  // Hook `Stop` zamyka turę; jego komunikaty trafiają do operatora.
  const finished = async (turn: FinishedTurn, signal: AbortSignal): Promise<void> => {
    const stop = await hooks.run("Stop", { stop_reason: turn.result.end }, signal);
    for (const notice of stop.notices) notify(notice);
    await native.turnEnded(turn).catch((failure: unknown) => {
      telemetry.error(failure);
      notify(failure instanceof Error ? failure.message : String(failure));
    });
    if (turn.origin === "operator" && turn.result.end === "completed") memory.afterTurn(history);
  };
  const driver: TurnDriver = new TurnDriver({
    history,
    inbox,
    signals,
    turns: turnRecords,
    now: () => Date.now(),
    loop,
    async prompt(text, signal) {
      const prompt = await hooks.prompt(text, signal, { notify, title });
      const hookDirectory = hooks.variables()["DANACO_SESSION"];
      if (hookDirectory) session.dir = hookDirectory;
      return prompt;
    },
    blocked: notify,
    finished,
    async saved() {
      persist();
      await journal.flush();
    },
    background: () => native.background(),
    compact: (request, index, signal) => compactor.manual(request, requestBase(signal), index),
    compacted: afterCompaction,
  });
  // Sesja Operatora dostaje sygnały tur, wejście wiadomości, model sesji i wydawanie kolejki poza końcem tury.
  const operatorDirectory = session.dir;
  const disconnectOperator = connectOperator({
    session: operatorSessions.for(operatorDirectory),
    signals,
    driver,
    history,
    cwd: options.cwd,
    get instructions() {
      return instructions.text();
    },
    model: { stream: (params, abort) => client.messages.stream(params, { signal: abort }), sessionModel: () => model, maxTokens: () => keys.maxTokens },
    native: () => native.attach().native,
    sideEffects: (tool) => registry.get(tool)?.sideEffects,
    release: () => native.queueChanged(),
  });
  // Wznowienie otwiera narzędzia sesji od razu: zadania utracone i odtworzone wybudzają agenta bez wiadomości Operatora.
  if (restored !== undefined) native.attach();
  let injected = 0;
  registerConversation(
    session.id,
    createConversation({
      driver,
      ledger: transcriptLedger(store, persist),
      dir: () => session.dir,
      inject: (text) => native.attach().native.executor.operatorMessage({ id: "rewind-" + String(++injected), text }),
    }),
  );
  const ports = sessionPorts({
    signals,
    driver,
    conversation: () => conversationFor(session.id),
    call: nativeCall(() => native.attach()),
    entries: () => {
      persist();
      return readChain(store)?.entries ?? [];
    },
    maxAgeMs: keys.rewindRequestMaxAgeMs,
  });
  driver.carry(resumed?.continuation);
  telemetry.start();
  return {
    get model() {
      return model;
    },
    session,
    get toolNames() {
      return registry.names();
    },
    tools: registry,
    programs,
    get skills() {
      return skills.map((item) => item.name);
    },
    get plugins() {
      return pluginHost.registry().list().map(toInitPlugin);
    },
    instructions,
    agents: options.agents ?? new AgentRegistry(),
    hooks,
    group,
    cache: () => cacheInspector.inspect(journal.replay()),
    setModel(next) {
      if (next !== model) store.record({ type: "model", model: next });
      model = next;
    },
    compact: (request, events, signal) => driver.compact(request, events, signal),
    reloadPlugins() {
      const next = pluginHost.reload();
      registerPluginHookSpecs();
      return `Reloaded ${next.plugins.length} plugin(s); ${Object.keys(next.failures).length} failed.`;
    },
    reloadSkills() {
      for (const name of CATALOG_SKILL_TOOLS) registry.unregister(name);
      skills = buildSkillTools();
      return `Reloaded ${skills.length} skill(s).`;
    },
    setGoal(goal) {
      setSessionGoal(session.dir, goal, Date.now());
    },
    setOutputStyle(style) {
      const resolution = resolveOutputStyle(outputStyleRegistry, style);
      if (resolution.kind === "unknown") return `${resolution.message} Styl odpowiedzi pozostaje bez zmian: ${outputStyleName}.`;
      if (resolution.name === outputStyleName) return `Styl odpowiedzi „${outputStyleName}” już obowiązuje.`;
      outputStyle = resolution.style;
      outputStyleName = resolution.name;
      styleReminders.markDue();
      return `Ustawiono styl odpowiedzi: ${outputStyleName}. Obowiązuje od następnej wiadomości w tej sesji.`;
    },
    outputStyles: () => listOutputStyles(outputStyleRegistry, outputStyleName),
    context: sessionContext,
    setAutoCompact(tokens) {
      const config = resolveCoreConfig(options.env);
      autoCompactSetting = Math.min(config.windowMaxTokens, Math.max(config.windowMinTokens, tokens));
      const report = sessionContext();
      if (report.source === "env") return `The session auto-compact window of ${autoCompactSetting} tokens is stored, but ${memberName("CONTEXT", "AUTO_COMPACT_WINDOW")} takes precedence: the window stays ${report.autoCompactWindow} tokens.`;
      return `Auto-compact window set to ${report.autoCompactWindow} tokens; compaction starts at ${report.thresholds.compactAt} tokens.`;
    },
    async send(text, events, signal, sendOptions) {
      if (!api.resolved() && (await api.credential()) === null) throw noAuth();
      const release = sendOptions?.uuid === undefined ? undefined : ports.rowTurn(sendOptions.uuid);
      const startedAt = Date.now();
      try {
        return await driver.send(text, events, signal, sendOptions);
      } catch (failure) {
        telemetry.error(failure);
        throw failure;
      } finally {
        telemetry.turn(Date.now() - startedAt);
        release?.();
      }
    },
    restored: resumed?.restored,
    continueInterrupted: (events, signal) => driver.continueTurn(events, signal),
    clearLaunch: () => ({ kind: "new", persist: store.persist, clearOf: store.kernel }),
    rewind: ports.rewind,
    record: (entry) => store.record(entry),
    resume: (events, signal) => driver.resume(events, signal),
    settle: (events, signal) => driver.settle(events, signal),
    wake: driver.wake,
    onDelivery: (listener) => native.watch(listener),
    signals,
    turns: () => driver.turns(),
    memory,
    async close(reason) {
      triggerServer?.stop();
      await memory.close(options.entrypoint !== "terminal");
      disconnectOperator();
      compactor.close();
      operatorSessions.close(operatorDirectory);
      hostWorks.close();
      await native.close(reason);
      releaseLoopSignals(session.id);
      releaseConversation(session.id);
      await store.close();
      telemetry.close();
    },
  };
}

export { createEngine, styledSystemBase, systemPrompt, withToolPrompt };
export type { Engine, EngineOptions, PermissionFn, SessionContext };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
