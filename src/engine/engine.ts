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
import { homedir, userInfo } from "node:os";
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
import type { Message, MessageParam, TextBlockParam, ToolDefinition as WireToolDefinition } from "../sdk/types.ts";
import { createCachePort, resolveCacheKeys } from "../cache/index.ts";
import type { CacheKeys } from "../cache/index.ts";
import { ModelCatalog, catalogDefaults, createAutoCompactor, resolveCoreConfig, windowInfoFor } from "../core/index.ts";
import type { CoreConfig, ModelWindowInfo, WindowSetting } from "../core/index.ts";
import { createSessionOps } from "./session-ops.ts";
import type { SessionOpsRuntime } from "./session-ops.ts";
import { createMemorySession } from "../memory/index.ts";
import type { PipelineContext } from "./pipeline-ports.ts";
import type { EventInput } from "../core/event.ts";
import type { LoopCachePort } from "./loop.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "../tools/registry.ts";
import { configureWorkflow } from "../tools/workflow/workflow-tool.ts";
import { workflowRunnerFor } from "../tools/workflow/wiring.ts";
import { builtinWorkflowScripts } from "../tools/workflow/builtin-scripts.ts";
import type { PermissionDecision, PermissionRequest, ToolRegistry } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import type { ViewModel } from "../view/index.ts";
import { createEngineHooks } from "../hooks/engine-hooks.ts";
import { createOutputClassifier } from "../hooks/danaco/quality/code-defects/classifier.ts";
import type { EngineHooks } from "../hooks/engine-hooks.ts";
import { DanacoError, ok } from "../shared/index.ts";
import { readEngineKeys } from "./keys.ts";
import type { EngineKeys } from "./keys.ts";
import { runLoop } from "./loop.ts";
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
import { createTranscriptChain, loadTranscript, saveTranscript, transcriptPath } from "./transcript.ts";
import type { TranscriptEntryMeta } from "./transcript.ts";
import { assembleSystemBlocks, buildSystemPrompt, describeWithheld, loadSystemInstructions } from "./instructions.ts";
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
import { openJournal } from "../core/journal.ts";
import type { EnvelopedEvent } from "../core/event.ts";
import type { JournalBackend } from "../core/keys.ts";
import type { LoopEvents, LoopResult, ToolCall, ToolOutcome } from "./loop.ts";
import { classifierModelPort } from "./classifier-port.ts";
import type { ClassifierModelPort } from "../permissions/types.ts";

type PermissionFn = (request: PermissionRequest) => Promise<PermissionDecision>;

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
  // Wznowienie zapisuje do nowej sesji (rozwidlenie), nie nadpisując źródła.
  forkSession?: boolean;
  // Wyłącza zapis transkryptu (sesja nietrwała).
  sessionPersistence?: boolean;
  // Wznowienie od wskazanego wpisu transkryptu (uuid): historia jest przycinana do niego włącznie.
  resumeSessionAt?: string;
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
  send(text: string, events: LoopEvents, signal: AbortSignal): Promise<LoopResult>;
  setModel(model: string): void;
  // Przeładowanie podsystemów na żądanie polecenia; zwraca komunikat dla operatora.
  reloadPlugins(): string;
  reloadSkills(): string;
  // Sterowanie sesją (polecenia /rewind, /fork, /resume): zwracają komunikat dla operatora.
  rewind(): string;
  fork(): string;
  resumeSession(sessionId: string): string;
  // Zmiana stylu odpowiedzi (polecenie /output-style); zwraca komunikat dla operatora.
  setOutputStyle(style: string): string;
}

// Katalog nadrzędny sesji; wznowienie wczytuje transkrypt z podkatalogu o identyfikatorze sesji.
function sessionRootOf(keys: EngineKeys): string {
  return keys.sessionsRoot ?? join(homedir(), ".danaco", "sessions");
}

