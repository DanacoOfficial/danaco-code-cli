// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Składa gotowe sektory w sesję Code CLI: ustawienia, logowanie, klient API, narzędzia z kontrolą
// uprawnień, plan cache i historię rozmowy. Hooki działają przy starcie sesji, każdej wiadomości
// oraz przed i po każdym narzędziu.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import type { EnvSource } from "../config/index.ts";
import { readSectorKeys } from "../sdk/keys.ts";
import { resolveAuth } from "../auth/sources.ts";
import { createClient } from "../sdk/client.ts";
import { createEngineGateway } from "../gateway/engine-gateway.ts";
import type { EngineGateway } from "../gateway/engine-gateway.ts";
import type { AccountRegistry } from "../gateway/accounts.ts";
import { AgentRegistry } from "../agents/registry.ts";
import type { Client } from "../sdk/client.ts";
import type { Message, MessageParam, ToolDefinition as WireToolDefinition } from "../sdk/types.ts";
import { applyRequestPlan, resolveCacheKeys } from "../cache/index.ts";
import type { CacheKeys } from "../cache/index.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "../tools/registry.ts";
import { configureWorkflow } from "../tools/workflow/workflow-tool.ts";
import { workflowRunnerFor } from "../tools/workflow/wiring.ts";
import { builtinWorkflowScripts } from "../tools/workflow/builtin-scripts.ts";
import type { PermissionDecision, PermissionRequest, ToolRegistry } from "../tools/tool.ts";
import { nativeSessions } from "../tools/bridge/session.ts";
import type { Delivered } from "../tools/bridge/contract.ts";
import { catalogWire, startCatalog, withStartCatalog } from "../tools/bridge/catalog.ts";
import type { StartCatalog } from "../tools/bridge/catalog.ts";
import { isNativeTool } from "../tools/bridge/tools.ts";
import { CHILD_LABEL, followChild, isChildCall } from "../tools/bindings/agents/listing.ts";
import { readSettings as readNativeSettings } from "../tools/native/core/index.ts";
import type { PluginRegistry } from "../plugins/loader.ts";
import { markdown, viewModel } from "../view/index.ts";
import type { ViewModel } from "../view/index.ts";
import { createEngineHooks } from "../hooks/engine-hooks.ts";
import { createOutputClassifier } from "../hooks/danaco/quality/code-defects/classifier.ts";
import type { EngineHooks } from "../hooks/engine-hooks.ts";
import { DanacoError, ok } from "../shared/index.ts";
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
import { loopSignals, releaseLoopSignals } from "./signals.ts";
import type { LoopSignals } from "./signals.ts";
import { createConversation, registerConversation, releaseConversation } from "./conversation.ts";
import { connectOperator } from "./operator-link.ts";
import { operatorSessions } from "../operator/session.ts";
import { TurnDriver } from "./turns.ts";
import type { FinishedTurn, SendOptions, TurnRecord, WakePort } from "./turns.ts";
import { connectPrograms } from "../programs/connectors.ts";
import type { ProgramConnectors } from "../programs/connectors.ts";
import { registryTools, scopedRoots } from "../programs/index.ts";
import type { McpToolsRuntime } from "../programs/index.ts";
import {
  loadSkills,
  skillTool,
  SKILLS,
  skillDirectoriesFromEnv,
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
import { readGroup, isGroupEnabled, memberName } from "../config/index.ts";
import { loadTranscript, saveTranscript, transcriptPath } from "./transcript.ts";
import { openInstructions } from "./instructions.ts";
import type { InstructionsView } from "./instructions.ts";
import { openJournal } from "../core/journal.ts";
import { catalogWindowInfo, contextReport, loadModelCatalog, resolveCoreConfig } from "../core/index.ts";
import type { ContextReport, WindowSetting } from "../core/index.ts";
import type { EnvelopedEvent } from "../core/event.ts";
import type { JournalBackend } from "../core/keys.ts";
import type { LoopEvents, LoopOptions, LoopResult, ToolCall, ToolOutcome } from "./loop.ts";
import { classifierModelPort } from "./classifier-port.ts";
import type { ClassifierModelPort } from "../permissions/types.ts";
import { openAutoMemory } from "../memory/auto-memory.ts";
import type { AutoMemory } from "../memory/auto-memory.ts";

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
  // Identyfikator sesji do wznowienia; historia rozmowy jest wtedy wczytywana z katalogu sesji.
  resume?: string;
  group?: string;
  // Odbiera port modelu klasyfikatora uprawnień, gdy klient API sesji jest gotowy.
  onClassifierPort?(port: ClassifierModelPort): void;
}

