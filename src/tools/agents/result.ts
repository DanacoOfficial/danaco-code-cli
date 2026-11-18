// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia AgentResult. Odpowiada za odczyt stanu i wyniku agenta sesji z oczekiwaniem
// na koniec tury (postęp przez `emit`), wynik skrócony albo pełny, dane strukturalne oraz
// odnośniki do pliku wyniku, stanu i katalogu agenta.

import { sleep } from "../../shared/index.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { agentDescription, resultClock } from "./describe.ts";
import { NUMBER_PROPERTY, agentNumber, booleanArgument, flatSchema, numberArgument, runtimeOf } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { WORKING_STATES, duration, truncate } from "./store.ts";
import type { AgentRecord, AgentState } from "./store.ts";
import type { AgentsSettings } from "./config.ts";
import { URIS, directoryLink, resultView, waitProgress } from "./views.ts";
import type { ResultLink } from "./views.ts";

// --- Dane strukturalne wyniku ---
/** Wynik strukturalny `AgentResult`, zgodny z `RESULT_OUTPUT_SCHEMA` pierwowzoru. */
interface AgentResultData {
  number: number;
  state: AgentState;
  type: string;
  model: string;
  description: string;
  duration: string;
  costUsd: number;
  resultPath: string | null;
  message: string;
  links: ResultLink[];
}

/** Buduje dane strukturalne z wpisu i tekstu wyniku. */
function resultData(record: AgentRecord, text: string, runtime: AgentsRuntime, nowMs: number): AgentResultData {
  const { store, settings } = runtime;
  return {
    number: record.number, state: record.state, type: record.type, model: settings.MODEL_LABEL, description: record.description,
    duration: duration(record, nowMs), costUsd: record.totalCostUsd,
    resultPath: store.hasResultFile(record.number) ? store.resultPath(record.number) : null, message: text, links: resultLinks(record, runtime),
  };
}

/** Odnośniki wyniku: pełny `wynik.txt` (gdy istnieje), stan agenta, przy błędzie katalog agenta. */
function resultLinks(record: AgentRecord, runtime: AgentsRuntime): ResultLink[] {
  const links: ResultLink[] = [];
  if (runtime.store.hasResultFile(record.number)) links.push({ uri: URIS.result(record.number), description: "full wynik.txt", mime: "text/plain", name: "agent-" + String(record.number) + "-result" });
  links.push({ uri: URIS.status(record.number), description: "state of agent " + String(record.number), mime: "text/markdown", name: "agent-" + String(record.number) + "-status" });
  if (record.state === "error") links.push(directoryLink(runtime.store, record.number, "agent directory: logs", "agent-" + String(record.number) + "-dir"));
  return links;
}

// --- Oczekiwanie na koniec tury ---
/**
 * Opis postępu: `agent N (typ) · stan · hh:mm:ss · ostatni krok: …`; wpis agenta jest
 * odświeżany nie częściej niż co RESULT_REFRESH_S.
 */
function progressMessage(runtime: AgentsRuntime, number: number, context: ToolContext): () => string {
  const { store, settings } = runtime;
  let cachedAt: number | null = null;
  let cached: AgentRecord | null = null;
  return () => {
    const now = context.clock.monotonicNow();
    if (cachedAt === null || now - cachedAt >= settings.RESULT_REFRESH_S * 1000) {
      cached = store.peek(number);
      cachedAt = now;
    }
    const clock = cached === null ? "-" : resultClock(duration(cached, context.clock.now()));
    const step = truncate(cached?.lastStep ?? "", settings.RESULT_STEP_MAX) || "-";
    return "agent " + String(number) + " (" + (cached?.type || "-") + ") · " + (cached?.state ?? "-") + " · " + clock + " · last step: " + step;
  };
}

