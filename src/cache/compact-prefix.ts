// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { MessageCreateParams, MessageParam } from "../sdk/types.ts";

interface CompactionPrefixInput {
  model: string;
  maxTokens: number;
  system: MessageCreateParams["system"];
  history: readonly MessageParam[];
  prompt: string;
  tools?: MessageCreateParams["tools"];
}

function compactionRequestParams(input: CompactionPrefixInput): MessageCreateParams {
  const params: MessageCreateParams = {
    model: input.model,
    max_tokens: input.maxTokens,
    messages: [...input.history, { role: "user", content: input.prompt }],
  };
  if (input.system !== undefined) params.system = input.system;
  if (input.tools !== undefined && input.tools.length > 0) params.tools = input.tools;
  return params;
}

export { compactionRequestParams };
export type { CompactionPrefixInput };
