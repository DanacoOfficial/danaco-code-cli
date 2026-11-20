// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Składa gotowe sektory w sesję Code CLI: ustawienia, logowanie, klient API, narzędzia z kontrolą
// uprawnień, plan cache i historię rozmowy. Hooki działają przy starcie sesji, każdej wiadomości
// oraz przed i po każdym narzędziu.

import { join } from "node:path";
import { homedir, userInfo } from "node:os";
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
import { createCacheRequestContext, resolveCacheKeys } from "../cache/index.ts";
import type { CacheKeys } from "../cache/index.ts";
import { ModelCatalog, catalogDefaults, createAutoCompactor, resolveCoreConfig, windowInfoFor } from "../core/index.ts";
import type { CoreConfig, ModelWindowInfo, WindowSetting } from "../core/index.ts";
import { createMemorySession, mergeInstructions } from "../memory/index.ts";
import type { EventInput } from "../core/event.ts";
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
import { DeliveryInbox } from "./deliveries.ts";
import { createHostWorks, fixedInput, withoutFixed } from "./host-work.ts";
import type { HostOutcome, HostWorks } from "./host-work.ts";
import { createNativeLink } from "./native-link.ts";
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
import { readGroup, isGroupEnabled } from "../config/index.ts";
import { describeWithheld, loadSystemInstructions } from "./instructions.ts";
import { composeSystemPrompt } from "../cache/system-blocks.ts";
import { SYSTEM_PROMPT_DYNAMIC_BOUNDARY } from "../core/prompt-assembly.ts";
import {
  DEFAULT_STYLE_NAME,
  buildOutputStyleRegistry,
  loadOutputStyleDirectory,
  outputStylePrompt,
  resolveOutputStyleConfig,
  selectOutputStyle,
  shouldKeepCodingInstructions,
} from "../output-styles/index.ts";
import type { OutputStyle } from "../output-styles/index.ts";
import { danacoProgramPorts } from "../hooks/danaco/program-ports.ts";
import { diskPorts, openSessionStore } from "../session/store.ts";
import type { SessionEntrypoint, SessionLaunch } from "../session/types.ts";
import type { EnvelopedEvent } from "../core/event.ts";
import { createCacheSession } from "../cache/session-ledger.ts";
import { BASELINE_FILE } from "../cache/baseline.ts";
import { settledUsage } from "../cache/usage.ts";
import type { LoopEvents, LoopResult, ToolCall, ToolOutcome } from "./loop.ts";
import { classifierModelPort } from "./classifier-port.ts";
import type { ClassifierModelPort } from "../permissions/types.ts";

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
  // Sposób otwarcia sesji; domyślnie nowa sesja z zapisem na dysk.
  launch?: SessionLaunch;
  entrypoint?: SessionEntrypoint;
  group?: string;
  // Źródło zapytania wątku głównego w łańcuchu TTL cache; tryb usługi podaje `sdk`.
  querySource?: string;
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
  /**
   * Tura z wiadomości Operatora; po niej biegną tury ze zdarzeń zadań w tle, chyba że `follow` ma wartość `false`.
   * `uuid` to identyfikator wiersza klienta usługi, którym żądanie `rewind_conversation` wskazuje turę.
   */
  send(text: string, events: LoopEvents, signal: AbortSignal, options?: SendOptions & { uuid?: string }): Promise<LoopResult>;
  /** Jedna tura ze zdarzeń doręczenia czekających na agenta; `undefined`, gdy nic nie czeka. */
  resume(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  settle(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  wake: WakePort;
  /** Zdarzenia doręczenia kontekstu agenta w chwili nadejścia, dla warstwy prezentacji. */
  /** `inContext` ma wartość `false` dla zdarzeń wyłącznie dla Operatora. */
  onDelivery(listener: (delivered: Delivered, inContext: boolean) => void): () => void;
  signals: LoopSignals;
  turns(): readonly TurnRecord[];
  /** Zamyka narzędzia sesji: zadania w tle, procesy usługowe i zadania odroczone. */
  close(reason?: string): Promise<void>;
  setModel(model: string): void;
  // Przeładowanie podsystemów na żądanie polecenia; zwraca komunikat dla operatora.
  reloadPlugins(): string;
  reloadSkills(): string;
  // Zmiana stylu odpowiedzi (polecenie /output-style); zwraca komunikat dla operatora.
  setOutputStyle(style: string): string;
  /** Cache promptu sesji dla Operatora: stan z dziennika i panel liczony na żądanie. */
  cache(): CacheInspection;
  /** Stan wznowienia sesji; `undefined` dla sesji nowej. */
  readonly restored: RestoredSession | undefined;
  /** Tura kontynuacji tury przerwanej końcem poprzedniego procesu bez wiadomości Operatora; bez kontynuacji `undefined`. */
  continueInterrupted(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  rewind: Rewinder;
  record(entry: SessionRecord): void;
  /** Sposób otwarcia nowej sesji poleceniem `/clear` z tą sesją jako rodzicem. */
  clearLaunch(): SessionLaunch;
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
 * pierwszy blok `system`. Część stała leży przed markerem granicy, katalog roboczy i platforma za
 * nim, a instrukcje projektu (`DANACO.md`) na końcu, o ile istnieją; marker usuwa plan cache.
 */
function systemPrompt(keys: EngineKeys, cwd: string, instructions = "", boundaryMarker = SYSTEM_PROMPT_DYNAMIC_BOUNDARY): string {
  return composeSystemPrompt({ stable: [keys.systemPrompt], dynamic: [`Working directory: ${cwd}\nPlatform: ${process.platform}`], instructions }, boundaryMarker);
}

/**
 * Część stała treści systemowej z uwzględnieniem stylu odpowiedzi: styl spoza domyślnego może zdjąć
 * instrukcje kodu (shouldKeepCodingInstructions) i dodać własny prompt (outputStylePrompt); styl
 * domyślny (null) zostawia prompt bazowy bez zmian.
 */
function styledSystemBase(keys: EngineKeys, style: OutputStyle | null): string {
  const coding = shouldKeepCodingInstructions(style) ? keys.systemPrompt : "";
  const stylePrompt = outputStylePrompt(style) ?? "";
  return [coding, stylePrompt].filter((part) => part.trim() !== "").join("\n\n");
}

/** Buduje rejestr stylów odpowiedzi z warstw konta i projektu i wybiera styl ze zmiennej wyboru. */
function resolveOutputStyle(env: EnvSource, cwd: string, accountConfigDir: string): {
  registry: ReturnType<typeof buildOutputStyleRegistry>;
  style: OutputStyle | null;
} {
  const config = resolveOutputStyleConfig(env);
  const registry = buildOutputStyleRegistry({
    user: loadOutputStyleDirectory(join(accountConfigDir, config.directory), "user").styles,
    project: loadOutputStyleDirectory(join(cwd, config.directory), "project").styles,
  });
  return { registry, style: selectOutputStyle(registry, config.selected) };
}

/** Katalog modeli z pliku konfiguracji (jak w wycenie trybu usługi); bez pliku katalog pusty. */
async function loadModelCatalog(env: EnvSource): Promise<ModelCatalog> {
  const config = resolveCoreConfig(env);
  const defaults = catalogDefaults(config);
  if (config.modelCatalogPath) {
    const loaded = await ModelCatalog.load(config.modelCatalogPath, defaults);
    if (loaded.ok) return loaded.value;
  }
  return new ModelCatalog([], defaults);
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
  // Katalog konfiguracji konta: miejsce stanu hooków, portów programów i warstwy stylów odpowiedzi konta.
  const accountConfigDir = join(homedir(), ".danaco");
  // Styl odpowiedzi: rejestr z warstw konta i projektu oraz wybór ze zmiennej; polecenie /output-style go zmienia.
  const outputStyleResolved = resolveOutputStyle(options.env, options.cwd, accountConfigDir);
  const outputStyleRegistry = outputStyleResolved.registry;
  let outputStyle = outputStyleResolved.style;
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
  // Zasoby MCP: podmiana wariantów domyślnych (pusty provider) na warianty z realnym providerem połączeń.
  for (const tool of mcpTools(programs.provider)) {
    registry.unregister(tool.name);
    registry.register(tool);
  }
  const cacheKeys: CacheKeys = resolveCacheKeys(options.env);
  const coreConfig: CoreConfig = resolveCoreConfig(options.env);
  const catalog = await loadModelCatalog(options.env);
  const cachePlanner = createMarkerSelector(plannerName(options.env), cacheKeys);
  const cacheRequest = createCacheRequestContext({
    env: options.env,
    cwd: options.cwd,
    keys: cacheKeys,
    accounts: gateway,
    group,
    resumed: options.launch?.kind === "resume",
    ...(options.querySource !== undefined ? { mainSource: options.querySource } : {}),
    journal: () => ({ journal, sessionId: session.id }),
    selectMarkers: cachePlanner.select,
  });
  const loadedInstructions = await loadSystemInstructions(options.env, options.cwd);
  const withheldNotice = describeWithheld(loadedInstructions);
  if (withheldNotice !== "") options.emit?.(viewModel(markdown(withheldNotice), { source: "memory" }));
  const store = await openSessionStore(keys, options.launch ?? { kind: "new", persist: true }, {
    env: options.env,
    cwd: options.cwd,
    model: options.model ?? keys.model,
    ...(options.entrypoint === undefined ? {} : { entrypoint: options.entrypoint }),
    ...diskPorts(keys, options.env),
  });
  const session = { id: store.id, dir: store.dir };
  // Pamięć A3: pliki instrukcji w kolejności scalania, zdarzenia załadowania i ponowne ładowanie.
  const memorySession = await createMemorySession({ cwd: options.cwd, home: homedir(), env: options.env, sessionId: session.id });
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
  // Wznowienie: wyniki zastępcze, wycofanie zgód zakończonego procesu i treść tury kontynuacji.
  const forked = options.launch?.kind === "resume" && options.launch.fork;
  const autoResume = keys.resumeInterruptedTurn || (options.launch?.kind === "resume" && options.launch.replyOnResume === true);
  const resumeOptions = { now: Date.now(), maxAgeMs: keys.resumeInterruptedTurnMaxAgeMs, prompt: keys.resumePrompt, autoResume };
  const resumed = restored === undefined ? undefined : resumeConversation(resumeInput(restored, forked), resumeOptions, { history, record: (entry) => store.record(entry) });
  if (resumed !== undefined) persist();
  // Zdarzenia dziennika z wejść bez numeracji (pamięć); numer i znaczniki czasu nadaje dziennik.
  const appendInputs = (events: readonly EventInput[]): void => {
    for (const input of events) {
      const now = Date.now();
      journal.append({ seq: journal.lastSeq + 1, logicalTs: now, wallTs: now, ...input });
    }
  };
  appendInputs(memorySession.loadedEvents("session_start"));
  const projectInstructions = (): string => mergeInstructions(memorySession.files());
  // Okno modelu A4 dla bieżącego modelu; `windowSetting` nieustawione → zachowanie `auto`.
  const windowFor = (name: string): ModelWindowInfo => windowInfoFor({ contextWindow: catalog.contextWindowOf(name), maxOutputTokens: catalog.maxOutputOf(name).default }, coreConfig);
  const windowSetting: WindowSetting = undefined;
  // Każda odpowiedź modelu, także na żądanie kompaktacji, zapisuje znormalizowane zużycie jako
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
    journal.append(event);
  };
  const recordUsage = (message: Message, requestId: string): void =>
    record("usage.settled", { requestId, model, modelCode: model, attempt: 1, usage: settledUsage(message.usage) }, requestId);
  const cacheSession = createCacheSession({ keys: cacheKeys, sink: record, history: journal.replay(), planner: cachePlanner.name, baseline: () => join(session.dir, BASELINE_FILE) });
  // Porty programów hooków (bramy zasobów i agenci Stop) z zasobami zbudowanymi przez integratora;
  // katalogi pochodne wylicza środowisko. Zestaw minimalny: katalog konfiguracji, plik ról, konto
  // procesu i katalog zapasowy stanu. Porty rejestrują się tylko dla programów obecnych w katalogu hooków.
  const extraPorts = danacoProgramPorts({
    gate: { configurationDirectory: accountConfigDir },
    stop: {
      roleFile: join(accountConfigDir, "developer-roles.json"),
      processAccount: () => {
        try {
          return userInfo().username;
        } catch {
          return null;
        }
      },
      stateFallbackDirectory: join(accountConfigDir, "work-state"),
    },
  });
  const hooks =
    options.hooks ??
    createEngineHooks({ env: options.env, cwd: options.cwd, configurationDirectory: accountConfigDir, extraPorts });
  if (store.persist) hooks.attachTranscript(store.transcriptPath);
  hooks.bind(session);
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
  const execute = hooks.wrapExecute(toolExecutor(registry, options, session, keys, hostWorks, () => hooks.variables()), { confirm, notify });
  const signals = loopSignals(session.id);
  const recorded = store.follow(signals, history, turnRecords);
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
  const cacheInspector = createCacheInspector({ keys: cacheKeys, planner: cachePlanner.name, file: () => join(session.dir, SNAPSHOT_FILE) });
  const loop = (events: LoopEvents, signal: AbortSignal): Promise<LoopResult> => {
    native.attach();
    // Pamięć A3: ponowne ładowanie instrukcji po zmianie plików albo katalogu (dryf prefiksu cache).
    if (memorySession.reloadForCwd(options.cwd)) appendInputs(memorySession.loadedEvents("file_changed"));
    // Autokompaktacja A4: próg z okna bieżącego modelu zamiast stałego progu w tokenach.
    const autoCompactor = createAutoCompactor({ model, window: windowFor(model), setting: windowSetting, config: coreConfig });
    const stable = withStartCatalog(styledSystemBase(keys, outputStyle), toolCatalog);
    return runLoop({
      model,
      maxTokens: keys.maxTokens,
      maxTurns: keys.maxTurns,
      system: systemPrompt({ ...keys, systemPrompt: stable }, options.cwd, projectInstructions(), cacheKeys.boundaryMarker),
      tools: catalogWire(wireTools(registry), toolCatalog),
      history,
      send: (params, abort) => cacheRequest.send(params, (next) => client.messages.stream(cacheInspector.observe(client.messages.withIdentity(next)), { signal: abort })),
      execute,
      prepare: cacheRequest.prepare,
      compaction: {
        thresholdTokens: keys.autoCompactTokens,
        maxTokens: keys.compactMaxTokens,
        prompt: keys.compactPrompt,
      },
      shouldCompact: (used) => autoCompactor.shouldCompact(used),
      classifier: () => createOutputClassifier({ env: options.env, cwd: options.cwd }),
      recovery: cacheSession.recovery,
      // Dziennik żądań pisze obok widoków przekazanych przez warstwę prezentacji.
      events: recorded({
        ...events,
        request(sent) {
          events.request?.(sent);
          recordUsage(sent.message, sent.requestId);
          cacheSession.settle(sent);
        },
        compaction(outcome) {
          events.compaction?.(outcome);
          cacheSession.compacted(outcome);
        },
        compacted(before) {
          events.compacted?.(before);
          const now = Date.now();
          journal.append({ seq: journal.lastSeq + 1, logicalTs: now, wallTs: now, sessionId: session.id, type: "context.compacted", actor: "model", payload: autoCompactor.compacted(before, 0, 0, "") });
        },
      }),
      deliveries: () => driver.step(),
      signal,
    });
  };
  // Hook `Stop` zamyka turę; jego komunikaty trafiają do operatora.
  const finished = async (turn: FinishedTurn, signal: AbortSignal): Promise<void> => {
    const stop = await hooks.run("Stop", { stop_reason: turn.result.end }, signal);
    for (const notice of stop.notices) notify(notice);
    await native.turnEnded(turn).catch((failure: unknown) => notify(failure instanceof Error ? failure.message : String(failure)));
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
    compacted: () => native.compacted(),
  });
  // Sesja Operatora dostaje sygnały tur, wejście wiadomości, model sesji i wydawanie kolejki poza końcem tury.
  const operatorDirectory = session.dir;
  const disconnectOperator = connectOperator({
    session: operatorSessions.for(operatorDirectory),
    signals,
    driver,
    history,
    cwd: options.cwd,
    instructions: projectInstructions(),
    model: { stream: (params, abort) => client.messages.stream(params, { signal: abort }), sessionModel: () => model, maxTokens: () => keys.maxTokens },
    native: () => native.attach().native,
    sideEffects: (tool) => registry.get(tool)?.sideEffects,
    release: (turnId) => native.release(turnId, native.background() === 0 && !inbox.wakeful),
    now: () => Date.now(),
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
    agents: options.agents ?? new AgentRegistry(),
    hooks,
    accounts,
    group,
    gateway,
    cache: () => cacheInspector.inspect(journal.replay()),
    setModel(next) {
      if (next !== model) store.record({ type: "model", model: next });
      model = next;
    },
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
    setOutputStyle(style) {
      outputStyle = selectOutputStyle(outputStyleRegistry, style);
      return `Output style set to ${outputStyle?.name ?? DEFAULT_STYLE_NAME}.`;
    },
    async send(text, events, signal, sendOptions) {
      if (accounts.activeFor(group) === undefined) throw noAuth();
      const release = sendOptions?.uuid === undefined ? undefined : ports.rowTurn(sendOptions.uuid);
      try {
        return await driver.send(text, events, signal, sendOptions);
      } finally {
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
    async close(reason) {
      disconnectOperator();
      operatorSessions.close(operatorDirectory);
      hostWorks.close();
      await native.close(reason);
      releaseLoopSignals(session.id);
      releaseConversation(session.id);
      await store.close();
    },
  };
}

export { createEngine, styledSystemBase, systemPrompt };
export type { Engine, EngineOptions, PermissionFn };
