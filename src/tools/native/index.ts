// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { resolve } from "node:path";
import { tools as debugTools } from "./agents/debug/index.ts";
import { tools as agentsTools } from "./agents/index.ts";
import { disarmSession, tools as orchestrationTools } from "./agents/orchestration/index.ts";
import { tools as reviewTools } from "./agents/review/index.ts";
import { Executor, OPERATOR_RESULTS_DIRECTORY, SEAL_AREA, ToolRegistry, systemClock } from "./core/index.ts";
import type { Clock, DeliveryChannel, DeliveryEvent, EnvSource, ExecutorOptions, PermissionDecision, PermissionRequest, Receipt, SecretsGuard, ToolDefinition } from "./core/index.ts";
import { tools as cronTools } from "./cron/index.ts";
import { tools as deleteTools } from "./files/delete/index.ts";
import { tools as filesTools } from "./files/index.ts";
import { tools as writeTools } from "./files/write/index.ts";
import { tools as gitTools } from "./git/index.ts";
import { tools as codeTools } from "./lsp/code/index.ts";
import { api as lspApi, tools as lspTools } from "./lsp/index.ts";
import { tools as mediaTools } from "./media/index.ts";
import { tools as programsTools } from "./programs/index.ts";
import { tools as remoteTools } from "./remote/index.ts";
import { AREA as QUEUE_AREA, ASSISTANT_MESSAGE, PromptQueue, createPromptRelease, tools as promptQueryTools } from "./prompt-query/index.ts";
import type { PromptRelease } from "./prompt-query/index.ts";
import { SAFETY_AREA, onRestored, tools as safetyTools } from "./safety/index.ts";
import { RelayChannel, contextualServices, permissionsPreview, toolsCatalog } from "./services.ts";
import { tools as attachTools } from "./session/attach/index.ts";
import { connectTurnSignal, tools as checkpointTools } from "./session/checkpoint/index.ts";
import type { TurnSignal } from "./session/checkpoint/index.ts";
import { tools as sessionTools } from "./session/index.ts";
import { tools as operatorTools } from "./session/operator/index.ts";
import { tools as rewindTools } from "./session/rewind/index.ts";
import { createWorkspaceAccess, tools as workspaceTools } from "./session/workspace/index.ts";
import { AREA as ASSIST_AREA, GUARD_RULES, SERVICES as ASSIST_SERVICES, createWiring, tools as subAssistTools } from "./sub-assist/index.ts";
import type { AssistantModel, GuardSchedule, MainContextProvider, MainControl, MainSessionStream, OperatorGate, WindowSink } from "./sub-assist/index.ts";
import { tools as dispatchTools } from "./tasks/dispatch/index.ts";
import { tools as tasksTools } from "./tasks/index.ts";
import { tools as terminalTools } from "./terminal/index.ts";
import { readTerminalSettings } from "./terminal/settings.ts";
import { createWorkHost, tools as workTools } from "./terminal/work/index.ts";
import type { WorkHost } from "./terminal/work/index.ts";
import { tools as verifyTools } from "./verify/index.ts";
import { tools as vmTools } from "./vm/index.ts";
import { readWebSettings } from "./web/config.ts";
import { tools as webTools } from "./web/index.ts";

/** Narzędzia według programu; podkatalogi programu są dołączone do jego tablicy. */
const programs: Readonly<Record<string, readonly ToolDefinition[]>> = {
  safety: safetyTools,
  files: [...filesTools, ...writeTools, ...deleteTools],
  terminal: [...terminalTools, ...workTools],
  web: webTools,
  tasks: [...tasksTools, ...dispatchTools],
  session: [...sessionTools, ...operatorTools, ...attachTools, ...workspaceTools, ...checkpointTools, ...rewindTools],
  agents: [...agentsTools, ...orchestrationTools, ...reviewTools, ...debugTools],
  programs: programsTools,
  vm: vmTools,
  cron: cronTools,
  lsp: [...lspTools, ...codeTools],
  git: gitTools,
  verify: verifyTools,
  "prompt-query": promptQueryTools,
  "sub-assist": subAssistTools,
  media: mediaTools,
  remote: remoteTools,
};

/** Wszystkie narzędzia natywne w kolejności programów. */
const tools: readonly ToolDefinition[] = Object.values(programs).flat();

/** Interfejsy między programami niezależne od wykonawcy; `createNative` dokłada `executor`, `work`, `tools` i połączenia programów prompt. */
const services: Readonly<Record<string, unknown>> = contextualServices();

