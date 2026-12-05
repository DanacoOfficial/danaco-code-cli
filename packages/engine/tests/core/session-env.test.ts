// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/session-env.test.ts
// Responsibility:   Testy zmiennych środowiska sesji: rodzaj sesji, identyfikatory zdalne i katalog roboczy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { groupNames } from "@danaco-code-cli/config/index.ts";
import { SESSION, resolveSessionAppContext, sessionWorkingDirectory } from "@danaco-code-cli/engine/core/session-env.ts";

test("the session group exposes the head variable and short member names", () => {
  expect(groupNames(SESSION)).toEqual(["DANACO_CODE_CLI_SESSION", "DANACO_CODE_CLI_SESSION_KIND", "DANACO_CODE_CLI_SESSION_BACKGROUND_KIND", "DANACO_CODE_CLI_SESSION_CONTAINER_ID", "DANACO_CODE_CLI_SESSION_REMOTE_SESSION_ID"]);
});

test("an empty environment yields a foreground session without remote identifiers", () => {
  expect(resolveSessionAppContext({})).toEqual({ background: false });
});

test("the session is in the background only when the trimmed kind equals the background kind", () => {
  expect(resolveSessionAppContext({ DANACO_CODE_CLI_SESSION_KIND: " bg " }).background).toBe(true);
  expect(resolveSessionAppContext({ DANACO_CODE_CLI_SESSION_KIND: "BG" }).background).toBe(false);
  expect(resolveSessionAppContext({ DANACO_CODE_CLI_SESSION_KIND: "worker", DANACO_CODE_CLI_SESSION_BACKGROUND_KIND: "worker" }).background).toBe(true);
});

test("remote container and session identifiers are passed through only when set", () => {
  expect(resolveSessionAppContext({ DANACO_CODE_CLI_SESSION_CONTAINER_ID: "c-1", DANACO_CODE_CLI_SESSION_REMOTE_SESSION_ID: "s-9" })).toEqual({ background: false, remoteContainerId: "c-1", remoteSessionId: "s-9" });
  expect(resolveSessionAppContext({ DANACO_CODE_CLI_SESSION_CONTAINER_ID: "" })).toEqual({ background: false });
});

test("the working directory is hidden in a background session and null input stays null", () => {
  expect(sessionWorkingDirectory({}, "/work")).toBe("/work");
  expect(sessionWorkingDirectory({ DANACO_CODE_CLI_SESSION_KIND: "bg" }, "/work")).toBeNull();
  expect(sessionWorkingDirectory({}, null)).toBeNull();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
