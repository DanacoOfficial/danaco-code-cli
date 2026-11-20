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
import { loadTranscript, saveTranscript, transcriptPath } from "./transcript.ts";
import { describeWithheld, loadSystemInstructions } from "./instructions.ts";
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
  const cacheKeys: CacheKeys = resolveCacheKeys(options.env);
  const loadedInstructions = await loadSystemInstructions(options.env, options.cwd);
  const instructions = loadedInstructions.text;
  const withheldNotice = describeWithheld(loadedInstructions);
  if (withheldNotice !== "") options.emit?.(viewModel(markdown(withheldNotice), { source: "memory" }));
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
    async send(text, events, signal) {
      if (accounts.activeFor(group) === undefined) throw noAuth();
      const prompt = await hooks.prompt(text, signal, { notify, title });
      const hookDirectory = hooks.variables()["DANACO_SESSION"];
      if (hookDirectory) session.dir = hookDirectory;
      if (prompt.blocked) {
        notify(prompt.reason);
        return { end: "completed", turns: 0, last: undefined };
      }
      history.push({ role: "user", content: prompt.content });
      // Dziennik żądań pisze obok widoków przekazanych przez warstwę prezentacji.
      const recording: LoopEvents = {
        ...events,
        message(message, requestId) {
          events.message?.(message, requestId);
          recordUsage(message, requestId);
        },
      };
      try {
        const result = await runLoop({
          model,
          maxTokens: keys.maxTokens,
          maxTurns: keys.maxTurns,
          system: systemPrompt(keys, options.cwd, instructions),
          tools: wireTools(registry),
          history,
          send: (params, abort) => client.messages.stream(params, { signal: abort }),
          execute,
          prepare: (params) => applyRequestPlan(params, cacheKeys).params,
          compaction: {
            thresholdTokens: keys.autoCompactTokens,
            maxTokens: keys.compactMaxTokens,
            prompt: keys.compactPrompt,
          },
          classifier: () => createOutputClassifier({ env: options.env, cwd: options.cwd }),
          events: recording,
          signal,
        });
        // Hook `Stop` zamyka turę; jego komunikaty trafiają do operatora.
        const stop = await hooks.run("Stop", { stop_reason: result.end }, signal);
        for (const notice of stop.notices) notify(notice);
        return result;
      } finally {
        persist();
        await journal.flush();
      }
    },
  };
}

export { createEngine, systemPrompt };
export type { Engine, EngineOptions, PermissionFn };
