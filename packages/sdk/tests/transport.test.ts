// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/transport.test.ts
// Responsibility:   Moduł transport.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { Transport, applyQuery, joinUrl, mergeHeaderLayers } from "@danaco-code-cli/sdk/transport.ts";
import type { AuthSource, RequestOptions } from "@danaco-code-cli/sdk/transport.ts";
import { AbortError, AuthenticationError, InternalServerError, TimeoutError } from "@danaco-code-cli/sdk/errors.ts";
import { CONSUMED_BODY_MESSAGE, PARSE_CONSUMED_MESSAGE, composeMiddleware, middlewareContext } from "@danaco-code-cli/sdk/middleware.ts";
import type { Middleware } from "@danaco-code-cli/sdk/middleware.ts";
import { parseResponse } from "@danaco-code-cli/sdk/response.ts";
import { maskHeaders, requestLogId, resolveLogLevel, leveledLogger } from "@danaco-code-cli/sdk/log.ts";
import type { Logger } from "@danaco-code-cli/sdk/log.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";

function immediateClock(): Clock & { delays: number[]; timers: number[] } {
  const delays: number[] = [];
  const timers: number[] = [];
  let now = 1_000_000;
  return {
    delays,
    timers,
    now: () => now,
    monotonicNow: () => now,
    setTimeout(callback, ms) {
      timers.push(ms);
      delays.push(ms);
      now += ms;
      const timer = setTimeout(callback, 0);
      return () => clearTimeout(timer);
    },
  };
}

function tokenAuth(): AuthSource & { invalidations: number } {
  const source = {
    invalidations: 0,
    usesTokenCache: true,
    async path() {
      return { kind: "token" as const, token: "T" };
    },
    invalidate() {
      source.invalidations += 1;
    },
  };
  return source;
}

function recordingLogger(): Logger & { lines: string[] } {
  const lines: string[] = [];
  const push = (level: string) => (message: string, ...rest: unknown[]) => {
    lines.push(`${level} ${message} ${rest.length ? JSON.stringify(rest[0]) : ""}`.trim());
  };
  return { lines, error: push("error"), warn: push("warn"), info: push("info"), debug: push("debug") };
}

function sequence(responses: Array<() => Response | Promise<Response>>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFunction = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("unexpected extra call");
    return next();
  };
  return { calls, fetchFunction };
}

const keys = readSectorKeys({});
const post: RequestOptions = { method: "post", path: "/v1/messages", body: '{"model":"danaco-haiku-4-5"}' };

test("Transport retries a 500 response with the default backoff and succeeds on the second attempt", async () => {
  const { calls, fetchFunction } = sequence([
    () => new Response("boom", { status: 500 }),
    () => new Response('{"id":"msg_1"}', { status: 200, headers: { "content-type": "application/json", "request-id": "req_9" } }),
  ]);
  const clock = immediateClock();
  const logger = recordingLogger();
  const transport = new Transport({ baseUrl: "https://api.danaco.test", keys, auth: tokenAuth(), fetch: fetchFunction, clock, logger, random: () => 0 });
  const { data, result } = await transport.request(post);
  expect(calls.length).toBe(2);
  expect((data as { id: string }).id).toBe("msg_1");
  expect(Object.keys(data as object)).toEqual(["id"]);
  expect((data as { _request_id: string })._request_id).toBe("req_9");
  expect(clock.delays).toContain(500);
  expect(result.retryOfRequestLogId).toMatch(/^log_[0-9a-f]{6}$/);
  expect(logger.lines.some((line) => line.includes("failed with status 500") && line.includes("retrying, 2 attempts remaining"))).toBe(true);
  expect(logger.lines.some((line) => line.includes('request-id: "req_9"') && line.includes("succeeded with status 200"))).toBe(true);
});

test("Transport honours retry-after in seconds and retry-after-ms before falling back to the default delay", async () => {
  const { fetchFunction } = sequence([
    () => new Response("", { status: 429, headers: { "retry-after": "2" } }),
    () => new Response("", { status: 429, headers: { "retry-after-ms": "250" } }),
    () => new Response("ok", { status: 200 }),
  ]);
  const clock = immediateClock();
  const transport = new Transport({ baseUrl: "https://api.danaco.test", keys, auth: tokenAuth(), fetch: fetchFunction, clock, random: () => 0 });
  const { data } = await transport.request(post);
  expect(data).toBe("ok");
  expect(clock.delays.filter((ms) => ms === 2000 || ms === 250)).toEqual([2000, 250]);
});

