// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rejestr wbudowanych narzędzi i kontekst wywołania.

import { err, ok, systemClock } from "../shared/index.ts";
import type { Clock, Result } from "../shared/index.ts";
import { resolveConfig } from "../config/index.ts";
import type { Config, EnvSource } from "../config/index.ts";
import type { ViewModel } from "../view/index.ts";
import { ToolError, ToolRegistry } from "./tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "./tool.ts";
import { defaultGateHost } from "../permissions/context.ts";
import { needsGateBeforeRun, permissionFromEnv } from "./permission-adapter.ts";
import { agentsToolsFromEnv, extraAgentsTools } from "./agents/index.ts";
import { createCronTools } from "./cron/tools.ts";
import { FILES_TOOLS } from "./files/index.ts";
import { GIT_TOOLS } from "./git/index.ts";
import { createLspTools } from "./lsp/index.ts";
import { createScheduleWakeupTool } from "./schedule/schedule-wakeup.ts";
import { SESSION_TOOLS } from "./session/index.ts";
import { createShellTools } from "./shell/index.ts";
import { TASK_STOP, TASKS_TOOLS } from "./tasks/index.ts";
import { visibleVmTools } from "./vm/index.ts";
import { webTools } from "./web/index.ts";
import { workflowTool } from "./workflow/workflow-tool.ts";
import { metaTools } from "./meta/index.ts";
import { interactionTools } from "./interaction/index.ts";
import { planTools } from "./plan/index.ts";
import { worktreeTools } from "./worktree/index.ts";
import { memoryTools } from "./memory/index.ts";
import { reviewTools } from "./review/index.ts";
import { mcpTools } from "./mcp/index.ts";

/**
 * Definicje wszystkich wbudowanych narzędzi ze środowiska env. Grupy z portem wstrzykiwanym
 * (meta, interakcja, plan, worktree, pamięć, przegląd, zasoby MCP) wchodzą z wartościami domyślnymi
 * i degradują się bezpiecznie; integrator zasila realne zależności po stronie engine/usługi.
 */
function builtinToolDefinitions(env: EnvSource): ToolDefinition[] {
  return [
    ...FILES_TOOLS,
    ...createShellTools(env),
    ...agentsToolsFromEnv(env),
    ...extraAgentsTools(env),
    ...TASKS_TOOLS,
    TASK_STOP,
    workflowTool,
    createScheduleWakeupTool(),
    ...webTools(),
    ...GIT_TOOLS,
    ...createLspTools(),
    ...SESSION_TOOLS,
    ...createCronTools(env),
    ...visibleVmTools(env),
    ...metaTools(),
    ...interactionTools(),
    ...planTools(),
    ...worktreeTools(),
    ...memoryTools(),
    ...reviewTools(),
    ...mcpTools(),
  ];
}

/** Rejestr wszystkich wbudowanych narzędzi; pierwszy błąd przerywa budowę. */
function createBuiltinRegistry(env: EnvSource): Result<ToolRegistry, ToolError> {
  const registry = new ToolRegistry();
  for (const tool of builtinToolDefinitions(env)) {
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

export { builtinToolDefinitions, createBuiltinRegistry, createToolContext, runBuiltinTool };
export type { ToolContextOptions };