/** Czeka do `waitS` s na koniec tury agenta, emitując postęp; zwraca aktualny wpis. */
async function waitForTurn(runtime: AgentsRuntime, number: number, waitS: number, context: ToolContext): Promise<AgentRecord> {
  const { store, settings } = runtime;
  let record = store.load(number, context.clock.now());
  if (waitS <= 0) return record;
  const message = progressMessage(runtime, number, context);
  const begin = context.clock.monotonicNow();
  const deadline = begin + waitS * 1000;
  while ((WORKING_STATES.includes(record.state) || store.hasPendingMessage(number)) && context.clock.monotonicNow() < deadline) {
    context.emit(waitProgress((context.clock.monotonicNow() - begin) / 1000, waitS, message()));
    await sleep(Math.min(settings.RESULT_POLL_MS, deadline - context.clock.monotonicNow()), context.clock, context.signal);
    record = store.load(number, context.clock.now());
  }
  return record;
}

// --- Wykonanie ---
/** Wynik wewnętrzny `AgentResult` używany też przez tryb FOLLOW narzędzia AgentStart. */
interface ResultOutcome {
  record: AgentRecord;
  text: string;
  data: AgentResultData;
}

/** Wykonanie `AgentResult`; `waitCap` pozwala trybowi FOLLOW czekać dłużej niż reguła 3 s. */
async function runResult(runtime: AgentsRuntime, input: Record<string, unknown>, context: ToolContext, waitCap?: number): Promise<ResultOutcome> {
  const { store, settings } = runtime;
  const number = agentNumber(input, settings);
  const waitS = Math.min(numberArgument(input, "wait_s", 0, 0, settings.RESULT_WAIT_MAX_S), waitCap ?? settings.WAIT_MAX_S);
  const full = booleanArgument(input, "full", false) === true;
  const record = await waitForTurn(runtime, number, waitS, context);
  const nowMs = context.clock.now();
  const text = agentDescription(record, store, settings, nowMs, { withResult: true, full });
  return { record, text, data: resultData(record, text, runtime, nowMs) };
}

/** Wykonanie narzędzia `AgentResult`. */
async function runResultTool(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const outcome = await runResult(runtime, input, context);
  return { view: resultView(outcome.record, runtime.settings, context.clock.now(), outcome.data.resultPath), data: outcome.data, text: outcome.text };
}

// --- Definicja narzędzia ---
/** Definicja `AgentResult`. */
function agentResultTool(settings: AgentsSettings): ToolDefinition {
  return {
    name: "AgentResult",
    title: "Background agent result",
    description: "Returns the state and result of a background agent of this session; the result is truncated to " + String(settings.RESULT_MAX_LINES) + " lines and " + String(settings.RESULT_MAX_CHARS) + " characters, the full one is in a file.\n\n# Instructions\n- Use it after the event \"[danaco-agent] #N\" or before a decision that depends on the agent result.\n- `wait_s` waits for the end of the current agent turn, at most " + String(settings.WAIT_MAX_S) + " s (a larger value is shortened to " + String(settings.WAIT_MAX_S) + " s).\n- `full` equal to true returns the result up to the tool result limit; the whole is in the file from the `resultPath` field.\n\nDo NOT poll in a loop; the event about the end of the turn arrives by itself. Do NOT use it for the agent list; `AgentList` serves that.\n\nExamples: number 3; number 3, wait_s 3.",
    inputSchema: flatSchema({
      number: NUMBER_PROPERTY,
      wait_s: { type: "integer", minimum: 0, maximum: settings.WAIT_MAX_S, default: 0, description: "Longest wait for the end of the current agent turn (s), at most " + String(settings.WAIT_MAX_S) + ". Default: 0." },
      full: { type: "boolean", default: false, description: "Returns the result up to the tool result limit instead of the truncated one. Default: false." },
    }, ["number"]),
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: runResultTool,
  };
}

export { agentResultTool, progressMessage, resultData, resultLinks, runResult, runResultTool, waitForTurn };
export type { AgentResultData, ResultOutcome };
