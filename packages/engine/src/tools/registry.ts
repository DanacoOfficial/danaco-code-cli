// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/registry.ts
// Responsibility:   Moduł registry.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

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

import { err, ok, systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Clock, Result } from "@danaco-code-cli/shared/index.ts";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import type { Config, EnvSource } from "@danaco-code-cli/config/index.ts";
import type { ViewModel } from "../view/index.ts";
import { ToolError, ToolRegistry } from "./tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "./tool.ts";
import { defaultGateHost } from "../permissions/context.ts";
import { needsGateBeforeRun, permissionFromEnv } from "./permission-adapter.ts";
import { extraAgentsTools } from "./agents/index.ts";
import { nativeSessions } from "./native-adapter/session.ts";
import type { NativeSessions } from "./native-adapter/session.ts";
import { nativeToolDefinitions } from "./native-adapter/tools.ts";
import { nativeWakeupResolver } from "./schedule/native-wakeup.ts";
import { createScheduleWakeupTool } from "./schedule/schedule-wakeup.ts";
import { workflowTool } from "./workflow/workflow-tool.ts";
import { metaTools } from "./meta/index.ts";
import { reviewTools } from "./review/index.ts";
import { mcpTools } from "./mcp/index.ts";
import { deferredTools } from "./native-adapter/catalog.ts";

/**
 * Narzędzia i prymitywy Code CLI pozostające obok narzędzi natywnych. ToolSearch zwraca definicje narzędzi
 * natywnych z wykazu startowego, a zasoby MCP sesja podmienia na warianty z połączeniami serwerów.
 * AskUserQuestion, EnterPlanMode i ExitPlanMode rejestruje sesja Code CLI wyłącznie z portami interakcji.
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
  ];
}

/** To definicje wszystkich wbudowanych narzędzi: natywne przez adapter kontraktu oraz pozostające. */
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

export { builtinToolDefinitions, createBuiltinRegistry, createToolContext, remainingToolDefinitions, runBuiltinTool };
export type { ToolContextOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
