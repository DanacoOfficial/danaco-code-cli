// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/tests/code-cli-client.test.ts
// Responsibility:   Testy połączenia aplikacji desktop z Code CLI: uzgodnienie z prawdziwym Code CLI uruchomionym ze źródeł (komunikaty zgodne z kontraktem) oraz błędy wykonania na Code CLI próbnych: brak programu, brak odpowiedzi, zakończenie procesu, komunikat niezgodny z kontraktem, nieobsługiwana wersja protokołu i odrzucenie żądania.
// Dependencies:     bun:test, node:fs, node:os, node:path, node:url; moduł engine-client; pakiet protocol.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACT_VERSION, isMessage, validateMessage } from "@danaco-code-cli/protocol/index.ts";
import { EngineClient, EngineConnectionError } from "../src/code-cli-client.ts";
import type { EngineClientOptions, EngineEvent } from "../src/code-cli-client.ts";

/** Punkt wejścia Code CLI (Code CLI) uruchamiany ze źródeł. */
const ENGINE_ENTRY = fileURLToPath(new URL("../../cli/src/cli.ts", import.meta.url));

/** To argumenty trybu usługi Code CLI. */
const SERVICE_ARGS = ["--input-format", "stream-json", "--output-format", "stream-json"] as const;

/** To limit czasu testów z prawdziwym Code CLI (uruchomienie procesu i uzgodnienie). */
const REAL_ENGINE_TIMEOUT_MS = 60000;

/** Skrypt Code CLI próbnego: zachowanie wybiera pierwszy argument. */
const FAKE_ENGINE = `
const readline = require("node:readline");
const mode = process.argv[2];
const ready = (version) => JSON.stringify({ type: "system", subtype: "init", protocol_version: version, danaco_code_version: "9.9.9", session_id: "fake-session", model: "fake-model", tools: ["Read"] });
const success = (id) => JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: id, response: { commands: [], agents: [], output_style: "default", models: [] } } });
if (mode === "exit") { process.stderr.write("Code CLI próbny kończy pracę"); process.exit(3); }
if (mode === "silent") { setInterval(() => undefined, 1000); }
if (mode === "garbage") { process.stdout.write("to nie jest json\\n"); setInterval(() => undefined, 1000); }
const rl = readline.createInterface({ input: process.stdin, terminal: false });
if (mode === "silent" || mode === "garbage") { rl.on("line", () => undefined); }
else rl.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type === "control_request") {
    const id = message.request_id;
    if (mode === "version") { process.stdout.write(ready("2") + "\\n" + success(id) + "\\n"); }
    else if (mode === "incomplete-ready") { process.stdout.write(JSON.stringify({ type: "system", subtype: "init", protocol_version: "1" }) + "\\n"); }
    else if (mode === "bad-response") { process.stdout.write(ready("1") + "\\n" + JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: id, response: { commands: "none" } } }) + "\\n"); }
    else if (mode === "reject") { process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: id, error: "nieobsługiwane żądanie" } }) + "\\n"); }
    else if (mode === "echo") { process.stdout.write(ready("1") + "\\n" + success(id) + "\\n" + JSON.stringify({ type: "stream_event", note: "dodatkowy wiersz" }) + "\\n"); }
    else { process.stdout.write(ready("1") + "\\n" + success(id) + "\\n"); }
  } else if (message.type === "user") {
    process.stdout.write(JSON.stringify({ type: "echo", content: message.message.content }) + "\\n");
  }
});
rl.on("close", () => process.exit(0));
`;

let directory = "";
let scriptPath = "";
const clients: EngineClient[] = [];

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "danaco-desktop-engine-"));
  scriptPath = join(directory, "fake-engine.cjs");
  writeFileSync(scriptPath, FAKE_ENGINE);
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.stop();
  rmSync(directory, { recursive: true, force: true });
});

/** To opcje uruchomienia Code CLI próbnego w podanym trybie. */
function fakeOptions(mode: string, overrides: Partial<EngineClientOptions> = {}): EngineClientOptions {
  return {
    command: process.execPath,
    args: [scriptPath, mode],
    env: { PATH: process.env["PATH"] ?? "", HOME: directory, TMPDIR: directory },
    cwd: directory,
    handshakeTimeoutMs: 10000,
    stopTimeoutMs: 3000,
    ...overrides,
  };
}

/** Łączy z Code CLI próbnym i zapamiętuje klienta do zamknięcia po teście. */
async function connectFake(mode: string, overrides: Partial<EngineClientOptions> = {}): Promise<EngineClient> {
  const client = await EngineClient.connect(fakeOptions(mode, overrides));
  clients.push(client);
  return client;
}

/** Oczekuje na błąd połączenia i zwraca go. */
async function failure(promise: Promise<unknown>): Promise<EngineConnectionError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof EngineConnectionError) return error;
    throw error;
  }
  throw new Error("oczekiwano błędu połączenia");
}

test("the desktop client handshakes with the real engine using messages of the contract", async () => {
  const client = await EngineClient.connect({
    command: process.execPath,
    args: [ENGINE_ENTRY, ...SERVICE_ARGS],
    env: { PATH: process.env["PATH"] ?? "", HOME: directory, TMPDIR: directory },
    cwd: directory,
    handshakeTimeoutMs: REAL_ENGINE_TIMEOUT_MS,
    stopTimeoutMs: 10000,
  });
  clients.push(client);
  const { ready, initialized } = client.handshake;
  expect(validateMessage("session_ready", ready)).toEqual({ valid: true });
  expect(validateMessage("initialize_response", initialized)).toEqual({ valid: true });
  expect(ready.protocol_version).toBe("1");
  expect(ready.session_id.length).toBeGreaterThan(0);
  expect(ready.tools.length).toBeGreaterThan(0);
  expect(initialized.response.request_id).toStartWith("handshake-");
  expect(CONTRACT_VERSION).toBe("1.0.0");
  expect(await client.stop()).toBe(0);
}, REAL_ENGINE_TIMEOUT_MS * 2);

