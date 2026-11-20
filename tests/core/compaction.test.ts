// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy kompaktacji: granica kompaktacji, klasyfikacja wiadomości, wyłącznik zapętlenia,
// mikrokompaktacja wyników narzędzi i decyzja o kompaktacji.

import { expect, test } from "bun:test";
import { resolveCoreConfig } from "../../src/core/keys.ts";
import { thresholdsFor } from "../../src/core/context-window.ts";
import {
  CLEARED_PLACEHOLDER,
  PERSISTED_PREFIX,
  DEFAULT_IMAGE_TOKENS,
  preservedLines,
  afterCompaction,
  applyMicrocompact,
  classifyMessage,
  compactBoundary,
  compactionPlan,
  contextCompactedEvent,
  isCompactBoundary,
  microcompact,
  nextTurn,
  planMicrocompact,
  shouldCompact,
  thrashMessage,
  thrashStep,
  toolUseIds,
  RECENT_VERBATIM_NOTE,
  HEAD_TRUNCATED_NOTE,
  compactionSummaryText,
  isUserTurnStart,
  recentTurnStart,
  truncateToTokens,
  selectRestoredFiles,
  restoredFilesText,
} from "../../src/core/compaction.ts";
import type { ConversationMessage, ThrashState, ReadFileEntry, TurnMessage } from "../../src/core/compaction.ts";

const config = resolveCoreConfig({});

function assistant(id: string, toolIds: string[]): ConversationMessage {
  return { type: "assistant", message: { id, content: toolIds.map((toolId) => ({ type: "tool_use" as const, id: toolId, name: "Read" })) } };
}

function result(toolId: string, text: string): ConversationMessage {
  return { type: "user", message: { content: [{ type: "tool_result", tool_use_id: toolId, content: text }] } };
}

test("the compaction boundary record carries metadata and includes the logical parent only when given", () => {
  const plain = compactBoundary("auto", 150000, { messagesSummarized: 42 }, "uuid-1", "2026-11-18T00:00:00.000Z");
  expect(plain.type).toBe("system");
  expect(plain.subtype).toBe("compact_boundary");
  expect(plain.content).toBe("Conversation compacted");
  expect(plain.compactMetadata).toEqual({ trigger: "auto", preTokens: 150000, userContext: undefined, messagesSummarized: 42 });
  expect("logicalParentUuid" in plain).toBe(false);
  const withParent = compactBoundary("manual", 10, { messagesSummarized: 1, logicalParentUuid: "p-1", userContext: "keep the plan" }, "uuid-2", "t");
  expect(withParent.logicalParentUuid).toBe("p-1");
  expect(withParent.compactMetadata.userContext).toBe("keep the plan");
  expect(isCompactBoundary(withParent)).toBe(true);
  expect(isCompactBoundary({ type: "system", subtype: "local_command" })).toBe(false);
  expect(isCompactBoundary(undefined)).toBe(false);
});

test("messages are classified as block, result, delivery or boundary according to their role", () => {
  expect(classifyMessage(assistant("batch-1", ["t1"]), "batch-1")).toBe("block");
  expect(classifyMessage(assistant("batch-1", ["t1"]), "batch-2")).toBe("boundary");
  expect(classifyMessage(assistant("batch-1", []), undefined)).toBe("boundary");
  expect(classifyMessage(result("t1", "out"), undefined)).toBe("result");
  expect(classifyMessage({ type: "user", message: { content: "hello" } }, undefined)).toBe("delivery");
  expect(classifyMessage({ type: "user", message: { content: "hello" } }, undefined, () => false)).toBe("boundary");
  expect(classifyMessage({ type: "system", subtype: "compact_boundary" }, undefined)).toBe("boundary");
  expect(classifyMessage({ type: "system", subtype: "local_command" }, undefined)).toBe("boundary");
  expect(classifyMessage({ type: "system", subtype: "api_error" }, undefined)).toBe("delivery");
  expect(classifyMessage({ type: "progress" }, undefined)).toBe("delivery");
});

