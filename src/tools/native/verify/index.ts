// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../core/index.ts";
import { codeAnalyze } from "./analyze.ts";
import { evidenceRecord, evidenceVerify } from "./evidencetools.ts";
import { testGate } from "./testgate.ts";
import { testRun } from "./testrun.ts";

const tools: readonly ToolDefinition[] = [testRun, testGate, evidenceRecord, evidenceVerify, codeAnalyze];

export { tools, testRun, testGate, evidenceRecord, evidenceVerify, codeAnalyze };
export { verifyService } from "./api.ts";
export type { VerifyApi, EvidenceView, SessionEvidenceView, DoneWhenView, RunView, VerdictView } from "./api.ts";
export type { TasksApi, TaskView } from "./evidencetools.ts";
