// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł fabryki narzędzi pul. Odpowiada za złożenie definicji `Vm<Pula><Operacja>` z tabeli
// operacji: kontrola przydziału, bramka uprawnień, obsługa operacji, zdarzenie podglądu i widok.

import { pathToFileURL } from "node:url";
import { log, panel, viewModel } from "../../view/index.ts";
import type { Severity, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import type { Input } from "./arguments.ts";
import { jobId } from "./client.ts";
import { vmRuntime } from "./config.ts";
import type { VmSettings } from "./config.ts";
import { OPERATIONS, POOLS, PREVIEW_OPERATIONS, toolName } from "./names.ts";
import type { Operation, Pool } from "./names.ts";
import { toolExec, toolGet, toolInfo, toolInstall, toolLogcat, toolRun, toolStart, toolStatus, toolStop, toolUi, toolUpload } from "./operations.ts";
import { finishPreview } from "./preview.ts";
import type { PreviewEvent } from "./preview.ts";
import { baseDefinitions, describeTool } from "./schemas.ts";
import type { OperationSpec } from "./schemas.ts";
import { toolInput, toolScreenshot } from "./screen.ts";
import { toolPreview, toolProfile, toolRender, toolSheet } from "./studio.ts";
import type { Call, Handler, Outcome } from "./types.ts";
import { isAllowed } from "./zones.ts";

// --- Obsługa operacji ---
/** Obsługa każdej operacji puli. */
const HANDLERS: Record<Operation, Handler> = {
  info: toolInfo, status: toolStatus, start: toolStart, stop: toolStop, exec: toolExec, upload: toolUpload, get: toolGet,
  screenshot: toolScreenshot, input: toolInput, install: toolInstall, run: toolRun, ui: toolUi, logcat: toolLogcat,
  sheet: toolSheet, render: toolRender, preview: toolPreview, profile: toolProfile,
};

// --- Dane wyniku ---
/** Dane strukturalne wyniku narzędzia puli dla innych modułów. */
interface PoolToolData {
  pool: Pool;
  operation: Operation;
  job: string;
  exitCode: number;
  failed: boolean;
  screenshot?: string;
  image?: { mimeType: string; base64: string };
  preview?: PreviewEvent;
}

// --- Widok wyniku ---
/** Widok wyniku: podgląd obrazu dla zrzutu, log dla logcat, panel z tekstem dla pozostałych. */
function viewOf(title: string, outcome: Outcome): ViewNode {
  const severity: Severity = outcome.failed ? "error" : "success";
  if (outcome.screenshotPath !== undefined) {
    return { kind: "preview", title, severity, props: { previewKind: "image", uri: pathToFileURL(outcome.screenshotPath).href }, children: [panel(title, outcome.text)] };
  }
  if (outcome.lines !== undefined) return { ...log(outcome.lines), title, severity };
  return { ...panel(title, outcome.text), severity };
}

// --- Bramka uprawnień ---
/**
 * Pyta bramkę o zgodę na działanie o skutkach innych niż odczyt; odmowa kończy się błędem
 * `permission_denied`, pytanie do operatora błędem `permission_required`, a `updatedInput`
 * zastępuje wejście.
 */
async function authorize(name: string, spec: OperationSpec, input: Input, ctx: ToolContext, target: string): Promise<Input> {
  if (spec.sideEffects === "read") return input;
  const decision = await ctx.permission({ tool: name, sideEffects: spec.sideEffects, input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "permission denied for " + name, "the operator refused this operation");
  if (decision.behavior === "ask") throw new ToolError("permission_required", decision.reason ?? "operator confirmation required for " + name, "ask the operator to approve the operation");
  return decision.updatedInput ?? input;
}

// --- Definicja narzędzia puli ---
/**
 * Buduje definicję narzędzia `Vm<Pula><Operacja>`. Wywołanie sprawdza przydział maszyn (błąd
 * `forbidden` bez wywołania klienta), pyta bramkę, wykonuje obsługę operacji, emituje zdarzenie
 * podglądu dla operacji sesji i składa widok, dane oraz tekst zapasowy. Środowisko i ustawienia
 * pochodzą z kontekstu wywołania.
 */
function buildPoolTool(pool: Pool, operation: Operation, spec: OperationSpec): ToolDefinition {
  const name = toolName(pool, operation);
  const title = spec.title + " (" + pool + ")";
  return {
    name,
    title,
    description: describeTool(pool, operation, spec.base),
    inputSchema: spec.schema,
    sideEffects: spec.sideEffects,
    annotations: spec.annotations,
    async run(input: Input, ctx: ToolContext): Promise<ToolResult> {
      const runtime = vmRuntime(ctx.env);
      if (!isAllowed(runtime.env, pool, POOLS)) throw new ToolError("forbidden", "pool " + pool + " is not in the machine assignment of this profile", "use VmCatalog to list the assigned pools");
      const job = jobId(input, runtime);
      const effective = await authorize(name, spec, input, ctx, job === "" ? pool : pool + "/" + job);
      const call: Call = { pool, operation, input: effective, ctx, runtime };
      const outcome = await HANDLERS[operation](call);
      const preview = PREVIEW_OPERATIONS.includes(operation) ? finishPreview(call, outcome.text, outcome.failed) : undefined;
      const data: PoolToolData = { pool, operation, job, exitCode: outcome.exitCode, failed: outcome.failed };
      if (outcome.screenshotPath !== undefined) data.screenshot = outcome.screenshotPath;
      if (outcome.image !== undefined) data.image = outcome.image;
      if (preview !== undefined) data.preview = preview;
      return { view: viewModel(viewOf(title, outcome)), data, text: outcome.text, isError: outcome.failed };
    },
  };
}

/** Buduje narzędzia wszystkich pul w kolejności pul i operacji; `settings` to limity schematów. */
function buildPoolTools(settings: VmSettings): ToolDefinition[] {
  const tools: ToolDefinition[] = [];
  for (const pool of POOLS) {
    const specs = baseDefinitions(pool, settings);
    for (const operation of OPERATIONS[pool]) {
      const spec = specs.get(operation);
      if (spec !== undefined) tools.push(buildPoolTool(pool, operation, spec));
    }
  }
  return tools;
}

export { HANDLERS, viewOf, authorize, buildPoolTool, buildPoolTools };
export type { PoolToolData };