test("thrash detection trips exactly when rapid refills reach the configured count", () => {
  const first = thrashStep(undefined, config);
  expect(first).toEqual({ action: "proceed", consecutiveRapidRefills: 0 });
  let state: ThrashState = afterCompaction("turn-1", first.consecutiveRapidRefills);
  const second = thrashStep(state, config);
  expect(second.consecutiveRapidRefills).toBe(1);
  state = afterCompaction("turn-2", second.consecutiveRapidRefills);
  const third = thrashStep(state, config);
  expect(third).toEqual({ action: "proceed", consecutiveRapidRefills: 2 });
  state = afterCompaction("turn-3", third.consecutiveRapidRefills);
  const fourth = thrashStep(state, config);
  expect(fourth).toEqual({ action: "trip", consecutiveRapidRefills: 3 });
  expect(thrashMessage(config)).toContain("within 3 turns of the previous compact, 3 times in a row");
});

test("enough turns between compactions reset the rapid refill counter", () => {
  let state = afterCompaction("turn-1", 2);
  for (let turn = 0; turn < config.thrashTurns; turn++) state = nextTurn(state);
  expect(state.turnCounter).toBe(3);
  expect(thrashStep(state, config)).toEqual({ action: "proceed", consecutiveRapidRefills: 0 });
  expect(thrashStep({ ...state, compacted: false, turnCounter: 0 }, config).consecutiveRapidRefills).toBe(0);
});

test("microcompaction keeps the most recent tool results and clears older ones once the saving reaches the threshold", () => {
  const big = "x".repeat(4000);
  const messages = [assistant("a1", ["t1", "t2"]), result("t1", big), result("t2", big), assistant("a2", ["t3"]), result("t3", big)];
  expect(toolUseIds(messages)).toEqual(["t1", "t2", "t3"]);
  const plan = planMicrocompact(messages, { keepRecent: 1, minSavedTokens: 1500 });
  expect(plan).not.toBeNull();
  expect([...plan!.clearedIds]).toEqual(["t1", "t2"]);
  expect([...plan!.keptIds]).toEqual(["t3"]);
  expect(plan!.tokensSaved).toBe(2000);
  const applied = applyMicrocompact(messages, plan!.clearedIds, new Map([["t2", `${PERSISTED_PREFIX}/tmp/t2.txt`]]));
  const content1 = (applied[1]!.message!.content as readonly { content: string }[])[0]!.content;
  const content2 = (applied[2]!.message!.content as readonly { content: string }[])[0]!.content;
  expect(content1).toBe(CLEARED_PLACEHOLDER);
  expect(content2).toBe(`${PERSISTED_PREFIX}/tmp/t2.txt`);
  expect(applied[4]).toBe(messages[4]);
  expect(applied[0]).toBe(messages[0]);
});

test("microcompaction returns null for an empty history, no older candidates, cleared results or a saving below the threshold", () => {
  expect(planMicrocompact([], { keepRecent: 2, minSavedTokens: 1 })).toBeNull();
  const single = [assistant("a1", ["t1"]), result("t1", "x".repeat(400))];
  expect(planMicrocompact(single, { keepRecent: 1, minSavedTokens: 1 })).toBeNull();
  const cleared = [assistant("a1", ["t1", "t2"]), result("t1", CLEARED_PLACEHOLDER), result("t2", "fresh")];
  expect(planMicrocompact(cleared, { keepRecent: 1, minSavedTokens: 1 })).toBeNull();
  const small = [assistant("a1", ["t1", "t2"]), result("t1", "tiny"), result("t2", "fresh")];
  expect(planMicrocompact(small, { keepRecent: 1, minSavedTokens: 100 })).toBeNull();
  expect(microcompact(small, { keepRecent: 1, minSavedTokens: 100 })).toBeNull();
});

test("media results are cleared and counted at the image token rate unless they also carry preserved markers", () => {
  const withImage: ConversationMessage = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "shot" }, { type: "image" }] }] } };
  const marked: ConversationMessage = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "KEEP-ME" }, { type: "image" }] }] } };
  const messages = [assistant("a1", ["t1", "t2"]), withImage, marked, assistant("a2", ["t3"]), result("t3", "y")];
  const plan = planMicrocompact(messages, { keepRecent: 1, minSavedTokens: 2000, preservedMarkers: ["KEEP-ME"] });
  expect([...plan!.clearedIds]).toEqual(["t1"]);
  expect(plan!.tokensSaved).toBe(DEFAULT_IMAGE_TOKENS + 1);
  const applied = applyMicrocompact(messages, plan!.clearedIds, new Map([["t1", `${PERSISTED_PREFIX}/x`]]));
  expect((applied[1]!.message!.content as readonly { content: string }[])[0]!.content).toBe(CLEARED_PLACEHOLDER);
  expect(applyMicrocompact(messages, new Set()).length).toBe(messages.length);
});

