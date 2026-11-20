// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy prymitywów trace: długość identyfikatorów, dziedziczenie traceId z rodzica, walidacja
// kontekstu oraz serializacja span.

import { expect, test } from "bun:test";
import { isValidSpanContext, newSpanContext, newSpanId, newTraceId, spanToJson } from "../../src/telemetry/trace.ts";
import type { RandomBytes, Span } from "../../src/telemetry/trace.ts";

function sequentialBytes(): RandomBytes {
  let value = 1;
  return (length) => Uint8Array.from({ length }, () => value++ & 0xff);
}

test("trace id is 32 hex chars and span id is 16", () => {
  expect(newTraceId(sequentialBytes())).toHaveLength(32);
  expect(newSpanId(sequentialBytes())).toHaveLength(16);
});

test("span context inherits the parent trace id when provided", () => {
  const context = newSpanContext(sequentialBytes(), "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  expect(context.traceId).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  expect(context.spanId).toHaveLength(16);
});

test("empty ids make a context invalid", () => {
  expect(isValidSpanContext({ traceId: "", spanId: "" })).toBe(false);
  expect(isValidSpanContext(newSpanContext(sequentialBytes()))).toBe(true);
});

test("spanToJson keeps identifiers and omits absent parent", () => {
  const span: Span = {
    name: "op",
    kind: "internal",
    context: { traceId: "t", spanId: "s" },
    startUnixMs: 10,
    endUnixMs: 20,
    attributes: { a: 1 },
    events: [],
    status: { code: "ok" },
  };
  const json = spanToJson(span);
  expect(json["traceId"]).toBe("t");
  expect(json["parentSpanId"]).toBeUndefined();
  expect(json["endUnixMs"]).toBe(20);
});
