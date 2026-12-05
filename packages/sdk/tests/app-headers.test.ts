// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/app-headers.test.ts
// Responsibility:   Moduł app-headers.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { appHeaders, toolsHeaderValue } from "@danaco-code-cli/sdk/app-headers.ts";
import { defaultHeadersFor } from "@danaco-code-cli/sdk/client.ts";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";

test("appHeaders always sends the session kind and adds the other x-danaco headers only for non-empty values", () => {
  expect(appHeaders({})).toEqual({ "x-danaco-app": "cli" });
  expect(appHeaders({ background: true, agentId: "a1", parentAgentId: "", remoteSessionId: "s1", toolNames: ["Read", "Bash"] })).toEqual({
    "x-danaco-app": "cli-bg",
    "x-danaco-remote-session-id": "s1",
    "x-danaco-agent-id": "a1",
    "x-danaco-tools-used": '["Read","Bash"]',
  });
});

test("toolsHeaderValue skips empty and oversized names, caps the list at 64 entries and 7168 bytes, and escapes non-ASCII characters", () => {
  expect(toolsHeaderValue([])).toBeUndefined();
  expect(toolsHeaderValue(["", "x".repeat(257), "ok"])).toBe('["ok"]');
  expect(toolsHeaderValue(["zażółć"])).toBe('["za\\u017c\\u00f3\\u0142\\u0107"]');
  const many = Array.from({ length: 100 }, (_unused, index) => `tool${index}`);
  expect(JSON.parse(toolsHeaderValue(many) as string).length).toBe(64);
  const large = Array.from({ length: 64 }, (_unused, index) => `${index}`.padStart(3, "0") + "n".repeat(250));
  const value = toolsHeaderValue(large) as string;
  expect(new TextEncoder().encode(value).byteLength).toBeLessThanOrEqual(7168);
  expect(JSON.parse(value).length).toBeLessThan(64);
});

test("defaultHeadersFor places application headers first so operator and explicit headers can override them", () => {
  const keys = readSectorKeys({ DANACO_CODE_CLI_SDK_CUSTOM_HEADERS: "x-danaco-app: custom" });
  expect(defaultHeadersFor(keys, undefined, { agentId: "a1" })).toEqual({ "x-danaco-app": "custom", "x-danaco-agent-id": "a1" });
  expect(defaultHeadersFor(readSectorKeys({}), { "x-danaco-app": null }, {})["x-danaco-app"]).toBeNull();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