test("preserved markers found in a cleared text result are kept as leading lines before the replacement", () => {
  const textOnly: ConversationMessage = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "head MARK tail" }] }] } };
  const applied = applyMicrocompact([textOnly], new Set(["t2"]), new Map(), ["MARK"]);
  expect((applied[0]!.message!.content as readonly { content: string }[])[0]!.content).toBe(`MARK\n${CLEARED_PLACEHOLDER}`);
  const plain = applyMicrocompact([textOnly], new Set(["t2"]));
  expect((plain[0]!.message!.content as readonly { content: string }[])[0]!.content).toBe(CLEARED_PLACEHOLDER);
  expect(preservedLines("a MARK b", ["MARK", "OTHER"])).toEqual(["MARK"]);
});

test("only tools accepted by the compactable filter count toward kept and cleared results", () => {
  const messages = [assistant("a1", ["t1", "t2"]), result("t1", "x".repeat(400)), result("t2", "x".repeat(400))];
  expect(toolUseIds(messages, (_name, id) => id !== "t2")).toEqual(["t1"]);
  expect(planMicrocompact(messages, { keepRecent: 1, minSavedTokens: 1, isCompactable: (_name, id) => id !== "t2" })).toBeNull();
  const padded = [{ type: "user", message: { content: [{ type: "tool_result" as const, tool_use_id: "t1", content: `  ${CLEARED_PLACEHOLDER}  ` }] } }, result("t2", "z")];
  expect(planMicrocompact([assistant("a1", ["t1", "t2"]), ...padded], { keepRecent: 1, minSavedTokens: 0 })).toBeNull();
});

test("a custom token estimator drives the saving computed by the plan", () => {
  const messages = [assistant("a1", ["t1", "t2"]), result("t1", "a"), result("t2", "b")];
  const plan = planMicrocompact(messages, { keepRecent: 1, minSavedTokens: 10, estimateTokens: () => 25 });
  expect(plan!.tokensSaved).toBe(25);
  const withResult = microcompact(messages, { keepRecent: 1, minSavedTokens: 10, estimateTokens: () => 25 });
  expect(withResult!.messages.length).toBe(3);
  expect([...withResult!.clearedIds]).toEqual(["t1"]);
});

test("the compaction decision follows the window thresholds and respects the disabled and minimum-window guards", () => {
  const thresholds = thresholdsFor(200000, 32000, config);
  expect(compactionPlan(1000, thresholds).decision).toBe("none");
  expect(compactionPlan(thresholds.warnAt, thresholds).decision).toBe("warn");
  expect(compactionPlan(thresholds.compactAt, thresholds).decision).toBe("compact");
  expect(compactionPlan(thresholds.blockedAt, thresholds).decision).toBe("block");
  expect(shouldCompact(thresholds.compactAt - 10, thresholds)).toBe(false);
  expect(shouldCompact(thresholds.compactAt - 10, thresholds, { pendingTokens: 10 })).toBe(true);
  expect(shouldCompact(thresholds.compactAt, thresholds, { forceWindowAtLeast: 1000000 })).toBe(false);
  expect(compactionPlan(thresholds.compactAt, thresholds, { forceWindowAtLeast: 1000000 }).decision).toBe("warn");
  const disabled = thresholdsFor(200000, 32000, resolveCoreConfig({ DANACO_CONTEXT_AUTO_COMPACT_ENABLED: "off" }));
  expect(shouldCompact(disabled.compactAt + 1, disabled)).toBe(false);
  expect(compactionPlan(disabled.blockedAt, disabled).decision).toBe("block");
  expect(compactionPlan(disabled.effective - config.warnGapTokens, disabled).decision).toBe("warn");
});