test("Transport invalidates the cached token once after a 401 and surfaces the second 401 as AuthenticationError", async () => {
  const { calls, fetchFunction } = sequence([
    () => new Response('{"error":{"type":"authentication_error","message":"bad token"}}', { status: 401, headers: { "content-type": "application/json" } }),
    () => new Response('{"error":{"type":"authentication_error","message":"bad token"}}', { status: 401, headers: { "content-type": "application/json" } }),
  ]);
  const auth = tokenAuth();
  const transport = new Transport({ baseUrl: "https://api.danaco.test", keys, auth, fetch: fetchFunction, clock: immediateClock(), random: () => 0 });
  await expect(transport.request(post)).rejects.toBeInstanceOf(AuthenticationError);
  expect(calls.length).toBe(2);
  expect(auth.invalidations).toBe(1);
});

test("Transport sends a streaming request body exactly once because stream bodies disable retries", async () => {
  const { calls, fetchFunction } = sequence([() => new Response("down", { status: 503 })]);
  const transport = new Transport({ baseUrl: "https://api.danaco.test", keys, auth: tokenAuth(), fetch: fetchFunction, clock: immediateClock(), random: () => 0 });
  const body = new ReadableStream<Uint8Array>({ start: (controller) => controller.close() });
  await expect(transport.request({ method: "post", path: "/v1/messages", body })).rejects.toBeInstanceOf(InternalServerError);
  expect(calls.length).toBe(1);
  expect((calls[0]?.init as { duplex?: string }).duplex).toBe("half");
});

test("Transport turns a request that never answers before the timeout into TimeoutError after exhausting retries", async () => {
  const hanging = (_url: string, init: RequestInit): Promise<Response> =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" })));
    });
  const clock = immediateClock();
  const transport = new Transport({ baseUrl: "https://api.danaco.test", keys, auth: tokenAuth(), fetch: hanging, clock, random: () => 0 });
  await expect(transport.request({ ...post, timeoutMs: 5 })).rejects.toBeInstanceOf(TimeoutError);
  expect(clock.timers.filter((ms) => ms === 5).length).toBe(3);
});

test("Transport throws AbortError without calling fetch when the caller signal is already aborted", async () => {
  const { calls, fetchFunction } = sequence([() => new Response("ok")]);
  const transport = new Transport({ baseUrl: "https://api.danaco.test", keys, auth: tokenAuth(), fetch: fetchFunction, clock: immediateClock() });
  const controller = new AbortController();
  controller.abort();
  await expect(transport.request({ ...post, signal: controller.signal })).rejects.toBeInstanceOf(AbortError);
  expect(calls.length).toBe(0);
});

test("Transport layers headers in the prototype order, counts retries in the header, and lets later layers override earlier ones", async () => {
  const { calls, fetchFunction } = sequence([() => new Response("", { status: 500 }), () => new Response("ok")]);
  const transport = new Transport({
    baseUrl: "https://api.danaco.test",
    keys: readSectorKeys({ DANACO_CODE_CLI_SDK_API_BETAS: "context-1m" }),
    auth: tokenAuth(),
    fetch: fetchFunction,
    clock: immediateClock(),
    random: () => 0,
    defaultHeaders: { "x-default": "1", accept: null },
    runtime: { platform: "linux", arch: "arm64", version: "v24.0.0" },
  });
  await transport.request({ ...post, requestId: "r1", parentSession: "p1", headers: { "x-default": "2" } });
  const headers = calls[0]?.init.headers as Record<string, string>;
  expect(Object.keys(headers)).toEqual([
    "user-agent",
    "x-danaco-sdk-retry-count",
    "x-danaco-sdk-lang",
    "x-danaco-sdk-package-version",
    "x-danaco-sdk-os",
    "x-danaco-sdk-arch",
    "x-danaco-sdk-runtime",
    "x-danaco-sdk-runtime-version",
    "anthropic-version",
    "authorization",
    "x-default",
    "content-type",
    "anthropic-beta",
    "x-danaco-parent-session",
    "x-danaco-request-id",
  ]);
  expect(headers.authorization).toBe("Bearer T");
  expect(headers["anthropic-beta"]).toBe("oauth-2025-04-20,context-1m");
  expect(headers["x-default"]).toBe("2");
  expect(headers["x-danaco-sdk-retry-count"]).toBe("0");
  expect(headers["x-danaco-sdk-arch"]).toBe("arm64");
  expect(headers["x-danaco-sdk-package-version"]).toBe("1.1.0");
  expect((calls[1]?.init.headers as Record<string, string>)["x-danaco-sdk-retry-count"]).toBe("1");
  expect(calls[0]?.init.method).toBe("POST");
  expect(calls[0]?.url).toBe("https://api.danaco.test/v1/messages");
  const timed = sequence([() => new Response("ok")]);
  const timedTransport = new Transport({ baseUrl: "https://api.danaco.test", keys, auth: tokenAuth(), fetch: timed.fetchFunction, clock: immediateClock() });
  await timedTransport.request({ ...post, timeoutMs: 600000 });
  expect((timed.calls[0]?.init.headers as Record<string, string>)["x-danaco-sdk-timeout"]).toBe("600");
});

