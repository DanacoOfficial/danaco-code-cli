// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: service/runner (sektor service Danaco Code).
// Odpowiedzialność: moduł prowadzi pętlę trybu usługi nad pętlą rozmowy Code CLI. Czyta wiersze
//   wejścia, kolejkuje tury użytkownika, zapisuje wiersze wyjścia, obsługuje żądania sterujące oraz
//   aktualizacje konfiguracji zmiennych środowiskowych, a także kończy pracę po zamknięciu wejścia,
//   żądaniu końca sesji albo błędzie krytycznym.
// Zależności: moduły sektorów Code CLI, narzędzi, hooków, uprawnień, widoku, sesji i pamięci oraz
//   moduły składowe sektora service wymienione w instrukcjach importu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, ok } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { selectionOf } from "../tools/bindings/target.ts";
import type { LoopEvents, LoopResult } from "../engine/loop.ts";
import type { WakePort } from "../engine/turns.ts";
import type { InstructionsView } from "../engine/instructions.ts";
import type { Delivered } from "../tools/bridge/contract.ts";
import { sessionWorkPanel, workPanelAction } from "../tools/bridge/work-panel.ts";
import { toolDeliveryRow } from "./tool-events.ts";
import type { StreamEvent } from "../sdk/stream-events.ts";
import { contextSnapshot } from "../commands/index.ts";
import type { CommandEffect } from "../commands/index.ts";
import type { SessionContext } from "../engine/engine.ts";
import type { CompactRequest, CompactionOutcome } from "../engine/compactor.ts";
import type { Usage } from "../sdk/types.ts";
import type { PermissionDecision, PermissionRequest } from "../tools/tool.ts";
import type { ViewModel } from "../view/index.ts";
import type { HookRegistry } from "../hooks/registry.ts";
import { registerClientHooks } from "./client-hooks.ts";
import { filterApplicationRequest } from "./app-filter.ts";
import { runCommand } from "./commands.ts";
import { stopText } from "./stop-command.ts";
import { handleSideQuestion } from "./side-question.ts";
import type { ForkRunner } from "./side-question.ts";
import type { CommandRegistry } from "./commands.ts";
import { createSdkMcpClient } from "./sdk-mcp.ts";
import { registerSdkMcpTools } from "./sdk-mcp-tools.ts";
import type { ToolRegistry } from "../tools/tool.ts";
import { ACCOUNT_SUBTYPES, handleAccountRequest } from "./accounts.ts";
import { AGENT_SUBTYPES, handleAgentsRequest } from "./agents.ts";
import type { AgentsPort } from "./agents.ts";
import type { AccountsPort } from "./accounts.ts";
import { handleControlRequest } from "./control.ts";
import type { ControlContext, ControlResult } from "./control.ts";
import type { ServiceConfig } from "./keys.ts";
import { InputFatalError, createRowWriter, parseInputLine, readInputLines } from "./ndjson.ts";
import type { InputSource, RowWriter } from "./ndjson.ts";
import { createPermissionGate, sectorPort } from "./permissions.ts";
import { clientInteraction } from "./interaction.ts";
import type { AskHandler } from "../tools/interaction/index.ts";
import type { PlanController } from "../tools/plan/index.ts";
import type { RemoteUploader } from "../tools/delivery/transport.ts";
import type { LifecycleToolDeps } from "../tools/lifecycle/index.ts";
import type { TriggerDispatcher } from "../tools/trigger/index.ts";
import { clientUploader } from "./delivery.ts";
import { serviceLifecycle } from "./lifecycle.ts";
import { serviceTriggerDispatcher, triggerRow } from "./triggers.ts";
import { createPermissionRuntime, defaultGateHost } from "../permissions/context.ts";
import type { PermissionRuntime } from "../permissions/context.ts";
import { parseExternalMode } from "../permissions/modes.ts";
import type {
  ControlRequestBody,
  ControlRequestRow,
  InitPlugin,
  PermissionMode,
  RunToolResult,
  UserInputRow,
} from "./protocol.ts";
import { OPERATOR_SUBTYPES, createOperatorRequests, isOperatorRow, operatorEventRow } from "./operator.ts";
import type { OperatorHost } from "../operator/host.ts";
import type { SessionLaunch } from "../session/types.ts";
import { createControlRequests } from "./requests.ts";
import { addUsage, buildInit, buildResult, emptyUsage, startupFailureResult } from "./results.ts";
import type { ModelLimits, TurnEnd, UsageTotals } from "./results.ts";
import { createSessionState, takeDenials } from "./state.ts";
import { memoryActionOf } from "../memory/auto-memory.ts";
import type { AutoMemory } from "../memory/auto-memory.ts";
import type { SessionState } from "./state.ts";
import { cacheStatusRow } from "../view/cache-panel.ts";
import type { CacheInspection } from "../cache/inspection.ts";
import { normalizeUsage } from "../cache/usage.ts";
import type { RestoredSession, SessionRecord } from "../session/resume.ts";
import type { Rewinder } from "../session/rewind.ts";
import { branchSwitch, forkSwitch, resumeSwitch } from "../session/switch.ts";
import type { SessionSwitcher, SwitchOutcome } from "../session/switch.ts";

/**
 * Zdarzenia tury: zdarzenia pętli i surowe zdarzenia strumienia API dla wiadomości częściowych.
 */
type ServiceTurnEvents = LoopEvents & { streamEvent?(event: StreamEvent): void };

/**
 * Sesja widziana przez tryb usługi; spełnia ją typ `Engine` rozszerzony o zdarzenia.
 */