test("the context.compacted event is built for the session with a system actor and optional correlation", () => {
  const payload = { trigger: "auto" as const, preTokens: 180000, postTokens: 20000, messagesSummarized: 30, summaryId: "sum-1" };
  const event = contextCompactedEvent("session-1", payload);
  expect(event.type).toBe("context.compacted");
  expect(event.sessionId).toBe("session-1");
  expect(event.actor).toBe("system");
  expect(event.payload).toEqual(payload);
  expect("correlationId" in event).toBe(false);
  expect(contextCompactedEvent("session-1", payload, "corr-9").correlationId).toBe("corr-9");
});

test("the summary text appends a continuation note by default and a verbatim note when recent turns are kept", () => {
  const plain = compactionSummaryText("did X then Y");
  expect(plain.startsWith("Summary of the earlier conversation:\n\ndid X then Y")).toBe(true);
  expect(plain.endsWith("Continue the work from where it stopped.")).toBe(true);
  const kept = compactionSummaryText("did X then Y", { keptRecentTurns: true });
  expect(kept.endsWith(RECENT_VERBATIM_NOTE)).toBe(true);
  expect(kept.includes("Continue the work from where it stopped.")).toBe(false);
  const truncated = compactionSummaryText("s", { headTruncated: true, transcriptPath: "/t/history.json" });
  expect(truncated.includes(HEAD_TRUNCATED_NOTE)).toBe(true);
  expect(truncated.includes("/t/history.json")).toBe(true);
});

test("turn-start detection skips tool-result continuations and recentTurnStart splits off the last turns", () => {
  const history: TurnMessage[] = [
    { role: "user", content: "task one" },
    { role: "assistant", content: [{ type: "tool_use" }] },
    { role: "user", content: [{ type: "tool_result" }] },
    { role: "assistant", content: "done one" },
    { role: "user", content: "task two" },
    { role: "assistant", content: "done two" },
  ];
  expect(isUserTurnStart(history[0]!)).toBe(true);
  expect(isUserTurnStart(history[2]!)).toBe(false);
  expect(isUserTurnStart(history[3]!)).toBe(false);
  expect(recentTurnStart(history, 1)).toBe(4);
  expect(recentTurnStart(history, 2)).toBe(0);
  expect(recentTurnStart(history, 5)).toBe(0);
  expect(recentTurnStart(history, 0)).toBe(history.length);
});

test("truncateToTokens trims content to the per-file token budget", () => {
  const estimate = (text: string): number => Math.ceil(text.length / 4);
  expect(truncateToTokens("abcd", 10, estimate)).toBe("abcd");
  expect(truncateToTokens("a".repeat(400), 10, estimate).length).toBeLessThanOrEqual(40);
  expect(truncateToTokens("abcd", 0, estimate)).toBe("");
});

test("selectRestoredFiles orders by recency and respects the file count and token budgets", () => {
  const entries: ReadFileEntry[] = [
    { path: "/a.ts", content: "a".repeat(100), readAt: 10 },
    { path: "/b.ts", content: "b".repeat(100), readAt: 30 },
    { path: "/c.ts", content: "c".repeat(100), readAt: 20 },
    { path: "/img.png", content: "x".repeat(100), readAt: 40, restorable: false },
  ];
  const picked = selectRestoredFiles(entries, { maxFiles: 2, estimateTokens: (t) => t.length });
  expect(picked.map((f) => f.path)).toEqual(["/b.ts", "/c.ts"]);
  const truncated = selectRestoredFiles(entries, { perFileTokens: 10, estimateTokens: (t) => t.length });
  expect(truncated[0]!.truncated).toBe(true);
  expect(truncated[0]!.content.length).toBeLessThanOrEqual(10);
  const budgeted = selectRestoredFiles(entries, { totalTokens: 100, estimateTokens: (t) => t.length });
  expect(budgeted.length).toBe(1);
});

test("restoredFilesText wraps each file and flags truncation; an empty list yields an empty string", () => {
  expect(restoredFilesText([])).toBe("");
  const text = restoredFilesText([{ path: "/a.ts", content: "body", tokens: 1, truncated: true }]);
  expect(text.includes('<file path="/a.ts" truncated="true">')).toBe(true);
  expect(text.includes("body")).toBe(true);
});
