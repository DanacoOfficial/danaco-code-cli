// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/tests/config-status.test.ts
// Responsibility:   Testy konfiguracji aplikacji desktop (wartości domyślne, nadpisanie, błędne wartości) i modelu stanu połączenia pokazywanego w oknie.
// Dependencies:     bun:test; moduły config, engine-client, status; pakiet protocol.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { CONTRACT_VERSION } from "@danaco-code-cli/protocol/index.ts";
import { resolveDesktopConfig } from "../src/config.ts";
import { EngineConnectionError } from "../src/engine-client.ts";
import type { Handshake } from "../src/engine-client.ts";
import { connectedStatus, failedStatus } from "../src/status.ts";

test("the configuration has defaults for an empty environment", () => {
  expect(resolveDesktopConfig({})).toEqual({
    engineCommand: "danaco-code",
    engineArguments: ["--input-format", "stream-json", "--output-format", "stream-json"],
    handshakeTimeoutMs: 15000,
    stopTimeoutMs: 5000,
    windowWidth: 1100,
    windowHeight: 720,
  });
});

test("the variables DANACO_CODE_CLI_DESKTOP_* override the defaults", () => {
  const config = resolveDesktopConfig({
    DANACO_CODE_CLI_DESKTOP_ENGINE_COMMAND: "moj-silnik",
    DANACO_CODE_CLI_DESKTOP_ENGINE_ARGUMENTS: "--a, --b",
    DANACO_CODE_CLI_DESKTOP_HANDSHAKE_TIMEOUT_MS: "250",
    DANACO_CODE_CLI_DESKTOP_STOP_TIMEOUT_MS: "100",
    DANACO_CODE_CLI_DESKTOP_WINDOW_WIDTH: "800",
    DANACO_CODE_CLI_DESKTOP_WINDOW_HEIGHT: "600",
  });
  expect(config).toEqual({ engineCommand: "moj-silnik", engineArguments: ["--a", "--b"], handshakeTimeoutMs: 250, stopTimeoutMs: 100, windowWidth: 800, windowHeight: 600 });
});

test("a malformed number falls back to the default and a non-positive number is an error", () => {
  expect(resolveDesktopConfig({ DANACO_CODE_CLI_DESKTOP_WINDOW_WIDTH: "abc" }).windowWidth).toBe(1100);
  expect(() => resolveDesktopConfig({ DANACO_CODE_CLI_DESKTOP_HANDSHAKE_TIMEOUT_MS: "0" })).toThrow("DANACO_CODE_CLI_DESKTOP_HANDSHAKE_TIMEOUT_MS musi być liczbą dodatnią");
  expect(() => resolveDesktopConfig({ DANACO_CODE_CLI_DESKTOP_WINDOW_HEIGHT: "-5" })).toThrow("DANACO_CODE_CLI_DESKTOP_WINDOW_HEIGHT");
});

test("a blank engine command is an error", () => {
  expect(resolveDesktopConfig({ DANACO_CODE_CLI_DESKTOP_ENGINE_COMMAND: "" }).engineCommand).toBe("danaco-code");
  expect(() => resolveDesktopConfig({ DANACO_CODE_CLI_DESKTOP_ENGINE_COMMAND: "   " })).toThrow("nie może być pusta");
});

test("the status after a successful handshake carries the versions, the session and the model", () => {
  const handshake = {
    ready: { type: "system", subtype: "init", protocol_version: "1", danaco_code_version: "1.1.0", session_id: "s-1", model: "m-1", tools: ["Read"] },
    initialized: { type: "control_response", response: { subtype: "success", request_id: "h", response: { commands: [], agents: [], output_style: "default", models: [] } } },
  } as Handshake;
  expect(connectedStatus(handshake)).toEqual({
    state: "connected",
    contractVersion: CONTRACT_VERSION,
    engineVersion: "1.1.0",
    sessionId: "s-1",
    model: "m-1",
    label: "Połączono z silnikiem",
  });
});

test("the status after a failure carries the reason and no engine data", () => {
  const status = failedStatus(new EngineConnectionError("timeout", "Silnik nie odpowiedział."));
  expect(status).toEqual({
    state: "failed",
    contractVersion: CONTRACT_VERSION,
    engineVersion: null,
    sessionId: null,
    model: null,
    label: "Brak połączenia z silnikiem: Silnik nie odpowiedział.",
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
