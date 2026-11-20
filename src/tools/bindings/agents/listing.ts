// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// AgentList i AgentResult obejmują agentów magazynu Code CLI (numery `sub-N`).

import type { EnvSource } from "../../../config/index.ts";
import { runtimeOf } from "../../agents/common.ts";
import { followToEnd } from "../../agents/launcher.ts";
import { runResultTool } from "../../agents/result.ts";
import type { ToolContext, ToolResult } from "../../tool.ts";
import type { DeliveryEvent } from "../../native/core/index.ts";
import { LABEL, childEntries } from "./children.ts";

const LIST_TOOL = "AgentList";
const RESULT_TOOL = "AgentResult";
const CHILD_NUMBER = new RegExp("^" + LABEL + "([1-9][0-9]*)$");

function childrenSection(env: EnvSource, sessionId: string, nowMs: number): string {
  const entries = childEntries(env, sessionId, nowMs);
  if (entries.length === 0) return "";
  const lines = entries.map((entry) => [entry.number, entry.state, entry.type, entry.model, entry.task].filter((part) => part !== "").join(" · "));
  return ["Agenci narzędzia Agent i zespołu (wynik: AgentResult z numerem sub-N):", ...lines].join("\n");
}

function withChildAgents(event: DeliveryEvent, env: EnvSource, sessionId: string, nowMs: number): DeliveryEvent {
  if (event.type !== "result" || event.tool !== LIST_TOOL || event.isError) return event;
  const section = childrenSection(env, sessionId, nowMs);
  return section === "" ? event : { ...event, text: event.text + "\n\n" + section };
}

function childNumber(tool: string, input: Record<string, unknown>): number | undefined {
  if (tool !== RESULT_TOOL || typeof input["number"] !== "string") return undefined;
  const match = CHILD_NUMBER.exec(input["number"]);
  return match === null ? undefined : Number(match[1]);
}

/** Czy wywołanie AgentResult dotyczy agenta magazynu Code CLI, a nie rdzenia natywnego. */
function isChildCall(tool: string, input: Record<string, unknown>): boolean {
  return childNumber(tool, input) !== undefined;
}

/** Bez oczekiwania; `undefined` dla agentów natywnych. */
function childResult(tool: string, input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> | undefined {
  const number = childNumber(tool, input);
  if (number === undefined) return undefined;
  return runResultTool({ number, wait_s: 0, full: input["full"] === true }, context);
}

/** Czeka na koniec pracy agenta narzędzia Agent i zwraca jego wynik w kształcie AgentResult. */
async function followChild(number: number, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  await followToEnd(runtime, runtime.store.load(number, context.clock.now()), "agent", context, context.signal);
  return runResultTool({ number, wait_s: 0 }, context);
}

export { LABEL as CHILD_LABEL, childResult, childrenSection, followChild, isChildCall, withChildAgents };
