// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/lifecycle-integration.test.ts
// Responsibility:   Test cyklu życia sesji Code CLI z wpiętymi sektorami: żądania modeli z tokenem użytkownika Danaco na adres interfejsu, krok provisioningu przy starcie oraz telemetria uruchamiana ze startem i zamykana z sesją.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import type { EngineHooks } from "@danaco-code-cli/engine/hooks/engine-hooks.ts";
import { createTelemetryProvider, resolveTelemetryConfig } from "@danaco-code-cli/engine/telemetry/index.ts";
import type { Exporter, LogRecord } from "@danaco-code-cli/engine/telemetry/index.ts";
import type { InstallOptions, InstallReport } from "@danaco-code-cli/engine/provisioning/index.ts";

type Row = Record<string, unknown>;

let dir = "";
let server: ReturnType<typeof Bun.serve> | undefined;
let seen: { path: string; authorization: string }[] = [];

function reply(): Response {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const rows: Row[] = [
    { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "done" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } },
    { type: "message_stop" },
  ];
  const text = rows.map((row) => "event: " + String(row["type"]) + "\ndata: " + JSON.stringify(row) + "\n\n").join("");
  return new Response(text, { headers: { "content-type": "text/event-stream", "request-id": "request-1" } });
}

function quietHooks(): EngineHooks {
  const hooks = {
    async delivered() {
      return [];
    },
    registry: {},
    bind: () => {},
    run: async () => ({ notices: [], contexts: [], action: "allow" }),
    prompt: async (text: string) => ({ blocked: false, content: text }),
    wrapExecute: (execute: unknown) => execute,
    permissionRequest: async () => undefined,
    variables: () => ({}),
    attachTranscript: () => {},
  };
  return hooks as unknown as EngineHooks;
}

function baseEnv(): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: dir,
    DANACO_CODE_CLI_CODE_CONFIG_DIR: join(dir, ".danaco"),
    DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco",
    DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: join(dir, "sessions"),
    DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED: "false",
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-lifecycle-"));
  seen = [];
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      seen.push({ path: new URL(request.url).pathname, authorization: request.headers.get("x-api-key") ?? request.headers.get("authorization") ?? "" });
      if (new URL(request.url).pathname === "/v1/messages") await request.json();
      return reply();
    },
  });
});

afterEach(() => {
  server?.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

test("the interface address with the Danaco user token sends only the bearer token to /v1/messages", async () => {
  const env = { ...baseEnv(), DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:" + String(server?.port), DANACO_CODE_CLI_ACCESS_KEY: "danaco-user-token" };
  const engine = await createEngine({ env, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
  const result = await engine.send("hello", {}, new AbortController().signal);
  expect(result).toMatchObject({ end: "completed" });
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((request) => request.path === "/v1/messages" && request.authorization === "Bearer danaco-user-token")).toBe(true);
  await engine.close("test finished");
});

test("without the interface address the start reports the pending state and without a login it asks for one", async () => {
  const noAddress = { ...baseEnv(), DANACO_CODE_CLI_ACCESS_KEY: "klucz" };
  await expect(createEngine({ env: noAddress, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() })).rejects.toThrow("brak adresu interfejsu danaco-code (do dokończenia)");
  const noLogin = { ...baseEnv(), DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:" + String(server?.port) };
  await expect(createEngine({ env: noLogin, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() })).rejects.toThrow("danaco-code login");
  expect(seen).toHaveLength(0);
});
test("a configured provisioning step runs before the session is created and a failure aborts the start", async () => {
  const manifest = JSON.stringify({ components: [{ id: "tool-a", version: "1.0.0", purpose: "test component", sizeBytes: 1, checksum: { algorithm: "sha256", value: "ab" } }] });
  const env = { ...baseEnv(), DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:" + String(server?.port), DANACO_CODE_CLI_ACCESS_KEY: "klucz", DANACO_CODE_CLI_PROVISIONING_MANIFEST_INLINE: manifest };
  const calls: InstallOptions[] = [];
  const report: InstallReport = { ok: true, components: [], installed: 0, alreadyPresent: 1, failed: 0 };
  const engine = await createEngine({
    env,
    cwd: dir,
    permission: async () => ({ behavior: "allow" }),
    hooks: quietHooks(),
    provisioning: { ensure: async (options) => (calls.push(options), report) },
  });
  expect(calls).toHaveLength(1);
  await engine.close("test finished");

  const failing = { ensure: async (): Promise<InstallReport> => Promise.reject(new Error("component not delivered")) };
  await expect(createEngine({ env, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks(), provisioning: failing })).rejects.toThrow("component not delivered");
});

test("telemetry records the session events and is flushed and shut down when the session closes", async () => {
  const logs: LogRecord[] = [];
  let shutdowns = 0;
  const exporter: Exporter = {
    exportLogs: (records) => void logs.push(...records),
    exportSpans() {},
    exportMetrics() {},
    forceFlush() {},
    shutdown: () => void (shutdowns += 1),
  };
  const telemetryEnv = { DANACO_CODE_CLI_TELEMETRY_ENABLED: "true", DANACO_CODE_CLI_TELEMETRY_LOGS_ENABLED: "true", DANACO_CODE_CLI_TELEMETRY_METRICS_FLUSH_MS: "0" };
  const telemetry = createTelemetryProvider(resolveTelemetryConfig(telemetryEnv), { exporter });
  const env = { ...baseEnv(), DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:" + String(server?.port), DANACO_CODE_CLI_ACCESS_KEY: "klucz" };
  const engine = await createEngine({ env, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks(), telemetry });
  await engine.send("hello", {}, new AbortController().signal);
  expect(shutdowns).toBe(0);
  await engine.close("test finished");
  expect(shutdowns).toBe(1);
  expect(logs.map((record) => record.body)).toContain("usage.settled");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
