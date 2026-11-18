// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia PowerShell. Odpowiada za wykonanie polecenia pwsh w osobnym procesie przez
// runner zadań z tym samym modelem pierwszego planu i tła co Bash oraz za wykrycie programu pwsh.

import fs from "node:fs";
import path from "node:path";
import type { EnvSource } from "../../config/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { followedResult, progressMessage, requireExec, startTicker, tickerLabel, waitUnlessCancelled } from "./bash.ts";
import type { Job } from "./job.ts";
import { JobLimit } from "./manager.ts";
import { parseShellRequest } from "./request.ts";
import type { ShellRequest } from "./request.ts";
import { backgroundResult, cancelledResult, finishedResult, handedOffResult } from "./results.ts";
import { powershellDescription, powershellSchema } from "./schema.ts";
import { FOREGROUND_S } from "./settings.ts";
import type { ShellSettings } from "./settings.ts";
import { childEnvironment, runtimeFor } from "./state.ts";
import type { ShellRuntime } from "./state.ts";

// --- Program pwsh ---
/** Stałe argumenty procesu pwsh; skrypt jest ostatnim argumentem. */
const POWERSHELL_ARGV = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"];

/** Czy plik istnieje i jest wykonywalny. */
function executable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Szuka programu w katalogach `PATH`. */
function which(name: string, env: EnvSource): string {
  for (const directory of (env["PATH"] ?? "").split(path.delimiter)) {
    if (directory === "") continue;
    const candidate = path.join(directory, name);
    if (executable(candidate)) return candidate;
  }
  return "";
}

/**
 * Ścieżka pwsh: `POWERSHELL_PATH`, PATH (`pwsh`, `powershell`), `POWERSHELL_FALLBACK`; pusty napis
 * gdy brak.
 */
function powershellBinary(settings: ShellSettings, env: EnvSource): string {
  if (settings.POWERSHELL_PATH !== "") return settings.POWERSHELL_PATH;
  return which("pwsh", env) || which("powershell", env) || (executable(settings.POWERSHELL_FALLBACK) ? settings.POWERSHELL_FALLBACK : "");
}

// --- Pierwszy plan w osobnym procesie ---
/**
 * Polecenie pierwszego planu w osobnym procesie: czeka `FOREGROUND_S`, potem zostawia zadanie w
 * tle.
 */
async function foregroundResult(runtime: ShellRuntime, job: Job, request: ShellRequest, context: ToolContext, tool: string): Promise<ToolResult> {
  const settings = runtime.settings;
  const startedMonotonic = context.clock.monotonicNow();
  const memory = { percent: null as number | null };
  const label = tickerLabel(request);
  const stopTicker = startTicker(context, () => progressMessage(runtime, job, label, startedMonotonic, memory), 1000);
  const done = await waitUnlessCancelled(
    runtime.manager.waitDone(job, FOREGROUND_S * 1000, context.signal).then(() => undefined),
    FOREGROUND_S * 1000 + 50,
    context.signal,
    context.clock,
  );
  stopTicker();
  if (done === null) return cancelledResult(runtime, job, request, tool);
  if (!runtime.manager.refresh(job).finished) {
    runtime.manager.detachExternal(job);
    if (settings.FOLLOW) return followedResult(runtime, job, request, tool, context);
    return handedOffResult(runtime, job, request, tool);
  }
  return finishedResult(runtime, job, request, [], tool);
}

// --- Definicja narzędzia ---
/** Buduje definicję narzędzia PowerShell; `run` zgłasza `unavailable`, gdy brak pwsh. */
function createPowerShellTool(settings: ShellSettings): ToolDefinition {
  return {
    name: "PowerShell",
    title: "PowerShell",
    description: powershellDescription(settings),
    inputSchema: powershellSchema(settings),
    sideEffects: "exec",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      const runtime = runtimeFor(context);
      const binary = powershellBinary(runtime.settings, runtime.env);
      if (binary === "") throw new ToolError("unavailable", "No pwsh program on the session host.", "PowerShell commands inside the Windows machine: VmWindowsExec.");
      const request = parseShellRequest(input, runtime);
      const label = request.label || "pwsh";
      request.label = label.startsWith("pwsh") ? label : "pwsh: " + label;
      await requireExec(context, "PowerShell", input, request.command);
      let job: Job;
      try {
        job = runtime.manager.start(request.command, {
          cwd: request.cwd, env: childEnvironment(runtime, request.extraEnv), timeout_s: request.timeoutS, stdin_text: request.stdinText,
          stdin_file: request.stdinFile || null, merge_stderr: request.mergeStderr, label: request.label, limits: request.limits,
          background: request.background, extra_env: request.extraEnv, progress_regex: request.progressRegex, notify: request.notify,
          argv: [binary, ...POWERSHELL_ARGV],
        });
      } catch (failure) {
        if (failure instanceof JobLimit) throw new ToolError("limit", failure.message, "Stop an unneeded job: Jobs with action=stop, or wait.");
        throw failure;
      }
      if (request.background) {
        if (runtime.settings.FOLLOW) return followedResult(runtime, job, request, "PowerShell", context);
        return backgroundResult(job, request, "PowerShell");
      }
      return foregroundResult(runtime, job, request, context, "PowerShell");
    },
  };
}

export { POWERSHELL_ARGV, powershellBinary, foregroundResult, createPowerShellTool };
