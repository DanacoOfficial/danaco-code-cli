// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// AgentList i AgentResult obejmują agentów magazynu Code CLI (numery `sub-N`).

import type { EnvSource } from "../../../config/index.ts";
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

/** Bez oczekiwania; `undefined` dla agentów natywnych. */
function childResult(tool: string, input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> | undefined {
  if (tool !== RESULT_TOOL || typeof input["number"] !== "string") return undefined;
  const match = CHILD_NUMBER.exec(input["number"]);
  if (match === null) return undefined;
  return runResultTool({ number: Number(match[1]), wait_s: 0, full: input["full"] === true }, context);
}

export { childResult, childrenSection, withChildAgents };
