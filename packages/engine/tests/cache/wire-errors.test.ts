// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/wire-errors.test.ts
// Responsibility:   Testy klasyfikacji błędów 400 i 413 oraz degradacji znaczników.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { MarkerDegradation, classifyWireError, isBetaRefusal, isCacheControlFieldError } from "@danaco-code-cli/engine/cache/wire-errors.ts";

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

test("wire-errors: a 400 naming cache_control without a marked api_system message is not degraded", () => {
  const machine = new MarkerDegradation();
  expect(machine.onError(400, "messages.0.content.0.cache_control: Extra inputs are not permitted", { apiSystemMarked: false })).toBeUndefined();
  expect(machine.state()).toEqual({ apiSystemDemoted: false, apiSystemUnsupported: false, scopeRefused: false });
});

test("wire-errors: a proxy rejecting the api_system tail marker demotes it permanently for the conversation", () => {
  const machine = new MarkerDegradation();
  const placement = { apiSystemMarked: true };
  expect(machine.canMarkApiSystem()).toBe(true);
  expect(machine.onError(400, "cache_control on system is not supported", placement)).toBeUndefined();
  expect(machine.onError(400, "messages.2.content.0.cache_control: unknown field", placement)).toBe("retry:api-system-cache-demote");
  expect(machine.canMarkApiSystem()).toBe(false);
  expect(machine.onError(400, "messages.2.content.0.cache_control: unknown field", placement)).toBeUndefined();
  const fresh = new MarkerDegradation();
  fresh.markApiSystemUnsupported();
  expect(fresh.canMarkApiSystem()).toBe(false);
  fresh.restore({ scopeRefused: true });
  expect(fresh.state()).toEqual({ apiSystemDemoted: false, apiSystemUnsupported: false, scopeRefused: true });
});

test("wire-errors: beta refusal is recognised from the rejected anthropic-beta values or the beta_header tag", () => {
  const scope = "prompt-caching-scope-2026-01-05";
  expect(isBetaRefusal(400, "Unexpected value(s) `" + scope + "`, `other-beta` for the `anthropic-beta` header.", scope)).toBe(true);
  expect(isBetaRefusal(400, "invalid request (beta_header:" + scope + ")", scope)).toBe(true);
  expect(isBetaRefusal(400, "Unexpected value(s) `other-beta` for the `anthropic-beta` header; " + scope + " is fine", scope)).toBe(false);
  expect(isBetaRefusal(429, "Unexpected value(s) `" + scope + "` for the `anthropic-beta` header.", scope)).toBe(false);
  const degradation = new MarkerDegradation();
  degradation.refuseScope();
  expect(degradation.state()).toEqual({ apiSystemDemoted: false, apiSystemUnsupported: false, scopeRefused: true });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
