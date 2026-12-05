// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/launch.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy wejścia w tryby Danaco Environments i sterowania zdalnego z poziomu wiersza poleceń: komunikat „usługa niedostępna (do dokończenia)” bez adresu interfejsu, sesja w chmurze w trybie wydruku i w trybie usługi, dołączenie do istniejącej sesji oraz przeniesienie sesji flagą `--teleport`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { extractCloudArgs } from "@danaco-code-cli/engine/cloud/args.ts";
import { UNAVAILABLE_EXIT_CODE, PENDING_ELEMENTS } from "@danaco-code-cli/engine/cloud/endpoint.ts";
import { cloudEntryMode, looksLikeSessionId } from "@danaco-code-cli/engine/cloud/launch.ts";
import type { LaunchIo } from "@danaco-code-cli/engine/cloud/io.ts";
import { resetCloud } from "@danaco-code-cli/engine/cloud/runtime.ts";
import { launchRunnerFor, startGateway } from "./support/helpers.ts";
import type { LaunchedRunner, Started } from "./support/helpers.ts";

let started: Started | undefined;
let runner: LaunchedRunner | undefined;
let root = "";

afterEach(async () => {
  await resetCloud();
  await runner?.stop();
  runner = undefined;
  await started?.gateway.stop();
  started = undefined;
  if (root !== "") rmSync(root, { recursive: true, force: true });
  root = "";
});

/** Ta funkcja tworzy terminal procesu zbierający wyjście i czytający wejście z podanych wierszy. */
function captureIo(input: string[] = []): { io: LaunchIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { stdout: (text) => void out.push(text), stderr: (text) => void err.push(text), interactive: false, stdin: Readable.from(input) },
    out,
    err,
  };
}

/** Ta funkcja uruchamia wejście w tryby chmurowe dla podanych argumentów i zmiennych środowiska. */
function enter(argv: string[], env: Record<string, string>, io: LaunchIo) {
  const { argv: rest, cloud } = extractCloudArgs(argv);
  return cloudEntryMode(rest, cloud, () => env, "test", io);
}

/** Ta funkcja zwraca zmienne środowiska wskazujące na usługę testową z kluczem dostępu konta. */
function connected(extra: Record<string, string> = {}): Record<string, string> {
  return { ...started!.env, DANACO_CODE_CLI_ACCESS_KEY: started!.gateway.token, ...extra };
}

test("arguments without cloud flags continue without any side effect", async () => {
  const { io, out, err } = captureIo();
  const entry = await enter(["-p", "pytanie"], {}, io);
  expect(entry).toEqual({ kind: "continue", argv: ["-p", "pytanie"] });
  expect(out.concat(err)).toEqual([]);
});

test("every cloud mode without the interface address ends with the pending message naming the address", async () => {
  const invocations = [["--cloud", "zadanie", "-p"], ["--environment", "env-linux", "-p", "x"], ["--teleport", "ses-1"], ["runner"], ["remote-control", "telefon"]];
  for (const argv of invocations) {
    const { io, out, err } = captureIo();
    const entry = await enter(argv, { DANACO_CODE_CLI_ACCESS_KEY: "klucz" }, io);
    expect(entry).toEqual({ kind: "exit", code: UNAVAILABLE_EXIT_CODE });
    expect(err.join("")).toContain(`usługa niedostępna (do dokończenia): ${PENDING_ELEMENTS.apiUrl}`);
    expect(out).toEqual([]);
  }
});

test("a cloud flag with a description creates a session in the default environment and prints the answer in print mode", async () => {
  started = startGateway();
  runner = launchRunnerFor(started);
  const { io, out, err } = captureIo();
  const entry = await enter(["--cloud", "opis zadania", "-p"], connected(), io);
  expect(entry).toEqual({ kind: "exit", code: 0 });
  expect(out.join("")).toContain("echo: opis zadania");
  expect(err.join("")).toMatch(/Sesja ses\w+ działa w środowisku Linux; wznowisz ją poleceniem --cloud ses\w+\./);
  expect([...started.gateway.sessions.values()][0]!.environmentId).toBe("env-linux");
});

test("the environment flag chooses the machine of the new session", async () => {
  started = startGateway();
  runner = launchRunnerFor(started, "env-windows");
  const { io, out } = captureIo(["z potoku\n"]);
  const entry = await enter(["--environment", "Windows", "-p"], connected(), io);
  expect(entry).toEqual({ kind: "exit", code: 0 });
  expect(out.join("")).toContain("echo: z potoku");
  expect([...started.gateway.sessions.values()][0]!.environmentId).toBe("env-windows");
});

test("print mode without a message fails with the usage code", async () => {
  started = startGateway();
  const { io, err } = captureIo();
  const entry = await enter(["--cloud", "-p"], connected(), io);
  expect(entry).toEqual({ kind: "exit", code: 2 });
  expect(err.join("")).toContain("Nie podano wiadomości");
});

test("a cloud flag with the identifier of an existing session attaches to it", async () => {
  started = startGateway();
  runner = launchRunnerFor(started, "env-android");
  const existing = await started.client().createSession({ environmentId: "env-android", clientId: "phone-1" });
  const { io, out } = captureIo();
  const entry = await enter(["--cloud", existing.id, "-p", "dalej"], connected(), io);
  expect(entry).toEqual({ kind: "exit", code: 0 });
  expect(out.join("")).toContain("echo: dalej");
  expect(started.gateway.sessions.size).toBe(1);
});

test("the service mode answers the control requests of the desktop application on standard output", async () => {
  started = startGateway();
  const rows = [JSON.stringify({ type: "control_request", request_id: "d1", request: { subtype: "list_environments" } }) + "\n"];
  const { io, out } = captureIo(rows);
  const entry = await enter(["--cloud", "--input-format", "stream-json", "--output-format", "stream-json"], connected(), io);
  expect(entry).toEqual({ kind: "exit", code: 0 });
  const answer = JSON.parse(out.join("").trim()) as { response: { request_id: string; response: { environments: unknown[] } } };
  expect(answer.response.request_id).toBe("d1");
  expect(answer.response.response.environments).toHaveLength(4);
});

test("the teleport flag moves the cloud session to the device and asks Code CLI to resume it", async () => {
  started = startGateway();
  root = mkdtempSync(join(tmpdir(), "danaco-launch-"));
  const created = await started.client().createSession({ environmentId: "env-linux", clientId: "terminal-1", title: "Płatności" });
  started.gateway.sessions.get(created.id)!.history = [{ role: "user", content: "Co robi moduł płatności?" }];
  const { io, err } = captureIo();
  const entry = await enter(["--teleport", created.id, "--model", "m"], connected({ DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: root }), io);
  expect(entry.kind).toBe("continue");
  const argv = entry.kind === "continue" ? entry.argv : [];
  expect(argv.slice(0, 2)).toEqual(["--model", "m"]);
  expect(argv[2]).toBe("--resume");
  expect(argv[3]).toMatch(/^[0-9a-f-]{36}$/);
  expect(err.join("")).toContain(`Przeniesiono sesję ${created.id} na to urządzenie (1 wiadomości)`);
});

test("an identifier of a session differs from a description by its shape", () => {
  expect(looksLikeSessionId("ses0001abcd")).toBe(true);
  expect(looksLikeSessionId("napraw testy")).toBe(false);
  expect(looksLikeSessionId("fix")).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
