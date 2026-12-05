// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/errors.test.ts
// Responsibility:   Moduł errors.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  AbortError,
  ApiError,
  AuthenticationError,
  BadRequestError,
  ConflictError,
  ConnectionError,
  InternalServerError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  RetryableError,
  TimeoutError,
  UnprocessableEntityError,
  generateError,
  makeMessage,
} from "@danaco-code-cli/sdk/errors.ts";
import {
  errorCode,
  findCause,
  formatErrorWithStack,
  isAbortLike,
  isCancellation,
  isDiskFull,
  isPermanentClientStatus,
  normalizeError,
  systemErrorCode,
  toErrorStrict,
} from "@danaco-code-cli/sdk/error-normalize.ts";

test("makeMessage follows the prototype rules for status, body message, serialised body and the fixed fallbacks", () => {
  expect(makeMessage(429, { message: "slow" }, undefined)).toBe("429 slow");
  expect(makeMessage(429, { message: { nested: true } }, undefined)).toBe('429 {"nested":true}');
  expect(makeMessage(429, { error: { type: "x", message: "ignored" } }, undefined)).toBe('429 {"error":{"type":"x","message":"ignored"}}');
  expect(makeMessage(500, "abc", undefined)).toBe('500 "abc"');
  expect(makeMessage(503, undefined, undefined)).toBe("503 status code (no body)");
  expect(makeMessage(0, undefined, "fallback")).toBe("fallback");
  expect(makeMessage(undefined, undefined, undefined)).toBe("(no status code or body)");
  expect(makeMessage(400, { message: "" }, "fallback")).toBe('400 {"message":""}');
});

test("generateError maps each status to its class, exposes request and workspace ids, serialises without headers, and falls back to ConnectionError without headers", () => {
  const headers = new Headers({ "request-id": "req_1", "anthropic-workspace-id": "ws_1" });
  const body = { type: "error", error: { type: "rate_limit_error", message: "slow down" } };
  const error = generateError(429, body, headers);
  expect(error).toBeInstanceOf(RateLimitError);
  expect(error.type).toBe("rate_limit_error");
  expect(error.requestId).toBe("req_1");
  expect(error.workspaceId).toBe("ws_1");
  expect(error.retryable).toBe(true);
  expect(error.toJSON()).toEqual({ status: 429, requestId: "req_1", workspaceId: "ws_1", type: "rate_limit_error", message: `429 ${JSON.stringify(body)}`, retryable: true });
  expect(Object.keys(error).includes("headers")).toBe(false);
  expect(generateError(400, null, headers)).toBeInstanceOf(BadRequestError);
  expect(generateError(401, null, headers)).toBeInstanceOf(AuthenticationError);
  expect(generateError(403, null, headers)).toBeInstanceOf(PermissionDeniedError);
  expect(generateError(404, null, headers)).toBeInstanceOf(NotFoundError);
  expect(generateError(409, null, headers)).toBeInstanceOf(ConflictError);
  expect(generateError(422, null, headers)).toBeInstanceOf(UnprocessableEntityError);
  expect(generateError(529, null, headers)).toBeInstanceOf(InternalServerError);
  const plain = generateError(408, null, headers);
  expect(plain.constructor).toBe(ApiError);
  expect(plain.retryable).toBe(true);
  expect(plain.message).toBe("408 status code (no body)");
  const connection = generateError(500, { message: "down" }, undefined, "no headers");
  expect(connection).toBeInstanceOf(ConnectionError);
  expect(connection.message).toBe("no headers");
  expect((connection.cause as Error).message).toBe('{"message":"down"}');
});

