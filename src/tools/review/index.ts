// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { REVIEW_TOOLS, createReportFindingsTool } from "./report-findings.ts";
import type { ReportFindingsDeps } from "./report-findings.ts";

function reviewTools(deps: ReportFindingsDeps = {}): ToolDefinition[] {
  return [createReportFindingsTool(deps)];
}

function registerReview(registry: ToolRegistry, deps: ReportFindingsDeps = {}): void {
  for (const tool of reviewTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { REVIEW_TOOLS, reviewTools, registerReview };
export { REPORT_FINDINGS, createReportFindingsTool } from "./report-findings.ts";
export type { Finding, ReviewReport, ReviewLevel, Verdict, Outcome, FindingsSink, ReportFindingsDeps } from "./report-findings.ts";