interface Engine {
  model: string;
  session: { id: string; dir: string };
  toolNames: string[];
  hooks: EngineHooks;
  accounts: AccountRegistry;
  group: string;
  gateway: EngineGateway;
  // Tryb usługi dokłada w trakcie sesji narzędzia serwerów MCP klienta i czyta rejestr agentów.
  tools: ToolRegistry;
  agents: AgentRegistry;
  programs: ProgramConnectors;
  skills: string[];
  // Załadowane pluginy w kształcie wiersza init protokołu usługi.
  plugins: InitPluginView[];
  /** Instrukcje projektu sesji: pliki, segmenty T0/T1/T2 i przeładowanie. */
  instructions: InstructionsView;
  /** Tura z wiadomości Operatora; po niej biegną tury ze zdarzeń zadań w tle, chyba że `follow` ma wartość `false`. */
  send(text: string, events: LoopEvents, signal: AbortSignal, options?: SendOptions): Promise<LoopResult>;
  /** Jedna tura ze zdarzeń doręczenia czekających na agenta; `undefined`, gdy nic nie czeka. */
  resume(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  settle(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  wake: WakePort;
  /** Zdarzenia doręczenia kontekstu agenta w chwili nadejścia, dla warstwy prezentacji. */
  /** `inContext` ma wartość `false` dla zdarzeń wyłącznie dla Operatora. */
  onDelivery(listener: (delivered: Delivered, inContext: boolean) => void): () => void;
  signals: LoopSignals;
  turns(): readonly TurnRecord[];
  /** Pamięć automatyczna sesji: tryb, wpisy, polecenie `/memory` i wyciąg po turze. */
  memory: AutoMemory;
  /** Zamyka narzędzia sesji: zadania w tle, procesy usługowe i zadania odroczone. */
  close(reason?: string): Promise<void>;
  setModel(model: string): void;
  /** Kompakcja na żądanie w kolejce tur: pełna z instrukcjami albo częściowa od tury `turn` w kierunku `direction`. */
  compact(request: CompactRequest, events: LoopEvents, signal: AbortSignal): Promise<CompactionOutcome>;
  // Przeładowanie podsystemów na żądanie polecenia; zwraca komunikat dla operatora.
  reloadPlugins(): string;
  reloadSkills(): string;
  /** Zajętość kontekstu wobec okna modelu i progu autokompakcji. */
  context(): SessionContext;
  /** Ustawia okno autokompakcji sesji; zwraca komunikat dla Operatora. */
  setAutoCompact(tokens: number): string;
}

interface SessionContext extends ContextReport {
  model: string;
  compactEnabled: boolean;
}

// Sesje leżą domyślnie w katalogu domowym, a nie tymczasowym, bo wznowienie ma działać także po
// ponownym uruchomieniu komputera. Identyfikator ma postać UUID, jak w hookach sesji serwera.
function prepareSession(keys: EngineKeys, resume: string | undefined): { id: string; dir: string } {
  const id = resume ?? randomUUID();
  const root = keys.sessionsRoot ?? join(homedir(), ".danaco", "sessions");
  const dir = resume === undefined && keys.sessionDir !== undefined ? keys.sessionDir : join(root, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { id, dir };
}

/** Narzędzia natywne wywołane w wiadomościach, w kolejności pierwszego wywołania. */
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

/** Koniec ostatniej zakończonej tury wczytanej sesji; brak tur daje `undefined`. */
function lastTurnEnd(turns: readonly TurnRecord[]): number | undefined {
  const ends = turns.flatMap((turn) => (turn.endedAt === null ? [] : [turn.endedAt]));
  return ends.length === 0 ? undefined : Math.max(...ends);
}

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
): (call: ToolCall, signal: AbortSignal) => Promise<ToolOutcome> {
  const context = (signal: AbortSignal, emit = options.emit ?? (() => {})) =>
    createToolContext({ env: { ...options.env, ...hookVariables() }, cwd: options.cwd, signal, session, emit, permission: options.permission });
  const follow = (number: number): void =>
    void host.submit(AGENT_TOOL, async (signal) => hostOutcome(ok(await followChild(number, context(signal, () => {})))), CHILD_LABEL + String(number));
  const background = (call: ToolCall): ToolOutcome => {
    const id = host.submit(call.name, async (signal) => {
      const outcome = hostOutcome(await runBuiltinTool(registry, call.name, fixedInput(call.name, call.input), context(signal)));
      const child = childOf(call.name, outcome);
      if (child !== undefined) follow(child);
      return outcome;
    });
    return { content: id + HOST_RECEIPT, isError: false };
  };
  return async (call, signal) => {
    const tool = registry.get(call.name);
    if (tool !== undefined && (!isNativeTool(tool) || isChildCall(call.name, call.input))) return background(call);
    const outcome = hostOutcome(await runBuiltinTool(registry, call.name, call.input, context(signal)));
    return { content: clip(outcome.text, keys.toolResultMaxChars), isError: outcome.isError };
  };
}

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
 * pierwszy blok `system`. Instrukcje projektu (`DANACO.md`) wchodzą na końcu, o ile istnieją.
 */
function systemPrompt(keys: EngineKeys, cwd: string, instructions = ""): string {
  const base = `${keys.systemPrompt}\n\nWorking directory: ${cwd}\nPlatform: ${process.platform}`;
  return instructions.trim() === "" ? base : `${base}\n\nProject instructions:\n\n${instructions}`;
}

/** Brak jakiejkolwiek ścieżki logowania kończy się błędem `ERR_ENGINE_NO_AUTH`. */
async function createEngine(options: EngineOptions): Promise<Engine> {
  const keys = readEngineKeys(options.env);
  const sectorKeys = readSectorKeys(options.env);
  const auth = resolveAuth(sectorKeys);
  const group = options.group ?? "default";
  const gateway = await createEngineGateway({
    env: options.env,
    keys: sectorKeys,
    auth,
    group,
  });
  const accounts = gateway.registry;
  const noAuth = (): DanacoError =>
    new DanacoError(
      "ERR_ENGINE_NO_AUTH",
      "No authentication is configured: set an API key or a token for the API URL.",
    );
  if (accounts.activeFor(group) === undefined && options.allowNoAuth !== true) throw noAuth();
  const url = auth?.url ?? sectorKeys.apiUrl ?? sectorKeys.gatewayUrl;
  const source = accounts.authSourceFor(group);
  const client: Client = await createClient({
    keys: sectorKeys,
    auth: { kind: "accounts", source, url },
    fetch: gateway.fetch,
  });
  const registered = createBuiltinRegistry(options.env);
  if (!registered.ok) throw registered.error;
  const registry = registered.value;
  // Pluginy: odkrycie katalogów i kontenerów, rejestr i komponenty; wyłącznik grupy wyłącza odkrywanie.
  const pluginFs = nodePluginFs();
  const pluginValues = readGroup(PLUGINS, options.env);
  const pluginSources = isGroupEnabled(PLUGINS, options.env)
    ? buildSources({ configDirs: pluginValues.DIRS, cacheDir: pluginValues.CACHE_DIR, marketplaceDirs: pluginValues.MARKETPLACES })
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
    const discovered = loadSkills(skillDirectoriesFromEnv(options.cwd, options.env, pluginSkillSource), skillValues.DESCRIPTION_LIMIT);
    if (discovered.length > 0) registry.register(skillTool(discovered, { overrides: skillOverrides }));
    for (const tool of catalogTools(discovered, skillOverrides)) registry.register(tool);
    return discovered;
  };
  let skills = buildSkillTools();

  // Narzędzia modelu podsystemu pluginów: wykaz, wyszukiwanie, propozycja, instalacja i publikacja.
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
  });

  // Narzędzia rejestru i łączników MCP nad danymi połączeń.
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
  const cacheKeys: CacheKeys = resolveCacheKeys(options.env);
  const models = await loadModelCatalog(options.env);
  // Zdarzenia dziennika i hooki wczytania instrukcji biegną od pierwszej tury, gdy dziennik i hooki sesji są gotowe.
  const instructions = await openInstructions({
    env: options.env,
    cwd: options.cwd,
    model: () => model,
    window: (name) => models.catalog.contextWindowOf(name),
    sessionId: () => session.id,
    async hook(target, payload) {
      const result = await hooks.run(target, payload, new AbortController().signal).catch((failure: unknown) => {
        notify(failure instanceof Error ? failure.message : String(failure));
        return undefined;
      });
      for (const notice of result?.notices ?? []) notify(notice);
    },
    record: (event) => journal.append({ ...event, seq: journal.lastSeq + 1, logicalTs: Date.now(), wallTs: Date.now() }),
    notify: (text) => options.emit?.(viewModel(markdown(text), { source: "memory" })),
    // Tryb pamięci automatycznej czytają tekst i pliki instrukcji przed turami, po otwarciu `memory`.
    autoMemory: { active: () => memory.mode() === "on", section: () => memory.section() },
  });
  const session = prepareSession(keys, options.resume);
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
  const historyFile = transcriptPath(session.dir, keys.transcriptFile);
  const restored = options.resume === undefined ? undefined : loadTranscript(historyFile);
  let model = options.model ?? restored?.model ?? keys.model;
  const history: MessageParam[] = restored ? [...restored.messages] : [];
  const turnRecords: TurnRecord[] = restored?.turns ? [...restored.turns] : [];
  options.onClassifierPort?.(classifierModelPort((params, call) => client.messages.create(params, call), () => model));
  // Dziennik żądań jest dopisywany; wznowienie wczytuje poprzednie zdarzenia, aby numer rósł dalej.
  const journal = openJournal(keys.journalBackend as JournalBackend, join(session.dir, keys.journalFile));
  await journal.load();
  const persist = (): void =>
    saveTranscript(historyFile, {
      sessionId: session.id,
      model,
      cwd: options.cwd,
      savedAt: new Date().toISOString(),
      messages: history,
      turns: turnRecords,
    });
  // Każda odpowiedź modelu zapisuje zużycie tury jako zdarzenie `usage.settled`; z niego księga
  // kosztów odtwarza koszt. Zapis jest kolejkowany, dlatego `send` opróżnia dziennik na końcu.
  const recordUsage = (message: Message, requestId: string): void => {
    const now = Date.now();
    const event: EnvelopedEvent = {
      seq: journal.lastSeq + 1,
      logicalTs: now,
      wallTs: now,
      sessionId: session.id,
      type: "usage.settled",
      requestId,
      actor: "model",
      payload: { requestId, model, modelCode: model, attempt: 1, usage: message.usage },
    };
    journal.append(event);
  };
  const hooks = options.hooks ?? createEngineHooks({ env: options.env, cwd: options.cwd });
  hooks.attachTranscript(historyFile);
  hooks.bind(session);
  // Magazyn pamięci zapisuje zdarzenia w dzienniku sesji; wyciąg po turze wysyła bazę żądania tury.
  const memory = await openAutoMemory({
    env: options.env,
    cwd: options.cwd,
    home: options.env["HOME"] ?? homedir(),
    sessionId: session.id,
    journal,
    model: {
      request: () => turnRequest(),
      send: (params, abort) => client.messages.stream(params, { signal: abort }),
      prepare: (params) => applyRequestPlan(params, cacheKeys).params,
      usage: recordUsage,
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
  const title = (text: string): void => options.emit?.(viewModel(markdown(text), { source: "session-title" }));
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
  const execute = instructions.nested(hooks.wrapExecute(toolExecutor(registry, options, session, keys, hostWorks, () => hooks.variables()), { confirm, notify }), history);
  const signals = loopSignals(session.id);
  const inbox = new DeliveryInbox({
    batchEvents: keys.deliveryBatchEvents,
    batchChars: keys.deliveryBatchChars,
    queueEvents: keys.deliveryQueueEvents,
    wakeDelayMs: keys.deliveryWakeDelayMs,
  });
  const native = createNativeLink({
    sessions: nativeSessions,
    inbox,
    // Hooki `PostToolUse` i `PostToolUseFailure` widzą wynik zadania w tle, a ich treści wchodzą do rozmowy z wynikiem.
    async review(delivered) {
      const event = delivered.event;
      if (event.type !== "result") return [];
      const notes = await hooks.delivered({ workId: event.id, tool: event.tool, text: delivered.text, isError: event.isError }, new AbortController().signal, { notify });
      return notes.map((note) => "<system-reminder>\n" + note + "\n</system-reminder>");
    },
    context: () => ({
      env: { ...options.env, ...hooks.variables() },
      cwd: options.cwd,
      session,
      permission: options.permission,
      emit: options.emit ?? (() => {}),
    }),
    hostWorks: () => hostWorks.active(),
  });
  const recordEvent = (type: string, payload: Record<string, unknown>): void => {
    const now = Date.now();
    journal.append({ seq: journal.lastSeq + 1, logicalTs: now, wallTs: now, sessionId: session.id, type, actor: "system", payload });
  };
  const contextManagement = createContextManagement({
    env: options.env,
    history,
    now: () => Date.now(),
    directory: () => session.dir,
    record: recordEvent,
    notify,
    lastReplyAt: lastTurnEnd(turnRecords),
  });
  if (models.error !== undefined) notify(models.error.message);
  // Okno autokompakcji ustawione poleceniem `/autocompact` (źródło `settings`) do końca sesji.
  let autoCompactSetting: WindowSetting = undefined;
  const compactor = await openCompactor({
    env: options.env,
    cwd: options.cwd,
    sessionId: session.id,
    hooks,
    record: (input) => {
      const now = Date.now();
      journal.append({ ...input, seq: journal.lastSeq + 1, logicalTs: now, wallTs: now });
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
  // `compact`, a stan czyszczenia wyników wygasa.
  const afterCompaction = (outcome: CompactionOutcome | undefined): void => {
    const redeliver = nativeToolsIn(outcome?.kept ?? [], registry);
    const dropped = native.compacted(redeliver).filter((name) => !redeliver.includes(name));
    if (dropped.length > 0) recordEvent("context.tools_dropped_at_compaction", { dropped: dropped.length, tools: dropped });
    instructions.compacted();
    contextManagement.compacted();
  };
  // Baza żądania tury z instrukcjami i sekcją pamięci automatycznej; tę samą bazę wysyła wyciąg pamięci.
  const turnRequest = () => ({
    model,
    maxTokens: keys.maxTokens,
    system: systemPrompt({ ...keys, systemPrompt: withStartCatalog(keys.systemPrompt, toolCatalog) }, options.cwd, instructions.text()),
    tools: catalogWire(wireTools(registry), toolCatalog),
  });
  const loopOptions = (events: LoopEvents, signal: AbortSignal): LoopOptions => {
    native.attach();
    return {
      ...turnRequest(),
      maxTurns: keys.maxTurns,
      history,
      send: (params, abort) => contextManagement.send(params, (next) => client.messages.stream(next, { signal: abort })),
      execute,
      prepare: (params, hint) => contextManagement.decorate(applyRequestPlan(params, cacheKeys).params, hint),
      settle: recordUsage,
      compaction: compactor,
      classifier: () => createOutputClassifier({ env: options.env, cwd: options.cwd }),
      // Dziennik żądań pisze obok widoków przekazanych przez warstwę prezentacji.
      events: {
        ...events,
        message(message, requestId) {
          events.message?.(message, requestId);
          recordUsage(message, requestId);
        },
      },
      deliveries: () => driver.step(),
      signal,
    };
  };
  // Instrukcje są porównywane z dyskiem przed każdą turą, więc prompt systemowy tury ma ich bieżącą treść.
  const loop = async (events: LoopEvents, signal: AbortSignal): Promise<LoopResult> => {
    await instructions.refresh();
    return runLoop(loopOptions(events, signal));
  };
  // Hook `Stop` zamyka turę; jego komunikaty trafiają do operatora.
  const finished = async (turn: FinishedTurn, signal: AbortSignal): Promise<void> => {
    const stop = await hooks.run("Stop", { stop_reason: turn.result.end }, signal);
    for (const notice of stop.notices) notify(notice);
    await native.turnEnded(turn).catch((failure: unknown) => notify(failure instanceof Error ? failure.message : String(failure)));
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
    compact: (request, index, signal) => compactor.manual(request, loopOptions({}, signal), index),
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
    release: (turnId) => native.release(turnId, native.background() === 0 && !inbox.wakeful),
    now: () => Date.now(),
  });
  // Wznowienie otwiera narzędzia sesji od razu: zadania utracone i odtworzone wybudzają agenta bez wiadomości Operatora.
  if (options.resume !== undefined) native.attach();
  let injected = 0;
  registerConversation(
    session.id,
    createConversation({
      driver,
      dir: () => session.dir,
      inject: (text) => native.attach().native.executor.operatorMessage({ id: "rewind-" + String(++injected), text }),
      saved: persist,
      now: () => Date.now(),
    }),
  );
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
    accounts,
    group,
    gateway,
    setModel(next) {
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
    context: sessionContext,
    setAutoCompact(tokens) {
      const config = resolveCoreConfig(options.env);
      autoCompactSetting = Math.min(config.windowMaxTokens, Math.max(config.windowMinTokens, tokens));
      const report = sessionContext();
      if (report.source === "env") return `The session auto-compact window of ${autoCompactSetting} tokens is stored, but ${memberName("CONTEXT", "AUTO_COMPACT_WINDOW")} takes precedence: the window stays ${report.autoCompactWindow} tokens.`;
      return `Auto-compact window set to ${report.autoCompactWindow} tokens; compaction starts at ${report.thresholds.compactAt} tokens.`;
    },
    async send(text, events, signal, sendOptions) {
      if (accounts.activeFor(group) === undefined) throw noAuth();
      return driver.send(text, events, signal, sendOptions);
    },
    resume: (events, signal) => driver.resume(events, signal),
    settle: (events, signal) => driver.settle(events, signal),
    wake: driver.wake,
    onDelivery: (listener) => native.watch(listener),
    signals,
    turns: () => driver.turns(),
    memory,
    async close(reason) {
      await memory.close();
      disconnectOperator();
      compactor.close();
      operatorSessions.close(operatorDirectory);
      hostWorks.close();
      await native.close(reason);
      releaseLoopSignals(session.id);
      releaseConversation(session.id);
    },
  };
}

export { createEngine, systemPrompt };
export type { Engine, EngineOptions, PermissionFn, SessionContext };