test("joinUrl and applyQuery follow the prototype rules for slashes, absolute paths and bracketed arrays", () => {
  expect(joinUrl("http://h:1/", "/v1/x").toString()).toBe("http://h:1/v1/x");
  expect(joinUrl("http://h:1", "/v1/x").toString()).toBe("http://h:1/v1/x");
  expect(joinUrl("http://h:1/base", "https://other.test/abs").toString()).toBe("https://other.test/abs");
  const url = applyQuery(new URL("http://h:1/v1?keep=1"), { a: ["x", "y"], b: null, c: undefined, d: 2 });
  expect(url.search).toBe("?keep=1&a%5B%5D=x&a%5B%5D=y&b=&d=2");
  expect(mergeHeaderLayers({ A: "1", b: "2" }, { a: null }, { B: undefined })).toEqual({ b: "2" });
});

test("parseResponse returns null for 204, undefined for empty JSON, parsed JSON with hidden ids, and text otherwise", async () => {
  expect(await parseResponse(new Response(null, { status: 204 }), {})).toBeNull();
  expect(await parseResponse(new Response("", { status: 200, headers: { "content-type": "application/json", "content-length": "0" } }), {})).toBeUndefined();
  const json = (await parseResponse(new Response('{"a":1}', { headers: { "content-type": "application/vnd.api+json", "request-id": "r" } }), {})) as { a: number; _request_id: string };
  expect(json.a).toBe(1);
  expect(json._request_id).toBe("r");
  expect(Object.keys(json)).toEqual(["a"]);
  expect(await parseResponse(new Response("plain", { headers: { "content-type": "text/plain" } }), {})).toBe("plain");
  const raw = new Response("x");
  expect(await parseResponse(raw, { binaryResponse: true })).toBe(raw);
});

test("composeMiddleware runs the first middleware outermost, caches ctx.parse per response, and rejects consumed bodies", async () => {
  const order: string[] = [];
  const outer: Middleware = async (request, next) => {
    order.push("outer-before");
    const response = await next(request);
    order.push("outer-after");
    return response;
  };
  const inner: Middleware = async (request, next) => {
    order.push("inner");
    return next(request);
  };
  const base = async () => new Response('{"v":1}', { headers: { "content-type": "application/json" } });
  const context = middlewareContext({}, { debug() {} }, (response) => response.json());
  const composed = composeMiddleware(base, [outer, inner], context);
  const response = await composed("http://h", {});
  expect(order).toEqual(["outer-before", "inner", "outer-after"]);
  const first = context.parse(response);
  expect(context.parse(response)).toBe(first);
  expect(await first).toEqual({ v: 1 });
  const consuming: Middleware = async (request, next) => {
    const response = await next(request);
    await response.text();
    return response;
  };
  await expect(composeMiddleware(base, [consuming], context)("http://h", {})).rejects.toThrow(CONSUMED_BODY_MESSAGE);
  const used = new Response("x");
  await used.text();
  await expect(context.parse(used)).rejects.toThrow(PARSE_CONSUMED_MESSAGE);
});

test("log helpers mask secret headers, build six-digit request log ids, and validate log levels with a warning", () => {
  expect(maskHeaders({ Authorization: "Bearer T", "X-Api-Key": "k", accept: "a" })).toEqual({ Authorization: "***", "X-Api-Key": "***", accept: "a" });
  expect(requestLogId(() => 0)).toBe("log_000000");
  expect(requestLogId(() => 0.999999)).toMatch(/^log_[0-9a-f]{6}$/);
  const warnings: string[] = [];
  const logger: Logger = { error() {}, warn: (message) => warnings.push(message), info() {}, debug() {} };
  expect(resolveLogLevel("debug", "x", logger)).toBe("debug");
  expect(resolveLogLevel("loud", "DANACO_SDK_LOG", logger)).toBeUndefined();
  expect(warnings[0]).toBe('DANACO_SDK_LOG was set to "loud", expected one of ["off","error","warn","info","debug"]');
  expect(resolveLogLevel("constructor", "DANACO_SDK_LOG", logger)).toBeUndefined();
  expect(warnings.length).toBe(2);
  const calls: string[] = [];
  const leveled = leveledLogger({ error: () => calls.push("e"), warn: () => calls.push("w"), info: () => calls.push("i"), debug: () => calls.push("d") }, "warn");
  leveled.error("x");
  leveled.warn("x");
  leveled.info("x");
  leveled.debug("x");
  expect(calls).toEqual(["e", "w"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
