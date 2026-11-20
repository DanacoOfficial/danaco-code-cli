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
  dropOldestRounds,
  liveTokens,
  messageTokens,
  promptTooLongGap,
  roundGroups,
  usageTokens,
} from "../../src/core/compaction.ts";
import type { ConversationMessage, MessageLike, ThrashState } from "../../src/core/compaction.ts";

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

function said(role: "user" | "assistant", text: string): MessageLike {
  return { role, content: text };
}

test("the live context is the usage of the last reply plus an estimate of the messages added after it", () => {
  const history = [said("user", "a".repeat(40)), said("assistant", "b".repeat(8)), { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "c".repeat(9) }, { type: "image", source: {} }] }];
  expect(usageTokens({ input_tokens: 100, output_tokens: 7, cache_read_input_tokens: 20, cache_creation_input_tokens: null })).toBe(127);
  expect(messageTokens(history[2]!)).toBe(3 + 2000);
  expect(liveTokens(history, { tokens: 5000, index: 1 })).toBe(5000 + 2003);
  expect(liveTokens(history, undefined)).toBe(10 + 2 + 2003);
  expect(liveTokens(history, { tokens: 5000, index: 7 })).toBe(10 + 2 + 2003);
  expect(compactBoundary("auto", 900, { messagesSummarized: 3, postTokens: 120, durationMs: 15 }, "u", "t").compactMetadata).toEqual({ trigger: "auto", preTokens: 900, userContext: undefined, messagesSummarized: 3, postTokens: 120, durationMs: 15 });
});

test("an assistant reply opens a round group and the oldest groups are dropped to cover the prompt-too-long gap", () => {
  const history = [said("user", "u".repeat(40)), said("assistant", "a1"), said("user", "v".repeat(40)), said("assistant", "a2"), said("user", "w".repeat(40))];
  const marker = said("user", "[earlier conversation truncated for compaction retry]");
  expect(roundGroups(history).map((group) => group.length)).toEqual([1, 2, 2]);
  expect(promptTooLongGap("400 prompt is too long: 210000 tokens > 200000 maximum")).toBe(10000);
  expect(promptTooLongGap("prompt is too long")).toBeUndefined();
  expect(dropOldestRounds(history, 5, marker)).toEqual([marker, ...history.slice(1)]);
  expect(dropOldestRounds([marker, ...history.slice(1)], 5, marker)).toEqual([marker, ...history.slice(3)]);
  expect(dropOldestRounds(history, 1_000_000, marker)).toEqual([marker, ...history.slice(3)]);
  expect(dropOldestRounds(history, undefined, marker)).toEqual([marker, ...history.slice(1)]);
  expect(dropOldestRounds(history.slice(0, 1), 5, marker)).toBeNull();
});