/** Stan przestrzeni roboczej, magazyn punktów kontrolnych i rejestr prób ponownego wykonania tury w obszarze programu `session`. */
const SESSION_AREAS: readonly string[] = ["session/workspace", "session/checkpoint", "session/rewind"];
/**
 * Obszary katalogu sesji ze stanem Operatora (kolejka, asystenci boczni, wyniki wywołań z rolą Operatora, przestrzeń robocza, punkty kontrolne) oraz magazyn migawek,
 * dziennik i kosz warstwy safety: agent nie czyta ich ani nie zapisuje narzędziami plików i terminalem.
 */
const OPERATOR_AREAS: readonly string[] = [QUEUE_AREA, ASSIST_AREA, OPERATOR_RESULTS_DIRECTORY, SEAL_AREA, SAFETY_AREA, ...SESSION_AREAS];
const PROTECTED_VARIABLE = "DANACO_TOOLS_FILES_PATHS_PROTECTED";
/** Obszar stanu programu i narzędzie odczytu, które po przywróceniu pliku przez Undo odświeża terminy albo tablicę zadań. */
const RESTORE_REFRESH: ReadonlyArray<[string, string]> = [
  ["cron", "CronList"],
  ["tasks", "TaskList"],
];
const MINUTE_MS = 60_000;

interface NativeOptions {
  /** Środowisko sesji; wymaga `DANACO_SESSION`. */
  env: EnvSource;
  cwd?: string;
  clock?: Clock;
  channel?: DeliveryChannel;
  permission?: (request: PermissionRequest) => Promise<PermissionDecision>;
  /** Podgląd decyzji bramki uprawnień bez pytania Operatora (interfejs `permissions` narzędzia SessionPolicy). */
  permissionPreview?: (request: PermissionRequest) => PermissionDecision | Promise<PermissionDecision>;
  secrets?: SecretsGuard | null;
  /** Stały identyfikator rozmowy Code CLI; bez niego zadania utracone są zgłaszane jako obce. */
  origin?: string;
  /** Sygnał końca tury agenta głównego; podłączony zleca stan początkowy i punkt kontrolny SessionCheckpoint po każdej turze. */
  turnSignal?: TurnSignal;
  /** Interfejsy dostarczane przez Code CLI (`usage`, `hooks`, `vm_backends`, `sub_assist_model`, `sub_assist_main_context`, `sub_assist_window`, `sub_assist_main_stream`, `sub_assist_main_control`) albo zastępujące domyślne. */
  services?: Record<string, unknown>;
  definitions?: boolean;
  plugins?: string;
  /** Cel wykonania narzędzi: transport albo funkcja zwracająca transport bieżącego celu sesji; bez niego narzędzia pracują na hoście lokalnym. */
  target?: ExecutorOptions["target"];
}

/** Złożone narzędzia natywne jednej sesji: rejestr, wykonawca w tle i interfejsy między programami. */
interface Native {
  registry: ToolRegistry;
  executor: Executor;
  work: WorkHost;
  /** Przyjmuje wywołanie narzędzia i wraca natychmiast; wynik nadejdzie zdarzeniem kanału doręczeń. */
  submit(tool: string, input: unknown): Receipt;
  /**
   * Polecenie wpisane przez Operatora w Code CLI albo oknie bocznym: wywołanie z rolą Operatora rdzenia. Nigdy dla wywołań modelu:
   * wywołania narzędzi zgłaszane przez model asystenta bocznego dostają wyłącznie upoważnienie `assistant` z nazwą asystenta.
   */
  operator(tool: string, input: unknown): Receipt;
  /** Czy zadanie przyjęto z rolą Operatora; jego zdarzenia należą do Operatora, nie do kontekstu agenta. */
  isOperatorWork(id: string): boolean;
  /** Wydawanie pozycji kolejki PromptQuery po zakończonej turze; wiadomość nadchodzi zdarzeniem `operator`. */
  promptRelease: PromptRelease;
  /** Wywołania okien bocznych asystentów w roli Operatora: `assistants.submit(native.operator, wejście, okno)`; zdarzenia tych zadań należą do okna (`assistants.owns(id)`, `isOperatorWork(id)`), nie do kontekstu agenta. */
  assistants: OperatorGate;
  attach(channel: DeliveryChannel): void;
  /** Zatrzymuje subskrypcje, bariery agentów, serwery języka i wszystkie zadania w tle. */
  shutdown(reason?: string): Promise<void>;
}

/** Rejestr wszystkich narzędzi; SearchWeb jest pomijane, gdy Operator wyłączył wyszukiwanie w sieci. */
function createRegistry(env: EnvSource = {}): ToolRegistry {
  const registry = new ToolRegistry();
  const searchEnabled = readWebSettings(env).SEARCH_ENABLED;
  for (const [program, list] of Object.entries(programs)) registry.registerAll(program, searchEnabled ? list : list.filter((tool) => tool.name !== "SearchWeb"));
  return registry;
}