test("the engine process ends when the client stops it and a second stop returns the same code", async () => {
  const client = await connectFake("ok");
  const first = await client.stop();
  expect(first).toBe(0);
  expect(await client.stop()).toBe(first);
});

test("a message of the contract is sent to the engine and the answer arrives as an event", async () => {
  const client = await connectFake("ok");
  const events: EngineEvent[] = [];
  client.onEvent((event) => events.push(event));
  client.send("user_message", { type: "user", message: { role: "user", content: "Cześć, Code CLI." }, parent_tool_use_id: null });
  await waitFor(() => events.length > 0);
  expect(events[0]).toEqual({ kind: "other", value: { type: "echo", content: "Cześć, Code CLI." } });
});

test("rows received right after the handshake are delivered to the first listener", async () => {
  const client = await connectFake("echo");
  const events: EngineEvent[] = [];
  client.onEvent((event) => events.push(event));
  await waitFor(() => events.length > 0);
  expect(events[0]).toEqual({ kind: "other", value: { type: "stream_event", note: "dodatkowy wiersz" } });
});

test("contract messages after the handshake are delivered with their kind", async () => {
  const client = await connectFake("ok");
  const events: EngineEvent[] = [];
  client.onEvent((event) => events.push(event));
  client.send("initialize_request", { type: "control_request", request_id: "second", request: { subtype: "initialize" } });
  await waitFor(() => events.some((event) => event.kind === "initialize_response"));
  expect(events.map((event) => event.kind)).toEqual(["session_ready", "initialize_response"]);
  const response = events.find((event) => event.kind === "initialize_response");
  expect(response !== undefined && response.kind !== "other" && isMessage("initialize_response", response.message)).toBe(true);
});

test("a message that breaks the contract is refused before it reaches the engine", async () => {
  const client = await connectFake("ok");
  const faulty = { type: "user", message: { role: "assistant", content: "x" }, parent_tool_use_id: null } as unknown as Parameters<typeof client.send<"user_message">>[1];
  expect(() => client.send("user_message", faulty)).toThrow("niezgodny z kontraktem");
});

test("sending after the connection was closed reports not_connected", async () => {
  const client = await connectFake("ok");
  await client.stop();
  let code = "";
  try {
    client.send("user_message", { type: "user", message: { role: "user", content: "x" }, parent_tool_use_id: null });
  } catch (error) {
    code = error instanceof EngineConnectionError ? error.code : "inny";
  }
  expect(code).toBe("not_connected");
});

test("a missing program of the engine is reported as spawn_failed", async () => {
  const error = await failure(EngineClient.connect(fakeOptions("ok", { command: "danaco-code-program-that-does-not-exist" })));
  expect(error.code).toBe("spawn_failed");
  expect(error.message).toContain("Nie udało się uruchomić Code CLI");
});

test("an engine that does not answer in time is reported as timeout", async () => {
  const error = await failure(EngineClient.connect(fakeOptions("silent", { handshakeTimeoutMs: 300 })));
  expect(error.code).toBe("timeout");
  expect(error.message).toContain("300 ms");
});

test("an engine that ends before the handshake is reported as exited with its error output", async () => {
  const error = await failure(EngineClient.connect(fakeOptions("exit")));
  expect(error.code).toBe("exited");
  expect(error.message).toContain("kod 3");
  expect(error.message).toContain("Code CLI próbny kończy pracę");
});

test("a row that is not JSON is reported as invalid_message", async () => {
  const error = await failure(EngineClient.connect(fakeOptions("garbage")));
  expect(error.code).toBe("invalid_message");
});

test("a readiness message that breaks the contract is reported with the faulty field", async () => {
  const error = await failure(EngineClient.connect(fakeOptions("incomplete-ready")));
  expect(error.code).toBe("invalid_message");
  expect(error.message).toContain("$.session_id: brak wymaganego pola");
});

test("a response that breaks the contract is reported as invalid_message", async () => {
  const error = await failure(EngineClient.connect(fakeOptions("bad-response")));
  expect(error.code).toBe("invalid_message");
  expect(error.message).toContain("Odpowiedź uzgodnienia niezgodna z kontraktem");
});

test("an engine that reports an unsupported protocol version is reported as incompatible_protocol", async () => {
  const error = await failure(EngineClient.connect(fakeOptions("version")));
  expect(error.code).toBe("incompatible_protocol");
  expect(error.message).toContain("protokół 2");
});

test("an error response of the engine is reported as rejected with its text", async () => {
  const error = await failure(EngineClient.connect(fakeOptions("reject")));
  expect(error.code).toBe("rejected");
  expect(error.message).toContain("nieobsługiwane żądanie");
});

/**
 * Czeka, aż warunek będzie spełniony, albo zgłasza błąd po upływie limitu.
 *
 * @param condition Funkcja sprawdzająca warunek.
 */
async function waitFor(condition: () => boolean): Promise<void> {
  const limit = Date.now() + 10000;
  while (!condition()) {
    if (Date.now() > limit) throw new Error("warunek nie został spełniony w limicie czasu");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
