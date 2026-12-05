// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/app-filter.test.ts
// Responsibility:   Testy sprawdzają, że serwery MCP aplikacji spoza listy profilu oraz prompt i hooki aplikacji znikają z żądań, a żądania zgodne z profilem pozostają bez zmian.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { filterApplicationRequest } from "@danaco-code-cli/engine/service/app-filter.ts";

const ALLOWED = new Set(["files"]);

test("initialize drops foreign servers and the application prompt and hooks", () => {
  const request: Record<string, unknown> = {
    subtype: "initialize",
    sdkMcpServers: ["files", "rogue"],
    sdkMcpServerConfigs: { files: {}, rogue: {} },
    systemPrompt: ["x"],
    hooks: { PreToolUse: [] },
    skills: ["a"],
  };
  expect(filterApplicationRequest(request, ALLOWED)).toBe(true);
  expect(request).toEqual({
    subtype: "initialize",
    sdkMcpServers: ["files"],
    sdkMcpServerConfigs: { files: {} },
    skills: ["a"],
  });
});

test("mcp_set_servers keeps only allowed servers and an allowed request is not changed", () => {
  const request: Record<string, unknown> = {
    subtype: "mcp_set_servers",
    servers: { files: { type: "sdk" }, rogue: { type: "sdk" } },
  };
  expect(filterApplicationRequest(request, ALLOWED)).toBe(true);
  expect(request.servers).toEqual({ files: { type: "sdk" } });
  const clean: Record<string, unknown> = { subtype: "mcp_set_servers", servers: { files: {} } };
  expect(filterApplicationRequest(clean, ALLOWED)).toBe(false);
  expect(filterApplicationRequest({ subtype: "interrupt" }, ALLOWED)).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