interface ServiceEngine {
  readonly model: string;
  readonly session: { id: string; dir: string };
  readonly toolNames: string[];
  send(text: string, events: ServiceTurnEvents, signal: AbortSignal, options?: { follow?: boolean; uuid?: string }): Promise<LoopResult>;
  /** Tura ze zdarzeń doręczenia narzędzi w tle; `undefined`, gdy nic nie czeka na agenta. */
  resume?(events: ServiceTurnEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  wake?: WakePort;
  onDelivery?(listener: (delivered: Delivered, inContext: boolean) => void): () => void;
  close?(reason?: string): Promise<void>;
  setModel?(model: string): void;
  accountControl?: AccountsPort;
  hooks?: { registry: HookRegistry };
  tools?: ToolRegistry;
  plugins?: InitPlugin[];
  reloadPlugins?(): string;
  reloadSkills?(): string;
  // Zmiana stylu odpowiedzi (polecenie /output-style); zwraca komunikat dla klienta.
  setOutputStyle?(style: string): string;
  cache?(): CacheInspection;
  /** Stan wznowienia: zgody do wycofania po wierszu init i tura kontynuacji przed nowym wejściem. */
  readonly restored?: RestoredSession | undefined;
  continueInterrupted?(events: ServiceTurnEvents, signal: AbortSignal): Promise<LoopResult | undefined>;
  rewind?: Rewinder;
  record?(entry: SessionRecord): void;
  /** Sposób otwarcia nowej sesji poleceniem `/clear` z tą sesją jako rodzicem. */
  clearLaunch?(): SessionLaunch;
  /** Instrukcje projektu: pliki dla `/memory` i przeładowanie po zmianie katalogu. */
  instructions?: Pick<InstructionsView, "files" | "setCwd" | "addDirectory">;
  context?(): SessionContext;
  setAutoCompact?(tokens: number): string;
  memory?: Pick<AutoMemory, "run">;
  compact?(request: CompactRequest, events: ServiceTurnEvents, signal: AbortSignal): Promise<CompactionOutcome>;
}

/** Zaczepy podawane przez tryb usługi przy tworzeniu sesji: rozstrzyganie uprawnień i kanał widoków. */
interface EngineHooks {
  permission(request: PermissionRequest): Promise<PermissionDecision>;
  emit(view: ViewModel): void;
  /** Pytania użytkownika oraz zatwierdzenie planu kierowane do klienta żądaniem `can_use_tool`. */
  ask?: AskHandler;
  plan?: PlanController;
  /** Odbiorca plików użytkownika: żądanie `user_delivery` kierowane do klienta. */
  uploader?: RemoteUploader;
  /** Odbiorcy zdarzeń cyklu życia rozmowy: propozycja celu, podsumowanie pracy i zakończenie rozmowy. */
  lifecycle?: LifecycleToolDeps;
  /** Wykonawca zgłoszeń wyzwalaczy zdalnych: zgłoszenie staje się turą sesji. */
  trigger?: TriggerDispatcher;
}

/** Wywołanie narzędzia na żądanie klienta: nazwa, wejście, sygnał, rozstrzyganie uprawnień i kanał widoków. */
interface ToolRunRequest {
  name: string;
  input: Record<string, unknown>;
  signal: AbortSignal;
  permission(request: PermissionRequest): Promise<PermissionDecision>;
  emit(view: ViewModel): void;
  session: { id: string; dir: string };
}

/** Wynik wywołania narzędzia na żądanie klienta: wynik narzędzia albo błąd rejestru. */
type ToolRunOutcome = { ok: true; result: RunToolResult } | { ok: false; error: string };

/** Źródło zmiennych środowiska dopuszczonych do aktualizacji przez klienta. */
interface ServiceEnvironment {
  accepts(name: string): boolean;
  apply(name: string, value: string): void;
}

/** Ustawienia uruchomienia pętli trybu usługi. */
interface ServiceOptions {
  input: InputSource;
  write(text: string): void;
  logError(text: string): void;
  config: ServiceConfig;
  clock: Clock;
  version: string;
  apiKeySource: string;
  cwd: string;
  permissionMode: PermissionMode;
  permissions?: PermissionRuntime;
  includePartialMessages: boolean;
  replayUserMessages: boolean;
  maxTurns: number;
  sessionId?: string;
  limits(model: string): ModelLimits;
  cost?(model: string, usage: Usage): number;
  newUuid(): string;
  /** Bez `launch` sesja otwiera się sposobem z flag wiersza poleceń. */
  createEngine(hooks: EngineHooks, launch?: SessionLaunch): Promise<ServiceEngine>;
  environment?: ServiceEnvironment;
  runTool?(request: ToolRunRequest): Promise<ToolRunOutcome>;
  announceAtStart?: boolean;
  agents?: AgentsPort;
  /** Wejście Operatora sesji; dostępne po utworzeniu sesji przez `createEngine`. */
  operator?(): OperatorHost | undefined;
  applicationServers?: readonly string[] | null;
  commands?: CommandRegistry;
  outputFilter?: (row: Record<string, unknown>) => Record<string, unknown> | undefined;
  forkArguments?: readonly string[];
  forkRunner?: ForkRunner;
  accounts?: AccountsPort;
  sessions?: SessionSwitcher;
}

/** Komunikat odmowy `run_tool` z błędną nazwą albo wejściem. */
const RUN_TOOL_INVALID = "run_tool: name must be a string and input an object";

/** Tura czekająca w kolejce: wiadomość użytkownika albo zdarzenia doręczenia narzędzi w tle (`delivery`). */
interface QueuedTurn {
  uuid: string;
  text: string;
  row: UserInputRow;
  delivery?: boolean;
  /** Kontynuacja tury przerwanej końcem poprzedniego procesu. */
  continuation?: boolean;
}

/** Tura w toku: sygnał przerwania i identyfikator wykonywanego narzędzia. */
interface CurrentTurn {
  controller: AbortController;
  toolUseId: string;
}

/** Zwraca nagłówek bloku narzędzia: nazwę z jednym polem wejścia albo skrótem JSON, obciętym do jednego wiersza. */
function toolSummary(name: string, input: Record<string, unknown>): string {
  const first = Object.values(input).find((value) => typeof value === "string");
  const detail = typeof first === "string" ? first : JSON.stringify(input);
  const line = detail.split("\n")[0] ?? "";
  const clipped = line.length > 80 ? line.slice(0, 80) + "…" : line;
  return clipped ? `${name}(${clipped})` : name;
}

/** Wyciąga tekst wiadomości użytkownika: napis albo sklejone bloki tekstowe. */
function userText(row: UserInputRow): string {
  const content = row.message.content;
  if (typeof content === "string") return content;
  return content
    .map((block) => (block.type === "text" ? block.text : ""))
    .filter((text) => text !== "")
    .join("\n");
}

const NOTHING_RAN: LoopResult = { end: "completed", turns: 0, last: undefined };

/** Wiersz wejścia bez treści dla tur bez wiadomości klienta: wybudzenie i kontynuacja. */
function syntheticRow(): UserInputRow {
  return { type: "user", message: { role: "user", content: "" }, parent_tool_use_id: null, isSynthetic: true };
}

/** Wiersz `compact_boundary` protokołu usługi z metadanych granicy kompakcji. */
function boundaryRow(outcome: CompactionOutcome, uuid: string, sessionId: string): Record<string, unknown> {
  const metadata = outcome.boundary.compactMetadata;
  return {
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: {
      trigger: metadata.trigger === "manual" ? "manual" : "auto",
      pre_tokens: metadata.preTokens,
      ...(metadata.postTokens !== undefined && { post_tokens: metadata.postTokens }),
      ...(metadata.durationMs !== undefined && { duration_ms: metadata.durationMs }),
    },
    uuid,
    session_id: sessionId,
  };
}

/**
 * Buduje odpowiedź `get_context_usage` na podstawie raportu kontekstu sesji.
 *
 * Brak raportu skutkuje zwróceniem wartości zastępczej opisującej zużycie ostatniej odpowiedzi.
 *
 * @param report Raport kontekstu sesji albo wartość niezdefiniowana.
 * @param fallback Wartość zastępcza stosowana przy braku raportu.
 * @returns Odpowiedź opisująca zużycie kontekstu sesji.
 */
function contextUsageRow(report: SessionContext | undefined, fallback: { totalTokens: number; maxTokens: number; model: string }): Record<string, unknown> {
  if (report === undefined) return fallback;
  const enabled = report.thresholds.enabled;
  return {
    totalTokens: report.usedTokens,
    maxTokens: report.contextWindow,
    rawMaxTokens: report.autoCompactWindow,
    percentage: report.contextWindow > 0 ? Math.round((report.usedTokens / report.contextWindow) * 100) : 0,
    model: report.model,
    ...(enabled && { autoCompactThreshold: report.thresholds.compactAt }),
    isAutoCompactEnabled: enabled,
    autocompactSource: report.source,
    level: report.level.level,
    ...(report.indicator !== undefined && { indicator: report.indicator }),
  };
}

/** Przekłada wynik pętli na sposób zakończenia tury z limitem tur z ustawień. */
function endOf(result: LoopResult, maxTurns: number): TurnEnd {
  if (result.end === "max_turns") return { kind: "max_turns", maxTurns };
  if (result.notice !== undefined) return { kind: "failed", message: result.notice };
  return result.end === "aborted" ? { kind: "aborted" } : { kind: "completed" };
}

/**
 * Prowadzi sesję trybu usługi do zamknięcia wejścia, żądania końca sesji albo błędu krytycznego.
 *
 * Błąd uruchomienia sesji skutkuje zapisem zerowego wyniku błędu i kodem wyjścia jeden; błąd
 * krytyczny wejścia skutkuje zapisem komunikatu przez funkcję dziennika błędów oraz kodem wyjścia
 * jeden. Zakończenie bez błędu skutkuje kodem wyjścia zero.
 *
 * @param options Ustawienia uruchomienia pętli trybu usługi.
 * @returns Obietnica kodu wyjścia procesu: zero przy powodzeniu, jeden przy błędzie.
 */
async function runService(options: ServiceOptions): Promise<number> {
  const rows: RowWriter = createRowWriter(options.write);
  const filter = options.outputFilter;
  const writer: RowWriter = filter
    ? {
        write: (row) => {
          const kept = filter(row as Record<string, unknown>);
          if (kept) rows.write(kept);
        },
      }
    : rows;
  const permissions =
    options.permissions ?? createPermissionRuntime({}, { ...defaultGateHost({}, options.cwd), cli: { mode: options.permissionMode } });
  const sessionMode = (): PermissionMode => parseExternalMode(permissions.mode()) ?? "default";
  const state: SessionState = createSessionState("", sessionMode());
  const sector = sectorPort(permissions);
  let current: CurrentTurn | undefined;
  const requests = createControlRequests({
    write: (row) => writer.write(row),
    nextId: () => options.newUuid(),
  });
  const sessionUsage: UsageTotals = emptyUsage();
  let lastContextTokens = 0;
  const gate = createPermissionGate({
    state,
    requests,
    currentToolUseId: () => current?.toolUseId ?? "",
    signal: () => current?.controller.signal,
    sector,
    logError: options.logError,
    record: (entry) => engine.record?.(entry),
    nextId: options.newUuid,
  });
  let sessionId = options.sessionId ?? options.newUuid();
  let engine: ServiceEngine;
  const emitView = (view: ViewModel): void => {
    if (!current) return;
    const uuid = options.newUuid();
    writer.write({
      type: "system",
      subtype: "tool_view",
      tool_use_id: current.toolUseId,
      view,
      uuid,
      session_id: sessionId,
    });
  };
  const interaction = clientInteraction(requests, permissions, () => current?.toolUseId ?? "", (mode) => {
    engine.record?.({ type: "permission-mode", permissionMode: mode });
    state.permissionMode = sessionMode();
  });
  // Zakończenie rozmowy przez narzędzie EndConversation zamyka sesję po bieżącej turze, aby wynik narzędzia dotarł do klienta.
  let endAfterTurn = false;
  const lifecycle = serviceLifecycle({
    emit: (event, payload) =>
      writer.write({
        type: "system",
        subtype: "conversation_lifecycle",
        event,
        tool_use_id: current?.toolUseId ?? "",
        payload,
        uuid: options.newUuid(),
        session_id: sessionId,
      }),
    endAfterTurn: () => {
      endAfterTurn = true;
    },
  });
  // Zgłoszenie wyzwalacza zdalnego jest ogłaszane klientowi i ustawiane w kolejce jako tura sesji.
  const trigger = serviceTriggerDispatcher({
    announce: (event) => writer.write(triggerRow(event, options.newUuid(), sessionId)),
    enqueue: (text) =>
      schedule({
        uuid: options.newUuid(),
        text,
        row: { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, origin: { kind: "remote_trigger" } },
      }),
  });
  try {
    engine = await options.createEngine({
      permission: gate,
      emit: emitView,
      ...interaction,
      uploader: clientUploader(requests, () => current?.toolUseId ?? ""),
      lifecycle,
      trigger,
    });
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : `${failure}`;
    writer.write(startupFailureResult(message, sessionId, options.newUuid()));
    return 1;
  }
  sessionId = engine.session.id;
  state.model = engine.model;
  let operator: OperatorHost | undefined;
  let operatorRequests = createOperatorRequests(undefined);
  let stopOperatorEvents: (() => void) | undefined;
  const queue: QueuedTurn[] = [];
  const pendingTools = new Set<Promise<void>>();
  let drain: Promise<void> = Promise.resolve();
  /** Pytania o zgodę zakończonego procesu, wycofywane wierszem `control_cancel_request` po wierszu init. */
  let withdrawn: string[] = [];

  const writeInit = (): void => {
    writer.write(
      buildInit({
        protocolVersion: options.config.PROTOCOL_VERSION,
        version: options.version,
        apiKeySource: options.apiKeySource,
        cwd: options.cwd,
        tools: engine.toolNames,
        model: state.model,
        permissionMode: state.permissionMode,
        mcpServers: state.sdkMcpServers.map((name) => ({ name, status: "connected" })),
        skills: state.skills,
        plugins: engine.plugins ?? [],
        slashCommands: options.commands?.list().map((command) => command.name) ?? [],
        uuid: options.newUuid(),
        sessionId,
      }),
    );
    for (const requestId of withdrawn.splice(0)) writer.write({ type: "control_cancel_request", request_id: requestId });
  };

  const commandContext = () => ({
    ...sessionContextFields(),
    model: state.model,
    permissionMode: state.permissionMode,
    cwd: options.cwd,
    sessionId,
    danacoVersion: options.version,
    protocolVersion: options.config.PROTOCOL_VERSION,
    tools: engine.toolNames,
    skills: state.skills,
    slashCommands: options.commands?.list().map((command) => command.name) ?? [],
    mcpServers: state.sdkMcpServers.map((name) => ({ name, status: "connected" })),
    memoryFiles: engine.instructions?.files().map((file) => file.path) ?? [],
    hooks: Object.keys(state.hooks),
    // Serwery MCP skonfigurowane: liczba narzędzi wyliczona z prefiksu mcp__<serwer>__.
    mcpServersConfigured: state.sdkMcpServers.map((name) => {
      const toolCount = engine.toolNames.filter((tool) => tool.startsWith("mcp__" + name + "__")).length;
      return { name, status: "connected", ...(toolCount > 0 ? { toolCount } : {}) };
    }),
    skillsManaged: state.skills.map((name) => ({ name })),
    models: [{ code: state.model, label: state.model }],
    costUsd: sessionUsage.costUsd,
    turns: 0,
    cache: engine.cache?.(),
  });

  /** Zajętość kontekstu z raportu sesji; sesja bez raportu podaje zużycie ostatniej odpowiedzi. */
  const sessionContextFields = () => {
    const report = engine.context?.();
    if (report === undefined) return { contextTokens: lastContextTokens, contextLimit: options.limits(state.model).contextWindow };
    return { contextTokens: report.usedTokens, contextLimit: report.contextWindow, context: contextSnapshot(report) };
  };

  /** Efekty katalogów: katalog dodany do uprawnień i przeładowanie instrukcji projektu. */
  const applyDirectoryEffect = (effect: CommandEffect): boolean => {
    if (effect.kind === "addDir") {
      const added = permissions.addDirectory(effect.path);
      if (added.ok) void engine.instructions?.addDirectory(added.value.path);
      else options.logError(`[service] ${added.error.message}\n`);
      return true;
    }
    if (effect.kind !== "setCwd") return false;
    void engine.instructions?.setCwd(effect.path);
    return true;
  };

  // Efekty nieobsługiwane przez usługę są pomijane; tekst polecenia i tak trafia do klienta.
  const applyEffect = (effect: CommandEffect | undefined): QueuedTurn | undefined => {
    if (!effect || applyDirectoryEffect(effect)) return undefined;
    if (effect.kind === "setModel") {
      engine.setModel?.(effect.model);
      state.model = effect.model;
    } else if (effect.kind === "setPermissionMode") {
      const result = handleControlRequest(
        { subtype: "set_permission_mode", mode: effect.mode as PermissionMode },
        context,
      ) as ControlResult;
      if (!result.ok) options.logError(`[service] ${result.error}\n`);
    } else if (effect.kind === "toggle" && effect.feature === "plan") {
      const left = permissions.leavePlan();
      engine.record?.({ type: "permission-mode", permissionMode: left });
      state.permissionMode = sessionMode();
    } else if (effect.kind === "quit") {
      context.endSession();
    } else if (effect.kind === "sendPrompt") {
      const row: UserInputRow = {
        type: "user",
        message: { role: "user", content: effect.prompt },
        parent_tool_use_id: null,
      };
      return { uuid: options.newUuid(), text: effect.prompt, row };
    } else if (effect.kind === "reload") {
      if (effect.target === "plugins") engine.reloadPlugins?.();
      else if (effect.target === "skills") engine.reloadSkills?.();
    } else if (effect.kind === "setOutputStyle") {
      // Styl odpowiedzi: zapis wyboru i przebudowa aktywnego stylu; wynik trafia do klienta jako wiersz systemowy.
      const message = engine.setOutputStyle?.(effect.style);
      if (message !== undefined) {
        writer.write({ type: "system", subtype: "session_control", content: message, uuid: options.newUuid(), session_id: sessionId });
      }
    }
    return undefined;
  };

  /** Polecenie Operatora wykonuje się wyłącznie dla wiersza wejścia klienta; wynik narzędzia nadchodzi zdarzeniem. */
  const runOperatorEffect = (effect: CommandEffect | undefined, row: UserInputRow): string | undefined => {
    if (effect?.kind !== "operatorTool") return undefined;
    if (operator === undefined || !isOperatorRow(row)) return "Operator command rejected: the input does not come from the Operator channel.";
    return operator.command(effect).text;
  };

  /** Kompakcja na żądanie w kolejce usługi: wiersz granicy przed wynikiem polecenia, błąd jako tekst wyniku. */
  const runCompaction = async (instructions: string): Promise<string> => {
    if (engine.compact === undefined) return "Compaction is not available in this session.";
    const controller = new AbortController();
    current = { controller, toolUseId: "" };
    try {
      const events: ServiceTurnEvents = { compacted: (outcome) => writer.write(boundaryRow(outcome, options.newUuid(), sessionId)) };
      const outcome = await engine.compact(instructions === "" ? {} : { instructions }, events, controller.signal);
      return `Conversation compacted: ${outcome.preTokens} → ${outcome.postTokens} tokens.`;
    } catch (failure) {
      return failure instanceof Error ? failure.message : String(failure);
    } finally {
      current = undefined;
    }
  };

  /** Efekty kontekstu: okno autokompakcji sesji i kompakcja; komunikat sesji zastępuje tekst polecenia. */
  const runContextEffect = async (effect: CommandEffect | undefined): Promise<string | undefined> => {
    if (effect?.kind === "compact") return runCompaction(effect.instructions);
    if (effect?.kind !== "setAutoCompact") return undefined;
    return engine.setAutoCompact?.(effect.tokens) ?? "The auto-compact window cannot be set in this session.";
  };

  /** Panel zadań w tle; akcję sterującą wykonuje wyłącznie wiersz wejścia Operatora. */
  const runPanelEffect = (effect: CommandEffect | undefined, row: UserInputRow): { text: string; view?: ViewModel } | undefined => {
    const action = workPanelAction(effect);
    if (action === undefined) return undefined;
    if (action.kind !== "show" && !isOperatorRow(row)) return { text: "Operator command rejected: the input does not come from the Operator channel." };
    return sessionWorkPanel(engine.session.dir, action, options.clock.now());
  };

  /** Przewinięcie poleceniem `/rewind` w usłudze wykonuje się bez pytania; bez tury wypisuje wykaz tur. */
  const runRewind = async (effect: Extract<CommandEffect, { kind: "rewind" }>): Promise<SwitchOutcome> => {
    if (engine.rewind === undefined) return { text: "Rewind is not available in this session.", error: true };
    if (effect.turn === undefined) return { text: await engine.rewind.list(), error: false };
    const outcome = await engine.rewind.turn(effect.turn, effect.mode ?? "both");
    return { text: outcome.text, error: !outcome.ok };
  };

  /** Polecenia sesji: wznowienie, rozwidlenie, gałąź, przewinięcie i tytuł; inne efekty dają `undefined`. */
  const runSessionEffect = async (effect: CommandEffect | undefined): Promise<SwitchOutcome | undefined> => {
    if (effect?.kind === "rewind") return runRewind(effect);
    if (effect?.kind === "rename") {
      engine.record?.({ type: "custom-title", customTitle: effect.title, source: "user" });
      return undefined;
    }
    if (effect?.kind !== "resume" && effect?.kind !== "fork" && effect?.kind !== "branch") return undefined;
    const sessions = options.sessions;
    if (sessions === undefined) return { text: "Session commands are not available in this session.", error: true };
    if (effect.kind === "resume") return resumeSwitch(sessions, sessionId, effect.sessionId);
    return effect.kind === "fork" ? forkSwitch(sessions, sessionId, effect.prompt) : branchSwitch(sessions, sessionId, effect.title);
  };

  /** Przejście do innej sesji: nowy obiekt sesji, zamknięcie poprzedniego i wiersz init z nowym identyfikatorem. */
  const openSession = async (target: { launch: SessionLaunch; title?: string }): Promise<string | undefined> => {
    let next: ServiceEngine;
    try {
      next = await options.createEngine({ permission: gate, emit: emitView, ...interaction }, target.launch);
    } catch (failure) {
      return failure instanceof Error ? failure.message : `${failure}`;
    }
    unsubscribeEngine();
    await engine.close?.("session switched");
    engine = next;
    sessionId = engine.session.id;
    state.model = engine.model;
    if (target.title !== undefined) engine.record?.({ type: "custom-title", customTitle: target.title, source: "branch" });
    subscribeEngine();
    writeInit();
    restoreSession();
    return undefined;
  };

  /** `/clear` otwiera nową sesję z bieżącą jako rodzicem, polecenia sesji wznowienie wskazanej sesji. */
  const openTarget = (effect: CommandEffect | undefined, session: SwitchOutcome | undefined): Promise<string | undefined> => {
    if (effect?.kind === "clear" && engine.clearLaunch !== undefined) return openSession({ launch: engine.clearLaunch() });
    if (session?.open === undefined) return Promise.resolve(undefined);
    const title = session.open.title === undefined ? {} : { title: session.open.title };
    return openSession({ launch: { kind: "resume", target: { sessionId: session.open.sessionId }, fork: false, persist: true }, ...title });
  };

  const sessionResult = (failed: string | undefined): void => {
    writer.write(
      buildResult({
        end: failed === undefined ? { kind: "completed" } : { kind: "failed", message: failed },
        last: undefined,
        turns: 0,
        durationMs: 0,
        apiMs: 0,
        usage: emptyUsage(),
        denials: [],
        uuid: options.newUuid(),
        sessionId,
      }),
    );
  };

  /** Działania `/memory` i `/pause-memory` wykonuje magazyn pamięci sesji; wynik dołącza do tekstu polecenia. */
  const runMemoryEffect = async (effect: CommandEffect | undefined, text: string): Promise<string | undefined> => {
    const action = memoryActionOf(effect);
    if (action === undefined || engine.memory === undefined) return undefined;
    return [text, await engine.memory.run(action)].filter((part) => part !== "").join("\n");
  };

  /**
   * Polecenie lokalne kończy się wierszem wyniku jak tura, aby klient mógł rozpoznać jego zakończenie.
   */
  const runLocalCommand = async (turn: QueuedTurn): Promise<boolean> => {
    if (!options.commands) return false;
    const outcome = await runCommand(options.commands, turn.text, commandContext());
    if (!outcome) return false;
    if (outcome.kind === "prompt") {
      turn.text = outcome.text;
      return false;
    }
    const session = await runSessionEffect(outcome.effect);
    const opened = await openTarget(outcome.effect, session);
    const panel = runPanelEffect(outcome.effect, turn.row);
    const view = panel?.view ?? outcome.view;
    writer.write({
      type: "system",
      subtype: "local_command_output",
      content: opened ?? session?.text ?? runOperatorEffect(outcome.effect, turn.row) ?? panel?.text ?? (await runContextEffect(outcome.effect)) ?? (await runMemoryEffect(outcome.effect, outcome.text)) ?? outcome.text,
      ...(view === undefined ? {} : { view }),
      uuid: options.newUuid(),
      session_id: sessionId,
    });
    sessionResult(opened ?? (session?.error === true ? session.text : undefined));
    const follow = applyEffect(outcome.effect);
    if (follow) await runTurn(follow);
    return true;
  };

  /** Tura z wiadomości klienta, ze zdarzeń doręczenia albo kontynuacja tury przerwanej. */
  const engineTurn = async (turn: QueuedTurn, events: ServiceTurnEvents, signal: AbortSignal): Promise<LoopResult> => {
    if (turn.continuation === true) return (await engine.continueInterrupted?.(events, signal)) ?? NOTHING_RAN;
    if (turn.delivery === true) return (await engine.resume?.(events, signal)) ?? NOTHING_RAN;
    return engine.send(turn.text, events, signal, { follow: false, uuid: turn.uuid });
  };

  /** Tura czeka na swoją kolej; wybudzenie bez zdarzeń i polecenie lokalne nie zaczynają tury modelu. */
  const skipped = async (turn: QueuedTurn): Promise<boolean> => {
    if (turn.continuation === true) return false;
    return turn.delivery === true ? engine.wake?.pending() !== true : runLocalCommand(turn);
  };

  /** Wykonuje jedną turę użytkownika i zapisuje jej wiersze, a na końcu wynik tury. */
  const runTurn = async (turn: QueuedTurn): Promise<void> => {
    if (await skipped(turn)) return;
    const limits = options.limits(state.model);
    writeInit();
    if (options.replayUserMessages && turn.delivery !== true && turn.continuation !== true) writer.write({ ...turn.row, isReplay: true });
    const controller = new AbortController();
    current = { controller, toolUseId: "" };
    const started = options.clock.monotonicNow();
    const usage = emptyUsage();
    let toolMs = 0;
    let toolStarted = started;
    const events: ServiceTurnEvents = {
      toolStart(call) {
        if (current) current.toolUseId = call.id;
        toolStarted = options.clock.monotonicNow();
        writer.write({
          type: "tool_use_summary",
          summary: toolSummary(call.name, call.input),
          preceding_tool_use_ids: [call.id],
          uuid: options.newUuid(),
          session_id: sessionId,
        });
      },
      toolEnd(call, outcome) {
        toolMs += options.clock.monotonicNow() - toolStarted;
        writer.write({
          type: "user",
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: call.id,
                content: outcome.content,
                is_error: outcome.isError,
              },
            ],
          },
          parent_tool_use_id: null,
          uuid: options.newUuid(),
          session_id: sessionId,
        });
      },
      compacted(outcome) {
        writer.write(boundaryRow(outcome, options.newUuid(), sessionId));
      },
      message(message) {
        const spent = options.cost?.(message.model, message.usage) ?? 0;
        addUsage(usage, message.model, message.usage, limits, spent);
        addUsage(sessionUsage, message.model, message.usage, limits, spent);
        const normalized = normalizeUsage(message.usage);
        lastContextTokens = normalized.inputTokens + normalized.cacheReadTokens + normalized.cacheCreationTokens;
        writer.write({
          type: "assistant",
          message,
          parent_tool_use_id: null,
          uuid: options.newUuid(),
          session_id: sessionId,
        });
      },
    };
    if (options.includePartialMessages) {
      events.streamEvent = (event) =>
        writer.write({
          type: "stream_event",
          event,
          parent_tool_use_id: null,
          uuid: options.newUuid(),
          session_id: sessionId,
        });
    }
    let end: TurnEnd;
    let turns = 0;
    let last: LoopResult["last"];
    try {
      const result = await engineTurn(turn, events, controller.signal);
      end = endOf(result, options.maxTurns);
      turns = result.turns;
      last = result.last;
    } catch (failure) {
      end = { kind: "failed", message: failure instanceof Error ? failure.message : `${failure}` };
    }
    const durationMs = Math.round(options.clock.monotonicNow() - started);
    current = undefined;
    if (engine.cache) writer.write(cacheStatusRow(engine.cache(), options.newUuid(), sessionId, options.clock.now()));
    writer.write(
      buildResult({
        end,
        last,
        turns,
        durationMs,
        apiMs: Math.max(0, durationMs - Math.round(toolMs)),
        usage,
        denials: takeDenials(state),
        uuid: options.newUuid(),
        sessionId,
      }),
    );
  };

  /**
   * Ustawia turę w kolejce; kolejne tury biegną jedna po drugiej. Priorytet `now` przerywa trwającą turę
   * i staje na czele kolejki, `next` staje przed pierwszą wiadomością `later`, a `later` i brak
   * priorytetu na końcu kolejki wiadomości.
   */
  const schedule = (turn: QueuedTurn): void => {
    const priority = turn.row.priority;
    if (priority === "now") {
      current?.controller.abort(new DOMException("interrupted by a new message", "AbortError"));
      queue.unshift(turn);
    } else if (priority === "next") {
      const firstLater = queue.findIndex((queued) => queued.row.priority === "later");
      queue.splice(firstLater === -1 ? queue.length : firstLater, 0, turn);
    } else {
      queue.push(turn);
    }
    drain = drain.then(async () => {
      const next = queue.shift();
      if (next && !state.endRequested) await runTurn(next);
      if (endAfterTurn && !state.endRequested) context.endSession();
      wakeAgent();
    });
  };

  /** Zdarzenia doręczenia zaczynają turę, gdy żadna tura nie biegnie i żadna nie czeka. */
  const wakeAgent = (): void => {
    if (current || queue.length > 0 || state.endRequested || engine.wake?.pending() !== true) return;
    schedule({ uuid: options.newUuid(), text: "", row: syntheticRow(), delivery: true });
  };
  let stopWake: (() => void) | undefined;
  let stopDeliveries: (() => void) | undefined;
  // Wiersz `tool_delivery` trafia do klienta także między turami, gdy widok narzędzia nie ma tury, do której należy.
  function subscribeEngine(): void {
    stopWake = engine.wake?.subscribe(wakeAgent);
    stopDeliveries = engine.onDelivery?.((delivered, inContext) => writer.write(toolDeliveryRow(delivered, { uuid: options.newUuid(), sessionId, inContext })));
    operator = options.operator?.();
    operatorRequests = createOperatorRequests(operator);
    stopOperatorEvents = operator?.session.subscribe((event) => writer.write(operatorEventRow(event, options.newUuid(), sessionId)));
  }
  function unsubscribeEngine(): void {
    stopWake?.();
    stopDeliveries?.();
    stopOperatorEvents?.();
  }
  /** Wznowiona sesja: pytania o zgodę do wycofania po najbliższym wierszu init; tura kontynuacji przed nowym wejściem tylko na żądanie. */
  function restoreSession(): void {
    const restored = engine.restored;
    if (restored?.planMode === true && options.permissionMode === "default") permissions.setMode("plan");
    state.permissionMode = sessionMode();
    engine.record?.({ type: "permission-mode", permissionMode: permissions.mode() });
    if (restored === undefined) return;
    withdrawn = restored.withdrawn.map((item) => item.requestId);
    if (restored.autoResume) schedule({ uuid: options.newUuid(), text: "", row: syntheticRow(), continuation: true });
  }
  subscribeEngine();
  restoreSession();
  const closing = new AbortController();

  /**
   * Po końcu wejścia prowadzi tury wybudzeń do rozliczenia zadań w tle, odłącza subskrypcje doręczeń
   * i dopisuje zamknięcie sesji do prac oczekujących: wykona się po turach i po narzędziach w toku.
   */
  const settleBackground = async (clean: boolean): Promise<void> => {
    if (clean) {
      await drain;
      while (!state.endRequested && (await engine.wake?.next(closing.signal)) === true) {
        wakeAgent();
        await drain;
      }
    }
    stopWake?.();
    stopDeliveries?.();
    const tools = [...pendingTools];
    const closed = drain
      .then(() => Promise.all(tools))
      .catch(() => undefined)
      .then(async () => {
        stopOperatorEvents?.();
        await engine.close?.(clean ? "service ended" : "service input failed");
      });
    pendingTools.add(closed);
  };

  const context: ControlContext = {
    state,
    version: options.version,
    protocolVersion: options.config.PROTOCOL_VERSION,
    isTurnRunning: () => current !== undefined,
    abortTurn: (reason) => current?.controller.abort(new DOMException(reason ?? "", "AbortError")),
    dropQueued: () => queue.splice(0).map((turn) => turn.uuid),
    endSession() {
      state.endRequested = true;
      closing.abort();
      current?.controller.abort(new DOMException("shutdown", "AbortError"));
      queue.length = 0;
    },
    setModel: (model) => engine.setModel?.(model),
    setTarget: (name) => {
      const selection = selectionOf(engine.session.dir);
      if (selection === undefined) return err("session has no execution target selection");
      try {
        return ok({ target: selection.select(name) });
      } catch (failure) {
        return err(failure instanceof Error ? failure.message : String(failure));
      }
    },
    targets: () => {
      const selection = selectionOf(engine.session.dir);
      return { targets: selection?.list() ?? [], current: selection?.info() ?? null };
    },
    rewind: rewindConversation,
    rewindFiles: rewindFiles,
    setPermissionMode: (mode) => {
      const changed = permissions.setMode(mode);
      if (changed.ok) engine.record?.({ type: "permission-mode", permissionMode: changed.value });
      return changed;
    },
    setMcpOverride: (server, mode) => permissions.setMcpOverride(server, mode),
    contextUsage: () => contextUsageRow(engine.context?.(), { totalTokens: lastContextTokens, maxTokens: options.limits(state.model).contextWindow, model: state.model }),
    sessionCost: () => ({
      total_cost_usd: sessionUsage.costUsd,
      input_tokens: sessionUsage.input,
      output_tokens: sessionUsage.output,
      modelUsage: sessionUsage.byModel,
    }),
    settings: () => ({ permissionMode: state.permissionMode, model: state.model }),
    mcpStatus: () => state.sdkMcpServers.map((name) => ({ name, status: "connected" })),
    mcpReadResource: (server, uri) =>
      sdkMcp.request(server, "resources/read", { uri }) as Promise<Record<string, unknown>>,
    mcpCall: (tool, args, callOptions) => {
      const match = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(tool);
      const server = match?.[1] ?? "";
      const name = match?.[2] ?? tool;
      const params: Record<string, unknown> = { name, arguments: args };
      if (callOptions.timeoutMs !== undefined) params.timeout_ms = callOptions.timeoutMs;
      return sdkMcp.request(server, "tools/call", params) as Promise<Record<string, unknown>>;
    },
  };

  /** Żądanie sterujące w kolejce tur: wykona się po turach przyjętych wcześniej i przed późniejszymi. */
  function queued<T>(run: () => Promise<T>): Promise<T> {
    const result = drain.then(run);
    drain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Wiek żądania przewinięcia liczy się od odczytu wiersza, więc żądanie czekające za turami dłużej niż limit wygasa. */
  function rewindConversation(request: { target: string; expiresAt?: unknown }): Promise<Record<string, unknown>> {
    const receivedAt = options.clock.now();
    return queued(async () => {
      if (engine.rewind === undefined) return { rewound: false, prefillText: null, precedingAssistantUuid: null, error: "target not found", reason: "target_not_found" };
      return { ...(await engine.rewind.conversation({ ...request, receivedAt })) };
    });
  }

  function rewindFiles(request: { messageId: string; dryRun: boolean }): Promise<{ canRewind: boolean; filesChanged: string[]; error?: string }> {
    return queued(async () => (engine.rewind === undefined ? { canRewind: false, filesChanged: [], error: "The selected snapshot was not found" } : engine.rewind.files(request.messageId, request.dryRun)));
  }

  const respond = (requestId: string, result: ControlResult): void => {
    if (result.ok) {
      const response = result.response === undefined ? {} : { response: result.response };
      writer.write({
        type: "control_response",
        response: { subtype: "success", request_id: requestId, ...response },
      });
      return;
    }
    const code = result.code === undefined ? {} : { error_code: result.code };
    writer.write({
      type: "control_response",
      response: { subtype: "error", request_id: requestId, error: result.error, ...code },
    });
  };

  /** Odpowiada błędem na żądanie, którego obsługa zakończyła się odrzuceniem obietnicy. */
  const respondFailure = (requestId: string, failure: unknown): void => {
    respond(requestId, { ok: false, error: failure instanceof Error ? failure.message : `${failure}` });
  };

  /**
   * Wykonuje narzędzie na żądanie klienta, nie wstrzymując czytania wejścia. Kontrola uprawnień
   * pyta klienta z identyfikatorem żądania w miejscu identyfikatora wywołania narzędzia.
   */
  const onRunTool = async (requestId: string, body: Record<string, unknown>): Promise<void> => {
    if (!options.runTool) {
      respond(requestId, { ok: false, error: "Unsupported control request subtype: run_tool" });
      return;
    }
    const input = body.input ?? {};
    if (typeof body.name !== "string" || typeof input !== "object" || Array.isArray(input)) {
      respond(requestId, { ok: false, error: RUN_TOOL_INVALID });
      return;
    }
    const controller = new AbortController();
    const toolGate = createPermissionGate({
      state,
      requests,
      currentToolUseId: () => requestId,
      signal: () => controller.signal,
      sector,
      logError: options.logError,
    });
    const outcome = await options.runTool({
      name: body.name,
      input: input as Record<string, unknown>,
      signal: controller.signal,
      permission: toolGate,
      emit: () => {},
      session: engine.session,
    });
    if (outcome.ok) respond(requestId, { ok: true, response: { result: outcome.result } });
    else respond(requestId, { ok: false, error: outcome.error });
  };

  const allowedServers = options.applicationServers ? new Set(options.applicationServers) : null;
  /** Obsługuje żądanie sterujące klienta. */
  const onControlRequest = (row: ControlRequestRow<Record<string, unknown>>): void => {
    if (allowedServers) filterApplicationRequest(row.request, allowedServers);
    const subtype = String(row.request.subtype);
    if (AGENT_SUBTYPES.includes(subtype)) {
      respond(row.request_id, handleAgentsRequest(row.request, options.agents));
      return;
    }
    if (OPERATOR_SUBTYPES.includes(subtype)) {
      respond(row.request_id, operatorRequests(row.request));
      return;
    }
    if (subtype === "side_question") {
      const forkArgs = options.forkArguments ?? [];
      const running = handleSideQuestion(row.request, sessionId, forkArgs, options.forkRunner)
        .then((result) => respond(row.request_id, result))
        .catch((failure) => respondFailure(row.request_id, failure))
        .finally(() => pendingTools.delete(running));
      pendingTools.add(running);
      return;
    }
    if (ACCOUNT_SUBTYPES.includes(subtype)) {
      const request = row.request;
      const running = handleAccountRequest(request, options.accounts ?? engine.accountControl)
        .then((result) => respond(row.request_id, result))
        .catch((failure) => respondFailure(row.request_id, failure))
        .finally(() => pendingTools.delete(running));
      pendingTools.add(running);
      return;
    }
    if (subtype === "run_tool") {
      const running = onRunTool(row.request_id, row.request)
        .catch((failure) => respondFailure(row.request_id, failure))
        .finally(() => {
          pendingTools.delete(running);
        });
      pendingTools.add(running);
      return;
    }
    const body = row.request as unknown as ControlRequestBody;
    const outcome = handleControlRequest(body, context);
    const settle = (result: ControlResult): void => {
      if (result.ok && body.subtype === "initialize") attachClientHooks();
      respond(row.request_id, result);
      if (result.ok && (body.subtype === "initialize" || body.subtype === "mcp_set_servers")) {
        const loading = loadSdkTools().finally(() => pendingTools.delete(loading));
        pendingTools.add(loading);
      }
    };
    if (outcome instanceof Promise) {
      const running = outcome.then(settle).finally(() => pendingTools.delete(running));
      pendingTools.add(running);
    } else {
      settle(outcome);
    }
  };

  const sdkMcp = createSdkMcpClient(requests);
  const sdkLoaded = new Set<string>();
  // Narzędzia serwera trafiają do rejestru raz; serwer zgłoszony ponownie po usunięciu korzysta z
  // już zarejestrowanych narzędzi, bo rejestr nie pozwala ich wyrejestrować.
  const loadSdkTools = async (): Promise<void> => {
    const registry = engine.tools;
    if (!registry) return;
    const connected = (server: string): boolean => state.sdkMcpServers.includes(server);
    for (const server of state.sdkMcpServers) {
      if (sdkLoaded.has(server)) continue;
      sdkLoaded.add(server);
      try {
        await registerSdkMcpTools(registry, sdkMcp, server, connected);
      } catch (failure) {
        const message = failure instanceof Error ? failure.message : `${failure}`;
        options.logError(`[service] MCP server ${server}: tools/list failed: ${message}\n`);
      }
    }
  };

  let detachClientHooks: (() => void) | undefined;
  // Ponowne `initialize` zastępuje hooki klienta, więc poprzedni zestaw jest najpierw zdejmowany.
  const attachClientHooks = (): void => {
    detachClientHooks?.();
    const registry = engine.hooks?.registry;
    if (!registry) return;
    const timeout = options.config.HOOK_CALLBACK_TIMEOUT_MS;
    detachClientHooks = registerClientHooks(registry, state.hooks, requests, timeout);
  };

  /**
   * Obsługuje aktualizację środowiska: stosuje dopuszczone zmienne i odpowiada, gdy podano id.
   */
  const onEnvironment = (
    variables: Record<string, string>,
    requestId: string | undefined,
  ): void => {
    const applied: string[] = [];
    const refused: string[] = [];
    for (const [name, value] of Object.entries(variables)) {
      if (options.environment?.accepts(name)) {
        options.environment.apply(name, value);
        applied.push(name);
      } else {
        refused.push(name);
      }
    }
    if (refused.length > 0) {
      const keys = refused.join(", ");
      options.logError(`[service] refused update_environment_variables keys: ${keys}\n`);
    }
    if (requestId) respond(requestId, { ok: true, response: { applied } });
  };

  // Klient okienkowy rozpoznaje gotowość usługi po wierszu inicjalizacji, zanim użytkownik wyśle
  // pierwszą wiadomość.
  if (options.announceAtStart) writeInit();

  let keepAlive: (() => void) | undefined;
  const pulse = options.config.KEEP_ALIVE_MS;
  if (pulse > 0) {
    const arm = (): void => {
      keepAlive = options.clock.setTimeout(
        () => {
          writer.write({ type: "keep_alive" });
          arm();
        },
        pulse,
        { unref: true },
      );
    };
    arm();
  }

  let fatal: string | undefined;
  // Żądania trwające przy końcu wejścia: ich błąd kończy usługę, choć same znikają z wykazu po rozstrzygnięciu.
  let inFlight: Promise<unknown[]> | undefined;
  const closeInput = (): Promise<unknown[]> => {
    if (inFlight === undefined) {
      requests.closeInput();
      inFlight = Promise.all([...pendingTools]);
      inFlight.catch(() => undefined);
    }
    return inFlight;
  };
  const consumeInput = async (): Promise<void> => {
    try {
      for await (const line of readInputLines(options.input, options.config)) {
        const parsed = parseInputLine(line, options.config);
        if (parsed.kind === "fatal") {
          fatal = parsed.message;
          break;
        }
        if (parsed.kind === "unknown-type") {
          options.logError(`Ignoring unknown message type: ${parsed.description}\n`);
        } else if (parsed.kind === "dropped") {
          options.logError(`[service] ${parsed.reason}\n`);
        } else if (parsed.kind === "environment") {
          onEnvironment(parsed.variables, parsed.requestId);
        } else if (parsed.kind === "invalid-environment") {
          if (parsed.requestId) respond(parsed.requestId, { ok: false, error: parsed.error });
        } else if (parsed.kind === "row") {
          const row = parsed.row;
          if (row.type === "user") {
            const text = userText(row);
            const stop = stopText(text);
            const queued = stop === undefined ? row : { ...row, priority: "now" as const };
            schedule({ uuid: row.uuid ?? options.newUuid(), text: stop ?? text, row: queued });
          } else if (row.type === "control_request") onControlRequest(row);
          else if (row.type === "control_response") requests.receive(row);
        }
        if (state.endRequested) break;
      }
    } catch (failure) {
      if (!(failure instanceof InputFatalError)) {
        keepAlive?.();
        throw failure;
      }
      fatal = failure.message;
    }
    closeInput();
  };
  // Zakończenie sesji z wnętrza (narzędzie EndConversation) nie czeka na kolejny wiersz klienta, który może nie nadejść.
  const sessionEnded = new Promise<void>((resolve) => closing.signal.addEventListener("abort", () => resolve(), { once: true }));
  const consuming = consumeInput();
  consuming.catch(() => undefined);
  await Promise.race([consuming, sessionEnded]);
  closeInput();
  try {
    await settleBackground(fatal === undefined);
    await closeInput();
    if (fatal !== undefined) {
      current?.controller.abort(new DOMException("shutdown", "AbortError"));
      queue.length = 0;
      options.logError(`${fatal}\n`);
    }
    await drain;
    await Promise.all(pendingTools);
  } finally {
    keepAlive?.();
  }
  return fatal === undefined ? 0 : 1;
}

export { runService };
export type {
  ServiceTurnEvents,
  ServiceEngine,
  EngineHooks,
  ToolRunRequest,
  ToolRunOutcome,
  ServiceEnvironment,
  ServiceOptions,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
