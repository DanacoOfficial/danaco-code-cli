// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zbiorczy podsystemu shell. Odpowiada za zestaw definicji narzędzi Bash, Jobs, Monitor
// i PowerShell (ten tylko, gdy na hoście jest pwsh) oraz za ich rejestrację w rejestrze narzędzi.

import type { EnvSource } from "../../config/index.ts";
import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { createBashTool } from "./bash.ts";
import { createJobsTool } from "./jobs.ts";
import { createMonitorTool } from "./monitor.ts";
import { createPowerShellTool, powershellBinary } from "./powershell.ts";
import { readShellSettings } from "./settings.ts";

// --- Zestaw narzędzi ---
/**
 * Buduje narzędzia podsystemu z ustawień w przekazanym środowisku; PowerShell tylko, gdy na
 * hoście jest pwsh (albo `POWERSHELL_PATH`).
 */
function createShellTools(env: EnvSource): ToolDefinition[] {
  const settings = readShellSettings(env);
  const tools = [createBashTool(settings), createJobsTool(settings), createMonitorTool(settings)];
  if (powershellBinary(settings, env) !== "") tools.push(createPowerShellTool(settings));
  return tools;
}

/**
 * Definicje wszystkich narzędzi podsystemu z wartościami domyślnymi ustawień; środowisko
 * wywołania pochodzi z kontekstu, a PowerShell bez pwsh zgłasza `unavailable`.
 */
const SHELL_TOOLS: ToolDefinition[] = (() => {
  const settings = readShellSettings({});
  return [createBashTool(settings), createJobsTool(settings), createMonitorTool(settings), createPowerShellTool(settings)];
})();

/** Rejestruje narzędzia podsystemu; domyślnie pełny zestaw `SHELL_TOOLS`. */
function registerShell(registry: ToolRegistry, tools: ToolDefinition[] = SHELL_TOOLS): void {
  for (const tool of tools) registry.register(tool);
}

export { SHELL_TOOLS, createShellTools, registerShell };
export * from "./settings.ts";
export * from "./text.ts";
export * from "./files.ts";
export * from "./output.ts";
export * from "./guard.ts";
export * from "./job.ts";
export * from "./manager.ts";
export * from "./session.ts";
export * from "./state.ts";
export * from "./request.ts";
export * from "./results.ts";
export * from "./views.ts";
export * from "./schema.ts";
export { createBashTool, runInSession, startJob, waitUnlessCancelled } from "./bash.ts";
export { createJobsTool, statusRow, jobData, rerunArguments } from "./jobs.ts";
export { createMonitorTool, runMonitor, encodeCursor, decodeCursor } from "./monitor.ts";
export { createPowerShellTool, powershellBinary, POWERSHELL_ARGV } from "./powershell.ts";
