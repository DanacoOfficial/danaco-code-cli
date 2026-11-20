// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy klasyfikacji błędów 400 i 413 oraz degradacji znaczników.

import { expect, test } from "bun:test";
import { MarkerDegradation, classifyWireError, isBetaRefusal, isCacheControlFieldError } from "../../src/cache/wire-errors.ts";

test("wire-errors: a 400 naming an unknown cache_control field is classified while ttl, system block and tool_result messages are not", () => {
  expect(isCacheControlFieldError("messages.0.content.0.cache_control: Extra inputs are not permitted")).toBe(true);
  expect(isCacheControlFieldError("cache_control.ttl: invalid value")).toBe(false);
  expect(isCacheControlFieldError("system.1.cache_control: unknown field")).toBe(false);
  expect(isCacheControlFieldError("tool_result cache_control unrecognized")).toBe(false);
  expect(isCacheControlFieldError("cache_control cannot be set on empty text block")).toBe(false);
  expect(classifyWireError(400, "cache_control: unrecognized request argument")).toBe("cache_control_field");
});

test("wire-errors: system role in the middle of the conversation and 413 prompt length are classified", () => {
  expect(classifyWireError(400, "Unexpected role \"system\". The input message role must be user or assistant")).toBe("mid_conv_system");
  expect(classifyWireError(400, "role 'system' is not supported here")).toBe("mid_conv_system");
  expect(classifyWireError(413, "prompt is too long: 250000 tokens")).toBe("prompt_too_long");
  expect(classifyWireError(413, "payload")).toBeUndefined();
  expect(classifyWireError(500, "cache_control not permitted")).toBeUndefined();
});

test("wire-errors: the end mark retry happens once and a second rejection spends the machine", () => {
  const machine = new MarkerDegradation();
  const placement = { systemMarkedBeforeLast: true, apiSystemTailMarked: false, hasSecondMarker: true };
  expect(machine.onError(400, "cache_control not permitted", placement)).toBe("retry:prompt-end-mark");
  expect(machine.endMarkState).toBe("retrying");
  expect(machine.onError(400, "cache_control not permitted", placement)).toBeUndefined();
  expect(machine.endMarkState).toBe("spent");
  expect(machine.onError(400, "cache_control not permitted", placement)).toBeUndefined();
});

test("wire-errors: a proxy rejecting the api_system tail marker demotes it permanently for the conversation", () => {
  const machine = new MarkerDegradation();
  const placement = { systemMarkedBeforeLast: false, apiSystemTailMarked: true, hasSecondMarker: false };
  expect(machine.canMarkApiSystem()).toBe(true);
  expect(machine.onError(400, "cache_control on system is not supported", placement)).toBe("retry:api-system-cache-demote");
  expect(machine.canMarkApiSystem()).toBe(false);
  expect(machine.onError(400, "cache_control on system is not supported", placement)).toBeUndefined();
  const fresh = new MarkerDegradation();
  fresh.markApiSystemUnsupported();
  expect(fresh.canMarkApiSystem()).toBe(false);
  fresh.onRetrySucceeded();
  expect(fresh.endMarkState).toBe("idle");
});

test("wire-errors: beta refusal is recognised from the rejected anthropic-beta values or the beta_header tag", () => {
  const scope = "prompt-caching-scope-2026-01-05";
  expect(isBetaRefusal(400, "Unexpected value(s) `" + scope + "`, `other-beta` for the `anthropic-beta` header.", scope)).toBe(true);
  expect(isBetaRefusal(400, "invalid request (beta_header:" + scope + ")", scope)).toBe(true);
  expect(isBetaRefusal(400, "Unexpected value(s) `other-beta` for the `anthropic-beta` header; " + scope + " is fine", scope)).toBe(false);
  expect(isBetaRefusal(429, "Unexpected value(s) `" + scope + "` for the `anthropic-beta` header.", scope)).toBe(false);
  const degradation = new MarkerDegradation();
  degradation.refuseScope();
  expect(degradation.state()).toEqual({ endMark: "idle", apiSystemDemoted: false, apiSystemUnsupported: false, scopeRefused: true });
});
