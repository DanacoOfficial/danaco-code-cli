// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: tools/registry — rejestr narzędzi wbudowanych i kontekst wywołania.
 *
 * Odpowiedzialność: moduł tworzy rejestr wbudowanych narzędzi oraz kontekst wywołania narzędzia,
 * uzupełniając brakujące elementy konfiguracji i zegara wartościami domyślnymi.
 *
 * Zależności: moduł korzysta z funkcji współdzielonych, z konfiguracji i widoków Code CLI oraz z
 * kontraktu narzędzia.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { err, ok, systemClock } from "../shared/index.ts";
import type { Clock, Result } from "../shared/index.ts";
import { resolveConfig } from "../config/index.ts";
import type { Config, EnvSource } from "../config/index.ts";
import type { ViewModel } from "../view/index.ts";
import { ToolError, ToolRegistry } from "./tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "./tool.ts";
import { defaultGateHost } from "../permissions/context.ts";
import { needsGateBeforeRun, permissionFromEnv } from "./permission-adapter.ts";
import { extraAgentsTools } from "./agents/index.ts";
import { nativeSessions } from "./bridge/session.ts";
import type { NativeSessions } from "./bridge/session.ts";
import { nativeToolDefinitions } from "./bridge/tools.ts";
import { nativeWakeupResolver } from "./schedule/native-wakeup.ts";
import { createScheduleWakeupTool } from "./schedule/schedule-wakeup.ts";
import { workflowTool } from "./workflow/workflow-tool.ts";
import { metaTools } from "./meta/index.ts";
import { reviewTools } from "./review/index.ts";
import { mcpTools } from "./mcp/index.ts";
import { deferredTools } from "./bridge/catalog.ts";
import { deliveryTools } from "./delivery/index.ts";
import type { SendFileDeps } from "./delivery/index.ts";
import { lifecycleTools } from "./lifecycle/index.ts";
import type { LifecycleToolDeps } from "./lifecycle/index.ts";
import { createTriggerHost } from "./trigger/host.ts";
import type { TriggerHost } from "./trigger/host.ts";

/**
 * Porty sesji, z którymi działają narzędzia dostarczania, cyklu życia rozmowy i wyzwalaczy zdalnych.
 * Rejestr wbudowany tworzy te narzędzia bez portów, a sesja Code CLI podmienia je na warianty
 * z portami hosta: odbiorcą plików użytkownika, odbiorcami zdarzeń cyklu życia i wykonawcą wyzwalaczy.
 */
interface SessionToolPorts {
  /** Zależności narzędzi dostarczania plików i wiadomości. */
  delivery?: SendFileDeps;
  /** Zależności narzędzi cyklu życia rozmowy. */
  lifecycle?: LifecycleToolDeps;
  /** Gospodarz wyzwalaczy zdalnych sesji; bez niego powstaje gospodarz niezdolny do wykonania zgłoszeń. */
  trigger?: TriggerHost;
}

/**
 * Narzędzia wiązane z portami sesji: SendUserMessage, SendFile, SendUserFile, ProposeGoal, WrapUp,
 * EndConversation oraz RemoteTrigger.
 *
 * @param env   Mapa zmiennych środowiskowych sesji.
 * @param ports Porty sesji; pominięte porty oznaczają zachowanie domyślne narzędzi.
 * @returns     Definicje narzędzi w kolejności rejestracji.
 */
function sessionPortTools(env: EnvSource, ports: SessionToolPorts = {}): ToolDefinition[] {
  const trigger = ports.trigger ?? createTriggerHost(env);
  return [...deliveryTools(ports.delivery), ...lifecycleTools(ports.lifecycle), trigger.tool];
}

/**
 * Narzędzia i prymitywy Code CLI pozostające obok narzędzi natywnych. ToolSearch zwraca definicje narzędzi
 * natywnych z wykazu startowego, a zasoby MCP sesja podmienia na warianty z połączeniami serwerów.
 * AskUserQuestion, EnterPlanMode i ExitPlanMode rejestruje sesja Code CLI wyłącznie z portami interakcji.
 * Narzędzia dostarczania, cyklu życia i wyzwalaczy zdalnych są tu zarejestrowane bez portów, a sesja
 * podmienia je na warianty z portami hosta.
 */
