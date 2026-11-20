// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Blokada końca tury agenta debugowania w pętli Code CLI.

import { runLoop } from "../engine/loop.ts";
import type { LoopOptions, LoopResult } from "../engine/loop.ts";
import type { TurnEndLock } from "../tools/native/agents/debug/index.ts";

type LockedOptions = Omit<LoopOptions, "tools" | "execute">;

interface LockedResult extends LoopResult {
  rejected: number;
}

type Run = (options: LoopOptions) => Promise<LoopResult>;

function lastText(result: LoopResult): string {
  return (result.last?.content ?? []).map((block) => (block.type === "text" ? block.text : "")).join("");
}

/** Odmowa `lock.endTurn` wraca do modelu jako wiadomość i praca trwa dalej. */
async function runLockedLoop(options: LockedOptions, lock: TurnEndLock, run: Run = runLoop): Promise<LockedResult> {
  const locked: LoopOptions = {
    ...options,
    tools: lock.tools().map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema })),
    execute: async (call) => {
      const outcome = await lock.call(call.name, call.input);
      return { content: outcome.text, isError: outcome.isError };
    },
  };
  let rejected = 0;
  let turns = 0;
  for (;;) {
    const result = await run(locked);
    turns += result.turns;
    if (result.end !== "completed") return { ...result, turns, rejected };
    const verdict = lock.endTurn(lastText(result));
    if (verdict.allowed) return { ...result, turns, rejected };
    rejected += 1;
    options.history.push({ role: "user", content: verdict.text });
  }
}

export { runLockedLoop };
export type { LockedOptions, LockedResult };
