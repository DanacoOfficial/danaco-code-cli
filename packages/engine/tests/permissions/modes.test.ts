// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/modes.test.ts
// Responsibility:   Moduł modes.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  EXTERNAL_PERMISSION_MODES,
  MODE_RANK,
  PERMISSION_MODES,
  autoAcceptsEdits,
  bypassActive,
  effectiveMode,
  isAutoMode,
  isBubbleMode,
  isExternalPermissionMode,
  isPermissionMode,
  isPlanMode,
  modeAvailability,
  modeRank,
  narrowMode,
  parseExternalMode,
  resolveAsk,
  resolveModeAlias,
  skipsConfirmation,
  toPermissionMode,
} from "@danaco-code-cli/engine/permissions/modes.ts";
import type { ModeConstraints } from "@danaco-code-cli/engine/permissions/modes.ts";

function constraints(overrides: Partial<ModeConstraints> = {}): ModeConstraints {
  return { bypassDisabled: false, bypassAvailable: true, forRemoteExecution: false, autoDisabled: false, classifierEnabled: true, ...overrides };
}

test("the mode list has seven modes and bubble is not an external mode", () => {
  expect(PERMISSION_MODES).toEqual(["default", "plan", "acceptEdits", "dontAsk", "auto", "bypassPermissions", "bubble"]);
  expect(EXTERNAL_PERMISSION_MODES).toEqual(["default", "plan", "acceptEdits", "dontAsk", "auto", "bypassPermissions"]);
  expect(isPermissionMode("bubble")).toBe(true);
  expect(isExternalPermissionMode("bubble")).toBe(false);
  expect(isExternalPermissionMode("plan")).toBe(true);
});

test("the alias manual means default and prototype property names are unknown values", () => {
  expect(resolveModeAlias("manual")).toBe("default");
  expect(resolveModeAlias("plan")).toBe("plan");
  expect(parseExternalMode(" manual ")).toBe("default");
  expect(parseExternalMode("auto")).toBe("auto");
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "bubble", "", "Manual"]) {
    expect(parseExternalMode(name)).toBeUndefined();
  }
  expect(resolveModeAlias("constructor")).toBe("constructor");
  expect(isPermissionMode("constructor")).toBe(false);
});

test("toPermissionMode never accepts the internal mode from a string", () => {
  expect(toPermissionMode("bubble", "plan")).toBe("plan");
  expect(toPermissionMode("bubble")).toBe("default");
  expect(toPermissionMode("manual", "plan")).toBe("default");
  expect(toPermissionMode("acceptEdits")).toBe("acceptEdits");
});

test("the rank table matches the reference ranking", () => {
  expect(MODE_RANK).toEqual({ plan: 0, bubble: 1, default: 1, dontAsk: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4 });
  expect(modeRank("auto")).toBe(3);
  expect(modeRank("plan")).toBe(0);
});

test("narrowMode keeps a declared mode only when it does not widen the parent mode", () => {
  expect(narrowMode("plan", "default")).toBe("plan");
  expect(narrowMode("default", "bypassPermissions")).toBe("default");
  expect(narrowMode("bypassPermissions", "default")).toBeUndefined();
  expect(narrowMode("auto", "acceptEdits")).toBeUndefined();
  expect(narrowMode("acceptEdits", "auto")).toBeUndefined();
  expect(narrowMode("acceptEdits", "bypassPermissions")).toBe("acceptEdits");
  expect(narrowMode(undefined, "default")).toBeUndefined();
  expect(narrowMode("bubble", "default")).toBe("bubble");
  for (const declared of ["default", "plan", "bubble", "acceptEdits"] as const) expect(narrowMode(declared, "dontAsk")).toBeUndefined();
  expect(narrowMode("dontAsk", "dontAsk")).toBe("dontAsk");
  expect(narrowMode("dontAsk", "default")).toBe("dontAsk");
  expect(narrowMode("bubble", "plan")).toBeUndefined();
});

test("modeAvailability names the reason for every unavailable mode", () => {
  expect(modeAvailability("bypassPermissions", constraints())).toEqual({ available: true });
  const disabled = modeAvailability("bypassPermissions", constraints({ bypassDisabled: true }));
  const off = modeAvailability("bypassPermissions", constraints({ bypassAvailable: false }));
  const remote = modeAvailability("bypassPermissions", constraints({ forRemoteExecution: true }));
  expect(disabled.available || disabled.reason).toContain("disableBypassPermissionsMode");
  expect(off.available || off.reason).toContain("not enabled");
  expect(remote.available || remote.reason).toContain("remote execution");
  expect(modeAvailability("auto", constraints())).toEqual({ available: true });
  const autoDisabled = modeAvailability("auto", constraints({ autoDisabled: true }));
  const noClassifier = modeAvailability("auto", constraints({ classifierEnabled: false }));
  expect(autoDisabled.available || autoDisabled.reason).toContain("disableAutoMode");
  expect(noClassifier.available || noClassifier.reason).toContain("classifier");
  const closed = constraints({ bypassDisabled: true, bypassAvailable: false, forRemoteExecution: true, autoDisabled: true, classifierEnabled: false });
  for (const mode of ["default", "plan", "acceptEdits", "dontAsk", "bubble"] as const) {
    expect(modeAvailability(mode, closed)).toEqual({ available: true });
  }
});

test("effectiveMode replaces an unavailable mode with default", () => {
  expect(effectiveMode("bypassPermissions", constraints())).toBe("bypassPermissions");
  expect(effectiveMode("bypassPermissions", constraints({ bypassDisabled: true }))).toBe("default");
  expect(effectiveMode("auto", constraints({ classifierEnabled: false }))).toBe("default");
  expect(effectiveMode("plan", constraints({ bypassDisabled: true, autoDisabled: true }))).toBe("plan");
});

test("bypassActive needs the mode, the availability flag and local execution", () => {
  expect(bypassActive("bypassPermissions", true, false)).toBe(true);
  expect(bypassActive("bypassPermissions", false, false)).toBe(false);
  expect(bypassActive("bypassPermissions", true, true)).toBe(false);
  expect(bypassActive("default", true, false)).toBe(false);
});

test("the mode predicates recognize their modes", () => {
  expect([isPlanMode("plan"), isPlanMode("default")]).toEqual([true, false]);
  expect([isAutoMode("auto"), isAutoMode("plan")]).toEqual([true, false]);
  expect([isBubbleMode("bubble"), isBubbleMode("default")]).toEqual([true, false]);
  expect([autoAcceptsEdits("acceptEdits"), autoAcceptsEdits("auto")]).toEqual([true, false]);
  expect([skipsConfirmation("dontAsk"), skipsConfirmation("bypassPermissions"), skipsConfirmation("plan")]).toEqual([true, true, false]);
});

test("resolveAsk gives the outcome of a question for every mode", () => {
  expect(resolveAsk("auto", false)).toBe("classify");
  expect(resolveAsk("dontAsk", true)).toBe("deny");
  expect(resolveAsk("bubble", false)).toBe("forward");
  expect(resolveAsk("bypassPermissions", true)).toBe("allow");
  expect(resolveAsk("bypassPermissions", false)).toBe("ask");
  expect(resolveAsk("default", true)).toBe("ask");
  expect(resolveAsk("plan", true)).toBe("ask");
  expect(resolveAsk("acceptEdits", false)).toBe("ask");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