// Sesje leżą domyślnie w katalogu domowym, a nie tymczasowym, bo wznowienie ma działać także po
// ponownym uruchomieniu komputera. Identyfikator ma postać UUID, jak w hookach sesji serwera.
function createForkSession(keys: EngineKeys): { id: string; dir: string } {
  const id = randomUUID();
  const dir = join(sessionRootOf(keys), id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { id, dir };
}

function prepareSession(keys: EngineKeys, resume: string | undefined): { id: string; dir: string } {
  const id = resume ?? randomUUID();
  const root = sessionRootOf(keys);
  const dir = resume === undefined && keys.sessionDir !== undefined ? keys.sessionDir : join(root, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { id, dir };
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + `\n[output truncated: ${text.length - max} more characters]`;
}

/** Błąd narzędzia wraca do modelu jako wynik z oznaczeniem błędu, a nie jako wyjątek. */
function toolExecutor(
  registry: ToolRegistry,
  options: EngineOptions,
  session: { id: string; dir: string },
  keys: EngineKeys,
  hookVariables: () => Record<string, string> = () => ({}),
): (call: ToolCall, signal: AbortSignal) => Promise<ToolOutcome> {
  return async (call, signal) => {
    const context = createToolContext({
      env: { ...options.env, ...hookVariables() },
      cwd: options.cwd,
      signal,
      session,
      emit: options.emit ?? (() => {}),
      permission: options.permission,
    });
    const result = await runBuiltinTool(registry, call.name, call.input, context);
    if (!result.ok) {
      const hint = result.error.hint ? `\n${result.error.hint}` : "";
      return {
        content: clip(`${result.error.code}: ${result.error.message}${hint}`, keys.toolResultMaxChars),
        isError: true,
      };
    }
    const value = result.value;
    const text = value.text ?? (value.data === undefined ? "(no output)" : JSON.stringify(value.data));
    return {
      content: clip(text, keys.toolResultMaxChars),
      isError: value.isError === true,
    };
  };
}

function wireTools(registry: ToolRegistry): WireToolDefinition[] {
  return registry.wire().map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: { ...tool.input_schema },
  }));
}

/**
 * Wyłącznie treść systemowa Danaco; literał tożsamości toru subskrypcji dokłada sektor SDK jako
 * pierwszy blok `system`. Instrukcje projektu (`DANACO.md`) wchodzą na końcu, o ile istnieją.
 */
function systemPrompt(keys: EngineKeys, cwd: string, instructions = ""): string {
  const base = `${keys.systemPrompt}\n\nWorking directory: ${cwd}\nPlatform: ${process.platform}`;
  return instructions.trim() === "" ? base : `${base}\n\nProject instructions:\n\n${instructions}`;
}

/**
 * Prefiks stały promptu z uwzględnieniem stylu odpowiedzi do granicy statyczny/dynamiczny: styl spoza
 * domyślnego może zdjąć instrukcje kodu (shouldKeepCodingInstructions) i dodać własny prompt
 * (outputStylePrompt). Styl domyślny (null) daje prompt bazowy, katalog roboczy i platformę bez zmian.
 */
