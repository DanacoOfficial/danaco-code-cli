// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rodzajów sesji i schematów identyfikatorów: klasyfikacja id oraz wykrycie rodzaju sesji.

import { expect, test } from "bun:test";
import { classifyId, detectSessionKind, isKnownId } from "../../src/agents/sessions.ts";

test("classifyId recognises the agent, workflow, bridge, job and background id schemes", () => {
  expect(classifyId("agent-a0123456789abcdef")).toBe("agent");
  expect(classifyId("wf_0123abcd-123-7")).toBe("workflow");
  expect(classifyId("bridge-main_worker")).toBe("bridge");
  expect(classifyId("job-build-0123abcd")).toBe("job");
  expect(classifyId("bg-spare-0123abcd")).toBe("bg");
});

test("classifyId returns undefined and isKnownId is false for an unrecognised id", () => {
  expect(classifyId("not-an-id")).toBeUndefined();
  expect(isKnownId("not-an-id")).toBe(false);
  expect(isKnownId("agent-a0123456789abcdef")).toBe(true);
});

test("detectSessionKind reads the short DANACO_SESSION_KIND and defaults to interactive", () => {
  expect(detectSessionKind({ DANACO_SESSION_KIND: "bg" })).toBe("bg");
  expect(detectSessionKind({ DANACO_SESSION_KIND: "bridge" })).toBe("bridge");
  expect(detectSessionKind({})).toBe("interactive");
});

test("classifyId also recognises the short agent id and the numbered workflow id", () => {
  expect(classifyId("agent-a0123abc")).toBe("agent");
  expect(classifyId("wf-17")).toBe("workflow");
});