/** Ścieżki bezwzględne obszarów stanu Operatora w katalogu sesji. */
function operatorPaths(env: EnvSource): string[] {
  const session = (env["DANACO_SESSION"] ?? "").trim();
  return session === "" ? [] : OPERATOR_AREAS.map((area) => resolve(session, "native", area));
}

/** Środowisko sesji z obszarami stanu Operatora dopisanymi do ścieżek chronionych strażnicy. */
function guardedEnv(env: EnvSource): EnvSource {
  const areas = operatorPaths(env);
  if (areas.length === 0) return env;
  const current = (env[PROTECTED_VARIABLE] ?? "").split(":").filter((entry) => entry.trim() !== "");
  return { ...env, [PROTECTED_VARIABLE]: [...new Set([...current, ...areas])].join(":") };
}

/** Kanał wiadomości kolejki: treść Operatora (PromptQuery, SubpromAssist) trafia do agenta zdarzeniem `operator`, pozycja dodana przez koordynatora zdarzeniem `assistant`. */
function operatorChannel(executor: Executor, fallback: DeliveryChannel): DeliveryChannel {
  return {
    deliver(event: DeliveryEvent): void {
      if (event.type !== "result") return fallback.deliver(event);
      const message = { id: event.id, text: event.text, tool: event.tool, command: event.command, messagePath: event.resultPath, data: event.data };
      const data = (event.data ?? {}) as { kind?: unknown; origin?: unknown };
      if (data.kind === ASSISTANT_MESSAGE && typeof data.origin === "string") executor.assistantMessage({ ...message, actor: data.origin });
      else executor.operatorMessage(message);
    },
  };
}

/** Interfejs `sub_assist_queue`: zatwierdzony prompt trafia do kolejki PromptQuery. */
function queuePort(queue: PromptQueue) {
  return {
    async add(content: string, position?: number): Promise<{ id: string; number: number }> {
      const change = await queue.add([content], position);
      const item = change.items[0];
      if (item === undefined) throw new Error("Kolejka nie przyjęła pozycji.");
      return { id: item.id, number: change.state.pending.findIndex((entry) => entry.id === item.id) + 1 };
    },
  };
}

/** Po cofnięciu zmiany pliku stanu programu zgłasza ciche wywołanie odczytu, które uzgadnia terminy i tablicę zadań. */
function refreshOnRestore(executor: Executor): () => void {
  const areas = RESTORE_REFRESH.map(([area, tool]): [string, string] => [executor.session.path(area) + "/", tool]);
  return onRestored((paths) => {
    for (const [prefix, tool] of areas) if (paths.some((path) => path.startsWith(prefix))) executor.submit(tool, {}, { delivery: "none" });
  });
}

/** Harmonogram ocen okresowych asystentów na sygnałach okresowych rdzenia; wpis znika z katalogu sesji przy `remove`. */
function guardSchedule(executor: Executor): GuardSchedule {
  const entryOf = (record: { name: string; everyMs: number | null }) => ({ id: record.name, name: record.name, every_min: Math.round((record.everyMs ?? 0) / MINUTE_MS) });
  return {
    create: (entry) => entryOf(executor.setSignal({ name: entry.name, delayMs: entry.every_min * MINUTE_MS, everyMs: entry.every_min * MINUTE_MS })),
    remove: (id) => void executor.cancelDeferred(id),
    list: () =>
      executor
        .deferred()
        .filter((record) => record.signal === true)
        .map(entryOf),
  };
}

/** Ostrzeżenia pulpitu `Status` o ochronie stanu Operatora: izolacja poleceń terminala i odrzucone zmiany plików pod pieczęcią. */
function protectionWarnings(executor: Executor, env: EnvSource): string[] {
  const found: string[] = [];
  const status = executor.isolation.current();
  if (readTerminalSettings(env).isolation === "off") found.push("izolacja terminala wyłączona ustawieniem Operatora; treść kolejki Operatora jest dostępna dla poleceń terminala");
  else if (status === null) found.push("izolacja terminala: samosprawdzenie w toku");
  else if (status.state === "unavailable") found.push("izolacja terminala niedostępna (" + status.reason + "); treść kolejki Operatora jest dostępna dla poleceń terminala, integralność zapewnia pieczęć");
  const rejected = executor.seal.status().violations;
  if (rejected > 0) found.push("pieczęć stanu Operatora: odrzucone zmiany plików poza uprawnionym kodem: " + rejected);
  return found;
}

/** Interfejs Code CLI podany w `options.services`; brak daje `undefined`. */
function provided<T>(options: NativeOptions, name: string): T | undefined {
  return options.services?.[name] as T | undefined;
}

/**
 * Połączenia trzech asystentów bocznych: narzędzia sprawdzające z rejestru, kolejka, kanał agenta głównego i harmonogram.
 * `internal` zbiera zadania zgłoszone przez samych asystentów (narzędzia sprawdzające, oceny własne): ich zdarzenia nie opuszczają rejestru.
 */
