// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Runner agentów workflow: żądanie orkiestratora na specyfikację subagenta uruchamianą synchronicznie.

import type { ToolContext } from "../tool.ts";
import { createAgentLauncher } from "../agents/launcher.ts";
import type { WorkflowAgentRunner } from "../../workflow/execution.ts";
import type { AgentSpec, Effort } from "../../agents/types.ts";
import type { AgentToolInput } from "../../agents/shared-types.ts";

const ABSOLUTE_EFFORTS: readonly string[] = ["low", "medium", "high", "xhigh", "max"];

function workflowRunnerFor(context: ToolContext): WorkflowAgentRunner {
  const launcher = createAgentLauncher(context);
  return {
    run(request, signal) {
      const spec: AgentSpec = {
        role: request.role ?? "general-purpose",
        modelCode: request.modelCode ?? request.model ?? "inherit",
        launchMode: "nested",
        isolation: "process",
        prompt: request.prompt,
      };
      if (request.effort !== undefined && ABSOLUTE_EFFORTS.includes(request.effort)) spec.effort = request.effort as Effort;
      if (request.budget !== undefined) spec.budget = request.budget;
      const input: AgentToolInput = { prompt: request.prompt, runMode: "sync", fork: false, isolation: "stdio", cwd: context.cwd };
      if (request.role !== undefined) input.subagentType = request.role;
      if (request.outputSchema !== undefined) input.outputSchema = request.outputSchema;
      return launcher.runSynchronous(spec, input, signal);
    },
  };
}

export { workflowRunnerFor };
