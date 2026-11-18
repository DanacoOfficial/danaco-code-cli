// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia AgentSend. Odpowiada za dopisanie wiadomości do skrzynki agenta (dostarczenie
// przy najbliższym kroku żywego procesu) albo wznowienie zakończonego agenta nowym procesem w tle.

import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { ToolError } from "../tool.ts";
import { MAIN_AGENT, agentDescription } from "./describe.ts";
import { NUMBER_PROPERTY, agentNumber, flatSchema, requirePermission, runtimeOf, textArgument } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { launchRunner } from "./runner.ts";
import { FILES, processAlive } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import type { AgentsSettings } from "./config.ts";
import { URIS, agentView } from "./views.ts";
import type { ResultLink } from "./views.ts";

// --- Wiadomość albo wznowienie ---
/**
 * Dopisuje wiadomość; martwy proces oznacza wznowienie nowym procesem w tle. Zwraca wpis i
 * flagę wznowienia.
 */
function deliver(runtime: AgentsRuntime, number: number, text: string, nowMs: number): { record: AgentRecord; resumed: boolean } {
  const { store } = runtime;
  const record = store.load(number, nowMs);
  if (record.state === "error" && !record.cliSessionCreated)
    throw new ToolError("conflict", "Agent #" + String(number) + " did not start working (" + (record.error || "error") + "); start a new one.", "Call AgentStart with the task again.");
  store.appendMessage(number, MAIN_AGENT, text, nowMs);
  if (processAlive(record.runnerPid)) return { record: store.load(number, nowMs), resumed: false };
  store.removeMarker(number, FILES.stopMarker);
  store.removeMarker(number, FILES.notifiedMarker);
  const resumed: AgentRecord = { ...record, state: "starting", endedAt: null, error: "", resumes: record.resumes + 1 };
  store.save(resumed);
  let pid: number;
  try {
    pid = launchRunner(store.agentDir(number), runtime.env);
  } catch (failure) {
    throw new ToolError("internal", "Resuming the background process failed (" + (failure instanceof Error ? failure.message : String(failure)) + ").");
  }
  const current = store.peek(number) ?? resumed;
  store.save({ ...current, runnerPid: pid });
  return { record: store.load(number, nowMs), resumed: true };
}

/** Odnośniki wyniku: stan agenta, a przy wznowieniu także poprzedni wynik (gdy plik istnieje). */
function sendLinks(runtime: AgentsRuntime, number: number, resumed: boolean): ResultLink[] {
  const links: ResultLink[] = [{ uri: URIS.status(number), description: "agent state", mime: "text/markdown", name: "agent " + String(number) + " — state" }];
  if (resumed && runtime.store.hasResultFile(number)) links.push({ uri: URIS.result(number), description: "previous agent result", mime: "text/plain", name: "agent " + String(number) + " — result" });
  return links;
}

/** Wykonanie `AgentSend`. */
async function runSend(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const { settings, store } = runtime;
  const number = agentNumber(input, settings);
  const text = textArgument(input, "text", true, 1, settings.MESSAGE_MAX_CHARS);
  store.load(number, context.clock.now());
  await requirePermission(context, "AgentSend", "write", input, store.agentDir(number));
  const { record, resumed } = deliver(runtime, number, text, context.clock.now());
  const nowMs = context.clock.now();
  const body = agentDescription(record, store, settings, nowMs, { withResult: false, message: text, messageFrom: MAIN_AGENT }) + "\n" +
    (resumed ? "The finished agent was resumed (--resume) with this message." : "The message will reach the running agent at its nearest step.");
  return { view: agentView(record, settings, nowMs), data: { agent: record, resumed, links: sendLinks(runtime, number, resumed) }, text: body };
}

// --- Definicja narzędzia ---
/** Definicja `AgentSend`. */
function agentSendTool(settings: AgentsSettings): ToolDefinition {
  return {
    name: "AgentSend",
    title: "Message to background agent",
    description: "Sends a message to a background agent of this session: a running one receives it at its nearest step, a finished one is resumed.\n\n# Instructions\n- Use it for a decision the agent asks for, a correction of the task or the next stage of the same work.\n- Resuming a finished agent works in the same Code CLI session (`--resume`) and keeps its context.\n- The result contains the agent state and the information whether the message waits for a step or resumed the agent.\n\nDo NOT use it for new, independent work; `AgentStart` serves that.\n\nExample: number 3, text \"Apply variant B and finish with a report.\"",
    inputSchema: flatSchema({
      number: NUMBER_PROPERTY,
      text: { type: "string", minLength: 1, maxLength: settings.MESSAGE_MAX_CHARS, description: "Message content for the agent. Default: none (required)." },
    }, ["number", "text"]),
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: runSend,
  };
}

export { agentSendTool, deliver, runSend, sendLinks };