function styledSystemBase(keys: EngineKeys, cwd: string, style: OutputStyle | null): string {
  const coding = shouldKeepCodingInstructions(style) ? keys.systemPrompt : "";
  const stylePrompt = outputStylePrompt(style) ?? "";
  const head = [coding, stylePrompt].filter((part) => part.trim() !== "").join("\n\n");
  return `${head}\n\nWorking directory: ${cwd}\nPlatform: ${process.platform}`;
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
  for (const tool of registryTools(programsRuntime)) registry.register(tool);
  // Zasoby MCP: podmiana wariantów domyślnych (pusty provider) na warianty z realnym providerem połączeń.
  for (const tool of mcpTools(programs.provider)) {
    registry.unregister(tool.name);
    registry.register(tool);
  }
  const cacheKeys: CacheKeys = resolveCacheKeys(options.env);
  const coreConfig: CoreConfig = resolveCoreConfig(options.env);
  const catalog = await loadModelCatalog(options.env);
  const cachePort = createCachePort(cacheKeys);
  // Tor subskrypcji (logowanie tokenem) wydłuża TTL cache; apiKey/apiKeyHelper go nie wydłuża.
  const subscriber = auth?.kind === "token";
  const loadedInstructions = await loadSystemInstructions(options.env, options.cwd);
  const withheldNotice = describeWithheld(loadedInstructions);
  if (withheldNotice !== "") options.emit?.(viewModel(markdown(withheldNotice), { source: "memory" }));
  // Rozwidlenie wznowienia: nowy katalog sesji; transkrypt źródłowy pozostaje nietknięty.
  const forking = options.forkSession === true && options.resume !== undefined;
  const session = forking ? createForkSession(keys) : prepareSession(keys, options.resume);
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
  const historyFile = transcriptPath(session.dir, keys.transcriptFile);
  // Źródło wznowienia to transkrypt sesji `resume`; przy rozwidleniu różni się od pliku zapisu.
  const sourceFile = options.resume === undefined ? undefined : transcriptPath(join(sessionRootOf(keys), options.resume), keys.transcriptFile);
  const restored = sourceFile === undefined ? undefined : loadTranscript(sourceFile);
  let model = options.model ?? restored?.model ?? keys.model;
  const history: MessageParam[] = restored ? [...restored.messages] : [];
  // Wznowienie od wpisu: przycina historię do wpisu o danym uuid włącznie (parytet --resume-session-at).
  if (options.resumeSessionAt !== undefined && restored?.entries !== undefined) {
    const cut = restored.entries.findIndex((entry) => entry.uuid === options.resumeSessionAt);
    if (cut >= 0) {
      const keep = restored.entries.slice(0, cut + 1).filter((entry) => entry.type === "user" || entry.type === "assistant").length;
      if (keep < history.length) history.splice(keep, history.length - keep);
    }
  }
  options.onClassifierPort?.(classifierModelPort((params, call) => client.messages.create(params, call), () => model));
  // Dziennik żądań jest dopisywany; wznowienie wczytuje poprzednie zdarzenia, aby numer rósł dalej.
  const journal = openJournal(keys.journalBackend as JournalBackend, join(session.dir, keys.journalFile));
  await journal.load();
  // Operacje sesji A2: granice tur, tożsamość fork/root i wznowienie przerwanej tury.
  const sessionOps: SessionOpsRuntime = createSessionOps({ sessionId: session.id, resume: options.resume, cwd: options.cwd, config: coreConfig });
  if (restored) sessionOps.recordMessages(history);
  // Łańcuch wpisów transkryptu (uuid/parentUuid) zasilany ziarnem wznowienia; tytuł z hooka sesji.
  const chain = createTranscriptChain({ entries: restored?.entries ?? [], boundaries: restored?.compactBoundaries ?? [] });
  let chainedCount = (restored?.entries ?? []).filter((entry: TranscriptEntryMeta) => entry.type === "user" || entry.type === "assistant").length;
  let sessionTitle: string | undefined = restored?.title;
  const syncChain = (): void => {
    while (chainedCount < history.length) {
      const message = history[chainedCount];
      if (message !== undefined) chain.append(message);
      chainedCount++;
    }
  };
  // Zdarzenia dziennika z wejść bez numeracji (pamięć); numer i znaczniki czasu nadaje dziennik.
  const appendInputs = (events: readonly EventInput[]): void => {
    for (const input of events) {
      const now = Date.now();
      journal.append({ seq: journal.lastSeq + 1, logicalTs: now, wallTs: now, ...input });
    }
  };
  appendInputs(memorySession.loadedEvents("session_start"));
  // Okno modelu A4 dla bieżącego modelu; `windowSetting` nieustawione → zachowanie `auto`.
  const windowFor = (name: string): ModelWindowInfo => windowInfoFor({ contextWindow: catalog.contextWindowOf(name), maxOutputTokens: catalog.maxOutputOf(name).default }, coreConfig);
  const windowSetting: WindowSetting = undefined;
  // Pierwsze żądanie po wznowieniu rozgrzewa prefiks cache; dalej źródło to `sdk`.
  let firstRequest = options.resume !== undefined;
  const pipelineContextFor = (): PipelineContext => {
    const querySource = firstRequest ? "resume_cache_warm" : "sdk";
    firstRequest = false;
    return { querySource, subscriber, usingOverage: false, window: windowFor(model), windowSetting, coreConfig };
  };
  // Port cache pętli: jedna instancja degradacji na sesję; kontekst TTL/rozmieszczenia liczony na żądanie.
  const loopCache: LoopCachePort = {
    prepare: (params) => cachePort.prepare(params, pipelineContextFor()),
    placementFactsOf: (plan) => cachePort.placementFactsOf(plan),
    onWireError: (status, message, facts) => cachePort.onWireError(status, message, facts),
    onRetrySucceeded: () => cachePort.onRetrySucceeded(),
  };
  // Cel zapisu transkryptu; polecenie /resume przełącza go na katalog wznawianej sesji.
  let saveTarget = historyFile;
  const persist = (): void => {
    if (options.sessionPersistence === false) return;
    syncChain();
    saveTranscript(saveTarget, {
      sessionId: session.id,
      model,
      cwd: options.cwd,
      savedAt: new Date().toISOString(),
      messages: history,
      entries: [...chain.entries()],
      compactBoundaries: [...chain.boundaries()],
      identity: sessionOps.identityView(),
      ...(sessionTitle !== undefined ? { title: sessionTitle } : {}),
    });
  };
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
      payload: { requestId, model, modelCode: model, attempt: 1, usage: message.usage, usageNormalized: cachePort.normalizeUsage(message.usage) },
    };
    journal.append(event);
  };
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
  hooks.attachTranscript(historyFile);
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
    sessionTitle = text;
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
  const execute = hooks.wrapExecute(toolExecutor(registry, options, session, keys, () => hooks.variables()), { confirm, notify });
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
    setModel(next) {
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
    rewind() {
      try {
        const ended = sessionOps.turns().filter((turn) => turn.endedSeq !== undefined);
        if (ended.length === 0) return "No completed turn to rewind.";
        const target = ended[ended.length - 2];
        if (target === undefined) {
          history.splice(0, history.length);
        } else {
          const { replay } = sessionOps.rewindTo(target.turnId);
          history.splice(0, history.length, ...replay);
        }
        sessionOps.recordMessages(history);
        persist();
        return target === undefined ? "Rewound to the start of the conversation." : "Rewound the conversation by one turn.";
      } catch (failure) {
        return `Rewind failed: ${String(failure)}`;
      }
    },
    fork() {
      try {
        const { newSessionId, replay } = sessionOps.fork();
        const dir = join(sessionRootOf(keys), newSessionId);
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        saveTranscript(transcriptPath(dir, keys.transcriptFile), {
          sessionId: newSessionId,
          model,
          cwd: options.cwd,
          savedAt: new Date().toISOString(),
          messages: [...replay],
          identity: sessionOps.identityView(),
        });
        return `Forked session ${newSessionId}; resume it with --resume ${newSessionId}.`;
      } catch (failure) {
        return `Fork failed: ${String(failure)}`;
      }
    },
    resumeSession(sessionId) {
      try {
        const loaded = loadTranscript(transcriptPath(join(sessionRootOf(keys), sessionId), keys.transcriptFile));
        history.splice(0, history.length, ...loaded.messages);
        session.id = sessionId;
        session.dir = join(sessionRootOf(keys), sessionId);
        saveTarget = transcriptPath(session.dir, keys.transcriptFile);
        if (loaded.model) model = loaded.model;
        sessionOps.recordMessages(history);
        return `Resumed session ${sessionId}.`;
      } catch (failure) {
        return `Cannot resume ${sessionId}: ${String(failure)}`;
      }
    },
    setOutputStyle(style) {
      outputStyle = selectOutputStyle(outputStyleRegistry, style);
      return `Output style set to ${outputStyle?.name ?? DEFAULT_STYLE_NAME}.`;
    },
    async send(text, events, signal) {
      if (accounts.activeFor(group) === undefined) throw noAuth();
      const prompt = await hooks.prompt(text, signal, { notify, title });
      const hookDirectory = hooks.variables()["DANACO_SESSION"];
      if (hookDirectory) session.dir = hookDirectory;
      if (prompt.blocked) {
        notify(prompt.reason);
        return { end: "completed", turns: 0, last: undefined };
      }
      // Pamięć A3: ponowne ładowanie instrukcji po zmianie plików/katalogu (dryf prefiksu cache).
      if (memorySession.reloadForCwd(options.cwd)) appendInputs(memorySession.loadedEvents("file_changed"));
      // Granica promptu A6: system jako bloki statyczny/dynamiczny ze znacznikiem granicy plannera A1.
      const parts = buildSystemPrompt(styledSystemBase(keys, options.cwd, outputStyle), memorySession, { withheld: loadedInstructions.withheld });
      const systemBlocks: TextBlockParam[] = assembleSystemBlocks(parts, cacheKeys.boundaryMarker);
      // Autokompaktacja A4: próg z okna bieżącego modelu zamiast stałej 750000.
      const autoCompactor = createAutoCompactor({ model, window: windowFor(model), setting: windowSetting, config: coreConfig });
      // Granica tury A2: indeks pierwszej wiadomości tury i identyfikatory żądań do przypięcia.
      const startedSeq = history.length;
      history.push({ role: "user", content: prompt.content });
      let turnOpen = false;
      try {
        sessionOps.recordMessages(history);
        sessionOps.beginTurn(startedSeq);
        turnOpen = true;
      } catch (failure) {
        notify(`Session turn bookkeeping failed to start: ${String(failure)}`);
      }
      const requestIds: string[] = [];
      let compacted = false;
      // Dziennik żądań pisze obok widoków przekazanych przez warstwę prezentacji.
      const recording: LoopEvents = {
        ...events,
        message(message, requestId) {
          events.message?.(message, requestId);
          requestIds.push(requestId);
          recordUsage(message, requestId);
        },
        compacted(before) {
          events.compacted?.(before);
          compacted = true;
          const now = Date.now();
          journal.append({ seq: journal.lastSeq + 1, logicalTs: now, wallTs: now, sessionId: session.id, type: "context.compacted", actor: "model", payload: autoCompactor.compacted(before, 0, 0, "") });
        },
      };
      try {
        const result = await runLoop({
          model,
          maxTokens: keys.maxTokens,
          maxTurns: keys.maxTurns,
          system: systemBlocks,
          tools: wireTools(registry),
          history,
          send: (params, abort) => client.messages.stream(params, { signal: abort }),
          execute,
          cache: loopCache,
          compaction: {
            thresholdTokens: keys.autoCompactTokens,
            maxTokens: keys.compactMaxTokens,
            prompt: keys.compactPrompt,
          },
          shouldCompact: (used) => autoCompactor.shouldCompact(used),
          classifier: () => createOutputClassifier({ env: options.env, cwd: options.cwd }),
          events: recording,
          signal,
        });
        // Hook `Stop` zamyka turę; jego komunikaty trafiają do operatora.
        const stop = await hooks.run("Stop", { stop_reason: result.end }, signal);
        for (const notice of stop.notices) notify(notice);
        return result;
      } finally {
        if (turnOpen) {
          try {
            sessionOps.recordMessages(history);
            sessionOps.endTurn(requestIds, compacted);
          } catch (failure) {
            notify(`Session turn bookkeeping failed to close: ${String(failure)}`);
          }
        }
        persist();
        await journal.flush();
      }
    },
  };
}

export { createEngine, systemPrompt };
export type { Engine, EngineOptions, PermissionFn };
