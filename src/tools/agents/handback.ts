// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzie SubagentHandback: subagent zwraca pracę rodzicowi w ustalonym schemacie (streszczenie,
// szczegóły, artefakty, dalsze kroki). Zwrot można wyłączyć ustawieniem DANACO_AGENT_HANDBACK_ENABLE.

import { keyValue, viewModel, withId } from "../../view/index.ts";
import type { KeyValueEntry, ViewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { flatSchema, requirePermission, textArgument } from "./common.ts";
import { readAgentsSettings } from "./config.ts";
import type { AgentsSettings } from "./config.ts";
import { readAgentToolLimits } from "./limits.ts";
import type { HandbackOutcome, HandbackReport } from "../../agents/shared-types.ts";

function stringArrayArgument(input: Record<string, unknown>, name: string, maxItems: number, maxChars: number): string[] | undefined {
  const value = input[name];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > maxItems || !value.every((item) => typeof item === "string" && item.trim().length > 0 && item.length <= maxChars))
    throw new ToolError("invalid_argument", "Field " + name + " must be a list of at most " + String(maxItems) + " non-empty strings up to " + String(maxChars) + " characters.");
  return (value as string[]).map((item) => item.trim());
}

function readHandbackReport(input: Record<string, unknown>, settings: AgentsSettings): HandbackReport {
  const summary = textArgument(input, "summary", true, 1, settings.GOAL_LIMIT * 4);
  const details = textArgument(input, "details", false, 1, settings.MESSAGE_MAX_CHARS);
  const artifacts = stringArrayArgument(input, "artifacts", settings.MAX_SCOPE_DIRS, settings.DIRECTORY_MAX_CHARS);
  const nextSteps = stringArrayArgument(input, "next_steps", settings.REQUEST_MAX, settings.REFERENCE_MAX_CHARS);
  const report: HandbackReport = { summary };
  if (details.length > 0) report.details = details;
  if (artifacts !== undefined) report.artifacts = artifacts;
  if (nextSteps !== undefined) report.nextSteps = nextSteps;
  return report;
}

function evaluateHandback(report: HandbackReport, enabled: boolean): HandbackOutcome {
  if (!enabled) return { accepted: false, reason: "Handback is disabled (DANACO_AGENT_HANDBACK_ENABLE=false)." };
  return { accepted: true, report };
}

function handbackView(outcome: HandbackOutcome): ViewModel {
  const entries: KeyValueEntry[] = outcome.accepted
    ? [{ key: "accepted", value: "true", severity: "success" }, { key: "summary", value: outcome.report.summary }]
    : [{ key: "accepted", value: "false", severity: "warning" }, { key: "reason", value: outcome.reason }];
  return viewModel(withId(keyValue(entries), "handback"));
}

async function runHandback(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readAgentsSettings(context.env);
  await requirePermission(context, "SubagentHandback", "read", input);
  const report = readHandbackReport(input, settings);
  const enabled = readAgentToolLimits(context.env).HANDBACK_ENABLE;
  const outcome = evaluateHandback(report, enabled);
  const text = outcome.accepted ? "Handback accepted: " + report.summary : "Handback rejected: " + outcome.reason;
  return { view: handbackView(outcome), data: { outcome }, text, isError: !outcome.accepted };
}

function subagentHandbackTool(settings: AgentsSettings): ToolDefinition {
  return {
    name: "SubagentHandback",
    title: "Hand work back to the parent",
    description: "Returns the subagent's work to the parent agent in a fixed schema: a short summary, optional details, produced artifacts and next steps. The parent reads it as the subagent result.",
    inputSchema: flatSchema({
      summary: { type: "string", minLength: 1, maxLength: settings.GOAL_LIMIT * 4, description: "Short recap of what was done and the outcome. Default: none (required)." },
      details: { type: "string", maxLength: settings.MESSAGE_MAX_CHARS, description: "Longer explanation for the parent. Default: none." },
      artifacts: { type: "array", items: { type: "string", minLength: 1, maxLength: settings.DIRECTORY_MAX_CHARS }, description: "Paths or identifiers of produced artifacts. Default: none." },
      next_steps: { type: "array", items: { type: "string", minLength: 1, maxLength: settings.REFERENCE_MAX_CHARS }, description: "Follow-up actions for the parent. Default: none." },
    }, ["summary"]),
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: runHandback,
  };
}

export { evaluateHandback, handbackView, readHandbackReport, runHandback, stringArrayArgument, subagentHandbackTool };
