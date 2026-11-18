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
import { permissionFromEnv } from "./permission-adapter.ts";
import { agentsToolsFromEnv } from "./agents/index.ts";
import { createCronTools } from "./cron/tools.ts";
import { FILES_TOOLS } from "./files/index.ts";
import { GIT_TOOLS } from "./git/index.ts";
import { createLspTools } from "./lsp/index.ts";
import { SESSION_TOOLS } from "./session/index.ts";
import { createShellTools } from "./shell/index.ts";
import { TASKS_TOOLS } from "./tasks/index.ts";
import { visibleVmTools } from "./vm/index.ts";
import { webTools } from "./web/index.ts";

// --- Składanie rejestru ---
/** Definicje wszystkich wbudowanych narzędzi ze środowiska env. */
function builtinToolDefinitions(env: EnvSource): ToolDefinition[] {
  return [
    ...FILES_TOOLS,
    ...createShellTools(env),
    ...agentsToolsFromEnv(env),
    ...TASKS_TOOLS,
    ...webTools(),
    ...GIT_TOOLS,
    ...createLspTools(),
    ...SESSION_TOOLS,
    ...createCronTools(env),
    ...visibleVmTools(env),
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

// --- Kontekst wywołania ---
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

/** Składa ToolContext z wartościami domyślnymi dla pól opcjonalnych. */
function createToolContext(options: ToolContextOptions): ToolContext {
  return {
    config: options.config ?? resolveConfig(options.env),
    env: options.env,
    clock: options.clock ?? systemClock,
    signal: options.signal,
    cwd: options.cwd,
    session: options.session,
    emit: options.emit,
    permission: options.permission ?? permissionFromEnv(options.env),
  };
}

/** Wykonuje narzędzie po nazwie; błędy wracają jako Result. */
function runBuiltinTool(
  registry: ToolRegistry,
  name: string,
  input: unknown,
  context: ToolContext,
): Promise<Result<ToolResult, ToolError>> {
  return registry.call(name, input, context);
}

export { builtinToolDefinitions, createBuiltinRegistry, createToolContext, runBuiltinTool };
export type { ToolContextOptions };