function assistantWiring(options: NativeOptions, executor: Executor, registry: ToolRegistry, parts: { env: EnvSource; clock: Clock; queue: PromptQueue; mainAgent: DeliveryChannel; internal: Set<string> }) {
  const stream = provided<MainSessionStream>(options, ASSIST_SERVICES.mainStream);
  const control = provided<MainControl>(options, ASSIST_SERVICES.mainControl);
  const model = provided<AssistantModel>(options, ASSIST_SERVICES.model);
  const mainContext = provided<MainContextProvider>(options, ASSIST_SERVICES.mainContext);
  const window = provided<WindowSink>(options, ASSIST_SERVICES.window);
  return createWiring({
    env: parts.env,
    session: executor.session,
    clock: parts.clock,
    submit: (tool, input, role) => {
      const receipt = executor.submit(tool, input, { ...(role ?? {}), definition: false });
      if (receipt.id !== null) parts.internal.add(receipt.id);
      return receipt;
    },
    definitions: registry.list(),
    queue: queuePort(parts.queue),
    mainAgent: parts.mainAgent,
    rules: GUARD_RULES,
    schedule: guardSchedule(executor),
    ...(model === undefined ? {} : { model }),
    ...(mainContext === undefined ? {} : { mainContext }),
    ...(window === undefined ? {} : { window }),
    ...(stream === undefined ? {} : { stream }),
    ...(control === undefined ? {} : { control }),
  });
}

/** Składa narzędzia natywne dla sesji Code CLI; terminy zadań cyklicznych i odroczonych wznawia rdzeń. */
function createNative(options: NativeOptions): Native {
  const clock = options.clock ?? systemClock;
  const env = guardedEnv(options.env);
  const registry = createRegistry(env);
  const relay = new RelayChannel(options.channel ?? null);
  const wired: Record<string, unknown> = { ...services };
  const executor = new Executor({
    registry,
    env,
    clock,
    channel: relay,
    services: wired,
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.origin === undefined ? {} : { origin: options.origin }),
    ...(options.permission === undefined ? {} : { permission: options.permission }),
    ...(options.secrets === undefined ? {} : { secrets: options.secrets }),
    ...(options.target === undefined ? {} : { target: options.target }),
    workspace: (host) => createWorkspaceAccess(host),
    definitions: options.definitions ?? true,
    ...(options.plugins === undefined ? {} : { plugins: options.plugins }),
    hidden: operatorPaths(env),
    claimSeal: true,
  });
  void executor.isolation.ready();
  const work = createWorkHost({ executor, channel: relay, env, clock });
  const submit = (tool: string, input: unknown): Receipt => work.submit(tool, input);
  const messages = operatorChannel(executor, relay);
  const internal = new Set<string>();
  const assistants = assistantWiring(options, executor, registry, { env, clock, queue: new PromptQueue({ env, clock }), mainAgent: messages, internal });
  relay.intercept((event) => {
    assistants.deliver(event);
    if (!internal.has(event.id)) return false;
    if (event.type === "result") internal.delete(event.id);
    return true;
  });
  const stopSignals = executor.onSignal((name) => void assistants.fire(name));
  const stopSeal = executor.seal.onViolation((violation) => {
    if (violation.escalate) assistants.integrity({ text: violation.text, file: violation.file, reason: violation.reason, restored: violation.restored, rejected_path: violation.rejectedPath });
  });
  Object.assign(wired, {
    executor: { submit },
    work,
    tools: toolsCatalog(registry, () => executor.settings.resultLimit),
    session_warnings: { warnings: () => protectionWarnings(executor, env) },
    ...assistants.services,
  });
  if (options.permissionPreview !== undefined) wired["permissions"] = permissionsPreview(options.permissionPreview);
  Object.assign(wired, options.services ?? {});
  const stopRefresh = refreshOnRestore(executor);
  assistants.start();
  const stopTurns = options.turnSignal === undefined ? null : connectTurnSignal(options.turnSignal, executor);
  return {
    registry,
    executor,
    work,
    submit,
    operator: (tool, input) => executor.submit(tool, input, { role: "operator" }),
    isOperatorWork: (id) => executor.work(id)?.role === "operator",
    promptRelease: createPromptRelease({ env, clock, channel: messages }),
    assistants: assistants.gate,
    attach: (channel) => relay.attach(channel),
    async shutdown(reason) {
      work.monitors.close();
      stopRefresh();
      stopSignals();
      stopSeal();
      stopTurns?.();
      await assistants.stop();
      disarmSession(executor.session.dir);
      await executor.shutdown(reason);
      lspApi.shutdown();
    },
  };
}

export { programs, tools, services, createRegistry, createNative };
export type { Native, NativeOptions };
