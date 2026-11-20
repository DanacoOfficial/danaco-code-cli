// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { INTERACTION_TOOLS, createAskUserQuestionTool } from "./ask-user-question.ts";
import type { AskUserQuestionDeps } from "./ask-user-question.ts";

function interactionTools(deps: AskUserQuestionDeps = {}): ToolDefinition[] {
  return [createAskUserQuestionTool(deps)];
}

function registerInteraction(registry: ToolRegistry, deps: AskUserQuestionDeps = {}): void {
  for (const tool of interactionTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { INTERACTION_TOOLS, interactionTools, registerInteraction };
export { ASK_USER_QUESTION, createAskUserQuestionTool } from "./ask-user-question.ts";
export type { AskOption, AskQuestion, AskAnswer, AskReply, AskHandler, AskUserQuestionDeps } from "./ask-user-question.ts";