test("abort, connection, timeout and retryable errors carry the literal default messages and cause rules of the prototype", () => {
  expect(new AbortError().message).toBe("Request was aborted.");
  expect(new AbortError("").message).toBe("Request was aborted.");
  expect(new AbortError().retryable).toBe(false);
  expect(new ConnectionError().message).toBe("Connection error.");
  expect(new ConnectionError("x", 0).cause).toBeUndefined();
  expect(new ConnectionError("x", "why").cause).toBe("why");
  expect(new TimeoutError().message).toBe("Request timed out.");
  expect(new TimeoutError("").message).toBe("Connection error.");
  expect(new TimeoutError()).toBeInstanceOf(ConnectionError);
  expect(new TimeoutError()).not.toBeInstanceOf(AbortError);
  expect(new RetryableError().message).toBe("Retryable error.");
  expect(new RetryableError("").message).toBe("");
  expect(new RetryableError("x", null).cause).toBeNull();
  expect(new RetryableError("x").cause).toBeUndefined();
  expect(new RetryableError()).not.toBeInstanceOf(ApiError);
});

test("normalizeError copies error-tagged objects, serialises plain objects, wraps primitives and throws for symbols", () => {
  const original = new Error("keep");
  expect(normalizeError(original)).toBe(original);
  const foreign = { [Symbol.toStringTag]: "Error", message: "copied", stack: "STACK", name: "ForeignError", cause: "root" };
  const copy = normalizeError(foreign);
  expect(copy).not.toBe(foreign);
  expect(copy.message).toBe("copied");
  expect(copy.stack).toBe("STACK");
  expect(copy.name).toBe("ForeignError");
  expect(copy.cause).toBe("root");
  expect(normalizeError({ name: "AbortError", message: "x" }).message).toBe('{"name":"AbortError","message":"x"}');
  expect(normalizeError("plain").message).toBe("plain");
  expect(normalizeError(undefined).message).toBe("");
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  expect(normalizeError(cyclic).message).toBe("[object Object]");
  expect(() => normalizeError(Symbol("s"))).toThrow(TypeError);
  expect(toErrorStrict(Symbol("s")).message).toBe("Symbol(s)");
});

test("isAbortLike accepts plain objects by name or message while isCancellation requires an Error with AbortError name or the cancel flag", () => {
  expect(isAbortLike({ name: "AbortError" })).toBe(true);
  expect(isAbortLike({ message: "FetchRequestCanceledException: x" })).toBe(true);
  expect(isAbortLike({ name: "aborterror" })).toBe(false);
  expect(isCancellation({ name: "AbortError" })).toBe(false);
  expect(isCancellation(Object.assign(new Error("x"), { name: "AbortError" }))).toBe(true);
  expect(isCancellation(Object.assign(new Error("x"), { __CANCEL__: 1 }))).toBe(true);
  expect(isCancellation(new AbortError())).toBe(true);
  expect(isCancellation(new TimeoutError())).toBe(false);
});

test("code helpers read system codes, detect disk-full and permanent client statuses, search the cause chain and format stacks", () => {
  expect(errorCode(Object.assign(new Error("x"), { code: "ENOENT" }))).toBe("ENOENT");
  expect(errorCode({ code: 7 })).toBeUndefined();
  expect(systemErrorCode("EACCES")).toBe("EACCES");
  expect(systemErrorCode("ERR_X")).toBeUndefined();
  expect(systemErrorCode("Unknown system error 42")).toBe("Unknown system error 42");
  expect(isDiskFull(Object.assign(new Error("x"), { code: "EDQUOT" }))).toBe(true);
  expect(isPermanentClientStatus(401)).toBe(true);
  expect(isPermanentClientStatus(429)).toBe(false);
  expect(isPermanentClientStatus(undefined)).toBe(false);
  const root = Object.assign(new Error("root"), { code: "ENOSPC" });
  const chain = new Error("l1", { cause: new Error("l2", { cause: root }) });
  expect(findCause(chain, (candidate) => errorCode(candidate) === "ENOSPC")).toBe(root);
  expect(findCause(new Error("x", { cause: "string" }), () => false)).toBeUndefined();
  const formatted = new Error("boom");
  formatted.stack = "Error: boom\n  at here";
  expect(formatErrorWithStack(formatted)).toBe("Error: boom\n  at here");
  formatted.message = "changed";
  expect(formatErrorWithStack(formatted)).toBe("Error: changed\n  at here");
  const nameless = new Error("");
  delete (nameless as { stack?: string }).stack;
  expect(formatErrorWithStack(nameless)).toBe("Error");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
