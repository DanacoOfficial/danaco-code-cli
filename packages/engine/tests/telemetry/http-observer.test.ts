// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/http-observer.test.ts
// Responsibility:   Testy pomiaru żądań do modelu: obserwator transportu otrzymuje czas trwania, kod odpowiedzi i zużycie tokenów; metryki i spany powstają z obserwacji; brak obserwatora nie zmienia zachowania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { Transport, registerTransportObserver } from "@danaco-code-cli/sdk/transport.ts";
import type { AuthSource, RequestOptions, TransportObservation, TransportUsage } from "@danaco-code-cli/sdk/transport.ts";
import { HttpClientObserver, statusClass } from "@danaco-code-cli/engine/telemetry/http-observer.ts";
import { Meter } from "@danaco-code-cli/engine/telemetry/metrics.ts";
import { SessionTrace } from "@danaco-code-cli/engine/telemetry/session-trace.ts";
import { Tracer } from "@danaco-code-cli/engine/telemetry/tracer.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";

const keys = readSectorKeys({});
const post: RequestOptions = { method: "post", path: "/v1/messages?secret=1", body: "{}" };

function steppingClock(): Clock {
  let now = 1_000_000;
  return {
    now: () => (now += 7),
    monotonicNow: () => now,
    setTimeout(callback) {
      const timer = setTimeout(callback, 0);
      return () => clearTimeout(timer);
    },
  };
}

function auth(): AuthSource {
  return { usesTokenCache: false, path: async () => ({ kind: "token" as const, token: "T" }), invalidate() {} };
}

function responses(...items: Array<() => Response | Promise<Response>>): (url: string, init: RequestInit) => Promise<Response> {
  return async () => {
    const next = items.shift();
    if (!next) throw new Error("unexpected extra call");
    return next();
  };
}

function collect(): { requests: TransportObservation[]; usages: TransportUsage[]; stop: () => void } {
  const requests: TransportObservation[] = [];
  const usages: TransportUsage[] = [];
  const stop = registerTransportObserver({ request: (observation) => void requests.push(observation), usage: (usage) => void usages.push(usage) });
  return { requests, usages, stop };
}

test("every attempt is observed with duration, status and a path without query parameters", async () => {
  const seen = collect();
  try {
    const transport = new Transport({ baseUrl: "https://api.example.test",
      keys,
      auth: auth(),
      clock: steppingClock(),
      random: () => 0,
      fetch: responses(
        () => new Response("boom", { status: 500 }),
        () => new Response('{"id":"msg_1","usage":{"input_tokens":12,"output_tokens":5,"cache_read_input_tokens":3}}', { status: 200, headers: { "content-type": "application/json" } }),
      ),
    });
    await transport.request(post);
    expect(seen.requests.map((item) => [item.outcome, item.status, item.attempt])).toEqual([
      ["http_error", 500, 0],
      ["ok", 200, 1],
    ]);
    expect(seen.requests[0]).toMatchObject({ method: "post", host: "api.example.test", path: "/v1/messages" });
    expect(seen.requests.every((item) => item.durationMs > 0)).toBe(true);
    expect(JSON.stringify(seen.requests)).not.toContain("secret");
    expect(seen.usages).toEqual([{ inputTokens: 12, outputTokens: 5, cacheReadTokens: 3 }]);
  } finally {
    seen.stop();
  }
});

test("connection failures and timeouts are observed without a status", async () => {
  const seen = collect();
  try {
    const transport = new Transport({ baseUrl: "https://api.example.test",
      keys,
      auth: auth(),
      clock: steppingClock(),
      random: () => 0,
      fetch: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
    await expect(transport.request({ ...post, maxRetries: 0 })).rejects.toThrow();
    expect(seen.requests).toHaveLength(1);
    expect(seen.requests[0]?.outcome).toBe("network_error");
    expect(seen.requests[0]?.status).toBeUndefined();
  } finally {
    seen.stop();
  }
});

test("a failing observer neither breaks the request nor starves other observers, and unregistering stops delivery", async () => {
  const stopFailing = registerTransportObserver({
    request() {
      throw new Error("observer failure");
    },
    usage() {
      throw new Error("observer failure");
    },
  });
  const seen = collect();
  try {
    const transport = new Transport({ baseUrl: "https://api.example.test", keys, auth: auth(), clock: steppingClock(), fetch: responses(() => new Response('{"usage":{"input_tokens":1}}', { status: 200, headers: { "content-type": "application/json" } })) });
    const { data } = await transport.request(post);
    expect(data).toEqual({ usage: { input_tokens: 1 } });
    expect(seen.requests).toHaveLength(1);
    expect(seen.usages).toHaveLength(1);
  } finally {
    stopFailing();
    seen.stop();
  }
  const after = collect();
  after.stop();
  const transport = new Transport({ baseUrl: "https://api.example.test", keys, auth: auth(), clock: steppingClock(), fetch: responses(() => new Response("ok", { status: 200 })) });
  await transport.request(post);
  expect(after.requests).toHaveLength(0);
});

test("the observer records the duration histogram, the request counter and token counters", () => {
  const meter = new Meter();
  const observer = new HttpClientObserver(meter);
  observer.request({ method: "post", host: "h", path: "/v1/messages", status: 200, durationMs: 120, attempt: 0, outcome: "ok" });
  observer.request({ method: "post", host: "h", path: "/v1/messages", status: 529, durationMs: 80, attempt: 1, outcome: "http_error" });
  observer.request({ method: "post", host: "h", path: "/v1/messages", durationMs: 30, attempt: 2, outcome: "timeout" });
  observer.usage({ inputTokens: 10, outputTokens: 4, cacheCreationTokens: 0 });
  const points = meter.collect();
  const duration = points.filter((point) => point.name === "http.client.duration");
  expect(duration).toHaveLength(3);
  expect(duration.find((point) => point.labels["status_class"] === "2xx")).toMatchObject({ kind: "histogram", count: 1, sum: 120, labels: { method: "POST", outcome: "ok" } });
  expect(duration.find((point) => point.labels["status_class"] === "none")).toMatchObject({ labels: { outcome: "timeout" } });
  expect(points.filter((point) => point.name === "http.client.request.count")).toHaveLength(3);
  const tokens = Object.fromEntries(points.filter((point) => point.name === "http.client.token.usage").map((point) => [point.labels["type"], (point as { value: number }).value]));
  expect(tokens).toEqual({ input: 10, output: 4 });
});

test("a disabled observer records no metrics and the trace receives the request span", () => {
  const meter = new Meter();
  const tracer = new Tracer({});
  const trace = new SessionTrace({ tracer });
  trace.begin();
  const observer = new HttpClientObserver(meter, { enabled: false, trace });
  observer.request({ method: "get", host: "h", path: "/", status: 200, durationMs: 5, attempt: 0, outcome: "ok" });
  observer.usage({ inputTokens: 5 });
  expect(meter.collect().every((point) => (point.kind === "histogram" ? point.count === 0 : point.kind === "sum" ? point.value === 0 : true))).toBe(true);
  trace.end();
  expect(tracer.flush().map((span) => span.name)).toContain("http GET");
});

test("status classes group response codes", () => {
  expect([statusClass(200), statusClass(404), statusClass(503), statusClass(undefined)]).toEqual(["2xx", "4xx", "5xx", "none"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
