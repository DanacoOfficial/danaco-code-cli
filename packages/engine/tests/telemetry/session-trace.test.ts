// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/session-trace.test.ts
// Responsibility:   Testy śladu sesji: drzewo spanów sesji, tur, narzędzi, agentów i żądań do modelu, wspólny identyfikator śladu, korelacja zdarzeń oraz pominięcie pracy przy wyłączonym lub niewylosowanym śladzie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { EnvelopedEvent } from "@danaco-code-cli/engine/core/event.ts";
import { SessionTrace } from "@danaco-code-cli/engine/telemetry/session-trace.ts";
import { Tracer } from "@danaco-code-cli/engine/telemetry/tracer.ts";

function clock(start = 10_000): { now: () => number; advance: (ms: number) => void } {
  let value = start;
  return { now: () => value, advance: (ms) => void (value += ms) };
}

function event(partial: Partial<EnvelopedEvent> & { type: string }): EnvelopedEvent {
  return { seq: 1, logicalTs: 1, wallTs: 10_000, sessionId: "session-1", payload: {}, ...partial };
}

test("session, turn, tool, agent and request spans share one trace and form a tree", () => {
  const time = clock();
  const tracer = new Tracer({ now: time.now });
  const trace = new SessionTrace({ tracer, now: time.now });
  trace.begin({ "service.mode": "test" });
  trace.event(event({ type: "usage.settled", correlationId: "corr-1", requestId: "req-1" }));
  time.advance(40);
  trace.tool({ tool: "Read", queuedMs: 1, runMs: 30, totalMs: 31 });
  trace.tool({ tool: "Agent", runMs: 200, totalMs: 200, error: true });
  trace.http({ method: "post", host: "api.example.test", path: "/v1/messages", status: 200, durationMs: 120, attempt: 0, outcome: "ok" });
  time.advance(500);
  trace.endTurn(540);
  trace.end();
  const spans = tracer.flush();
  const byName = (name: string) => spans.find((span) => span.name === name);
  const session = byName("session");
  const turn = byName("turn");
  const read = byName("tool Read");
  const agent = byName("agent Agent");
  const http = byName("http POST");
  expect(spans).toHaveLength(5);
  expect(new Set(spans.map((span) => span.context.traceId)).size).toBe(1);
  expect(session?.parentSpanId).toBeUndefined();
  expect(turn?.parentSpanId).toBe(session?.context.spanId);
  for (const child of [read, agent, http]) expect(child?.parentSpanId).toBe(turn?.context.spanId);
  expect(session?.attributes).toMatchObject({ "service.mode": "test", "session.id": "session-1" });
  expect(read?.attributes).toMatchObject({ "tool.name": "Read", "tool.run_ms": 30, "correlation.id": "corr-1", "request.id": "req-1" });
  expect(agent?.attributes).toMatchObject({ "agent.invocation": true, "tool.error": true });
  expect(agent?.status.code).toBe("error");
  expect(read?.status.code).toBe("ok");
  expect(http?.kind).toBe("client");
  expect(http?.attributes).toMatchObject({ "http.request.method": "POST", "http.response.status_code": 200, "server.address": "api.example.test" });
  expect((turn?.endUnixMs ?? 0) - (turn?.startUnixMs ?? 0)).toBe(540);
});

test("agent events are attached to the current turn and the next turn starts afresh", () => {
  const time = clock();
  const tracer = new Tracer({ now: time.now });
  const trace = new SessionTrace({ tracer, now: time.now });
  trace.begin();
  trace.event(event({ type: "sub-1.finished", seq: 7 }));
  trace.event(event({ type: "message", actor: "agent", seq: 8 }));
  trace.event(event({ type: "plain", seq: 9 }));
  trace.endTurn(5);
  const first = tracer.flush();
  expect(first).toHaveLength(1);
  expect(first[0]?.events.map((item) => item.name)).toEqual(["sub-1.finished", "message"]);
  const firstTurn = first[0]?.context.spanId;
  trace.tool({ tool: "Read", totalMs: 1 });
  trace.endTurn(2);
  const second = tracer.flush();
  const secondTurn = second.find((span) => span.name === "turn");
  expect(secondTurn?.context.spanId).not.toBe(firstTurn);
  expect(secondTurn?.events).toHaveLength(0);
  expect(second.find((span) => span.name === "tool Read")?.parentSpanId).toBe(secondTurn?.context.spanId);
});

test("a failed turn is exported with an error status and the open turn is closed with the session", () => {
  const time = clock();
  const tracer = new Tracer({ now: time.now });
  const trace = new SessionTrace({ tracer, now: time.now });
  trace.begin();
  trace.endTurn(3, true);
  trace.tool({ tool: "Bash", totalMs: 4 });
  time.advance(9);
  trace.end();
  trace.end();
  const spans = tracer.flush();
  expect(spans.filter((span) => span.name === "turn").map((span) => span.status.code)).toEqual(["error", "ok"]);
  expect(spans.filter((span) => span.name === "session")).toHaveLength(1);
});

test("current exposes the innermost active span for log correlation", () => {
  const tracer = new Tracer({});
  const trace = new SessionTrace({ tracer });
  expect(trace.current()).toBeUndefined();
  trace.begin();
  const root = trace.current();
  expect(root?.traceId).toHaveLength(32);
  trace.tool({ tool: "Read", totalMs: 1 });
  const inTurn = trace.current();
  expect(inTurn?.traceId).toBe(root?.traceId);
  expect(inTurn?.spanId).not.toBe(root?.spanId);
  trace.endTurn(1);
  expect(trace.current()?.spanId).toBe(root?.spanId);
});

test("a disabled tracer or an unsampled session records nothing", () => {
  const disabled = new Tracer({ enabled: false });
  const off = new SessionTrace({ tracer: disabled });
  off.begin();
  off.tool({ tool: "Read", totalMs: 1 });
  off.http({ method: "get", host: "h", path: "/", durationMs: 1, attempt: 0, outcome: "ok" });
  off.endTurn(1);
  off.end();
  expect(off.active).toBe(false);
  expect(disabled.flush()).toHaveLength(0);
  const unsampled = new Tracer({ sampleRatio: 0 });
  const skipped = new SessionTrace({ tracer: unsampled });
  skipped.begin();
  skipped.tool({ tool: "Read", totalMs: 1 });
  skipped.end();
  expect(skipped.active).toBe(false);
  expect(unsampled.flush()).toHaveLength(0);
});

test("the number of events attached to one turn is bounded", () => {
  const tracer = new Tracer({});
  const trace = new SessionTrace({ tracer, maxTurnEvents: 2 });
  trace.begin();
  for (let index = 0; index < 5; index += 1) trace.event(event({ type: "agent.step", seq: index }));
  trace.endTurn(1);
  expect(tracer.flush().find((span) => span.name === "turn")?.events).toHaveLength(2);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
