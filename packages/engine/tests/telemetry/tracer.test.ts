// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/tracer.test.ts
// Responsibility:   Testy tracera: cykl życia span z atrybutami i statusem, pomijanie przy wyłączeniu i poza próbkowaniem oraz ograniczenie długości kolejki eksportu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { Tracer } from "@danaco-code-cli/engine/telemetry/tracer.ts";
import type { RandomBytes } from "@danaco-code-cli/engine/telemetry/trace.ts";

function fixedBytes(): RandomBytes {
  return (length) => new Uint8Array(length).fill(1);
}

test("sampled span records attributes, status and timing", () => {
  let clock = 5;
  const tracer = new Tracer({ enabled: true, sampleRatio: 1, random: fixedBytes(), rand01: () => 0, now: () => clock });
  const span = tracer.startSpan("op", { kind: "client", attributes: { a: 1 } });
  span.setAttribute("b", 2);
  span.addEvent("mark");
  span.setStatus("ok");
  clock = 12;
  span.end();
  const flushed = tracer.flush();
  expect(flushed).toHaveLength(1);
  expect(flushed[0]?.name).toBe("op");
  expect(flushed[0]?.attributes).toEqual({ a: 1, b: 2 });
  expect(flushed[0]?.status.code).toBe("ok");
  expect(flushed[0]?.startUnixMs).toBe(5);
  expect(flushed[0]?.endUnixMs).toBe(12);
  expect(flushed[0]?.events[0]?.name).toBe("mark");
});

test("disabled tracer and out-of-sample draws produce no spans", () => {
  const disabled = new Tracer({ enabled: false });
  disabled.startSpan("x").end();
  expect(disabled.flush()).toHaveLength(0);

  const unsampled = new Tracer({ enabled: true, sampleRatio: 0.5, rand01: () => 0.9 });
  unsampled.startSpan("y").end();
  expect(unsampled.flush()).toHaveLength(0);
});

test("child span inherits the parent trace id", () => {
  const tracer = new Tracer({ enabled: true, sampleRatio: 1, random: fixedBytes(), rand01: () => 0 });
  const parent = tracer.startSpan("parent");
  const child = tracer.startSpan("child", { parent: parent.context });
  expect(child.context.traceId).toBe(parent.context.traceId);
});

test("queue length is bounded by max queue", () => {
  const tracer = new Tracer({ enabled: true, sampleRatio: 1, maxQueue: 2, random: fixedBytes(), rand01: () => 0 });
  for (let index = 0; index < 5; index++) tracer.startSpan(`s${index}`).end();
  expect(tracer.pending).toBe(2);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