function remainingToolDefinitions(env: EnvSource, sessions: NativeSessions = nativeSessions): ToolDefinition[] {
  let deferred: ReturnType<typeof deferredTools> | undefined;
  return [
    ...extraAgentsTools(env),
    workflowTool,
    createScheduleWakeupTool(nativeWakeupResolver(sessions)),
    ...metaTools({ catalog: () => (deferred ??= deferredTools(env)) }),
    ...reviewTools(),
    ...mcpTools(),
    ...sessionPortTools(env),
  ];
}

/** Definicje wszystkich wbudowanych narzędzi: natywne przez adapter kontraktu oraz pozostające. */
function builtinToolDefinitions(env: EnvSource, sessions: NativeSessions = nativeSessions): ToolDefinition[] {
  return [...nativeToolDefinitions(env, sessions), ...remainingToolDefinitions(env, sessions)];
}

/** Rejestr wszystkich wbudowanych narzędzi; pierwszy błąd przerywa budowę. */
function createBuiltinRegistry(env: EnvSource, sessions: NativeSessions = nativeSessions): Result<ToolRegistry, ToolError> {
  const registry = new ToolRegistry();
  for (const tool of builtinToolDefinitions(env, sessions)) {
    const registered = registry.register(tool);
    if (!registered.ok) return err(registered.error);
  }
  return ok(registry);
}

/** Opcje kontekstu; pola opcjonalne mają wartości domyślne. */
interface ToolContextOptions {
  env: EnvSource;
  cwd: string;
  signal: AbortSignal;
  session: { dir: string; id: string };
  emit(view: ViewModel): void;
  config?: Config;
  clock?: Clock;
  permission?: ToolContext["permission"];
}

/**
 * Tworzy kontekst wywołania narzędzia z opcji; brakująca konfiguracja jest rozwiązywana ze zmiennych
 * środowiskowych, a brakujący zegar zastępowany zegarem systemowym.
 *
 * @param options Opcje kontekstu: środowisko, katalog roboczy, sygnał przerwania, sesja oraz opcjonalne elementy.
 * @returns Kontekst wywołania narzędzia.
 */
function createToolContext(options: ToolContextOptions): ToolContext {
  return {
    config: options.config ?? resolveConfig(options.env),
    env: options.env,
    clock: options.clock ?? systemClock,
    signal: options.signal,
    cwd: options.cwd,
    session: options.session,
    emit: options.emit,
    permission: options.permission ?? permissionFromEnv(options.env, undefined, undefined, defaultGateHost(options.env, options.cwd)),
  };
}

/** Odmowa albo pytanie bez zgody dla narzędzia, które samo nie prosi o zgodę. */
async function refusedBeforeRun(tool: ToolDefinition, input: Record<string, unknown>, context: ToolContext): Promise<ToolError | undefined> {
  const decision = await context.permission({ tool: tool.name, sideEffects: tool.sideEffects, input });
  if (decision.behavior === "allow") return undefined;
  const head = decision.behavior === "deny" ? "permission denied for " : "operator confirmation required for ";
  return new ToolError("permission", head + tool.name + (decision.reason ? ": " + decision.reason : ""), "Ask the operator to allow this call.");
}

/** Wykonuje narzędzie po nazwie; błędy wracają jako Result. */
async function runBuiltinTool(
  registry: ToolRegistry,
  name: string,
  input: unknown,
  context: ToolContext,
): Promise<Result<ToolResult, ToolError>> {
  const tool = registry.get(name);
  if (tool !== undefined && needsGateBeforeRun(tool) && typeof input === "object" && input !== null && !Array.isArray(input)) {
    const refused = await refusedBeforeRun(tool, input as Record<string, unknown>, context);
    if (refused !== undefined) return err(refused);
  }
  return registry.call(name, input, context);
}

export { builtinToolDefinitions, createBuiltinRegistry, createToolContext, remainingToolDefinitions, runBuiltinTool, sessionPortTools };
export type { SessionToolPorts, ToolContextOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
