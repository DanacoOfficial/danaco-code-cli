// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/runner.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy trybu „runner” uruchamianego na maszynach Danaco: rejestracja w bramie, pobranie przydzielonej sesji, uruchomienie procesu sesji w osobnym katalogu, przekazywanie zdarzeń, wiadomości i zatwierdzeń, zwolnienie sesji z powrotem maszyny do stanu początkowego oraz zgłaszanie błędów uruchomienia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodeApiClient } from "@danaco-code-cli/engine/cloud/client.ts";
import { UNAVAILABLE_EXIT_CODE } from "@danaco-code-cli/engine/cloud/endpoint.ts";
import type { SessionProcessFactory } from "@danaco-code-cli/engine/cloud/process.ts";
import { runRunner } from "@danaco-code-cli/engine/cloud/runner.ts";
import { eventually, fakeSessionFactory, startGateway } from "./support/helpers.ts";
import type { Started } from "./support/helpers.ts";

let started: Started | undefined;
let workDir = "";

afterEach(async () => {
  await started?.gateway.stop();
  started = undefined;
  if (workDir !== "") rmSync(workDir, { recursive: true, force: true });
  workDir = "";
});

/** Ta funkcja uruchamia program wykonawczy w tle i zwraca obietnicę kodu wyjścia oraz zebrane komunikaty. */
function launchRunner(factory: SessionProcessFactory): { done: Promise<number>; logs: string[]; abort: AbortController } {
  workDir = mkdtempSync(join(tmpdir(), "danaco-runner-"));
  const logs: string[] = [];
  const abort = new AbortController();
  const done = runRunner({
    api: started!.client(),
    factory,
    workDir,
    version: "test",
    log: (line) => logs.push(line),
    signal: abort.signal,
    pollWaitMs: 50,
    worker: { pollWaitMs: 100, heartbeatMs: 40 },
  });
  return { done, logs, abort };
}

/** Ta funkcja zwraca teksty odpowiedzi asystenta zebrane w zdarzeniach sesji. */
function replies(sessionId: string): string[] {
  const session = started!.gateway.sessions.get(sessionId)!;
  return session.events.flatMap((event) => {
    const message = event.payload["message"] as { content?: { text?: string }[] } | undefined;
    return event.kind === "output" && event.payload["type"] === "assistant" ? (message?.content ?? []).map((block) => block.text ?? "") : [];
  });
}

test("a session of a cloud environment is driven by the runner from creation to release", async () => {
  started = startGateway();
  started.gateway.resetAfterRelease = true;
  const run = launchRunner(fakeSessionFactory);
  const user: CodeApiClient = started.client();
  const created = await user.createSession({ environmentId: "env-linux", clientId: "terminal-1", model: "model-x" });
  expect(created.status).toBe("pending");

  await user.sendMessage(created.id, { clientId: "terminal-1", clientMessageId: "m1", text: "cześć" });
  await eventually(() => replies(created.id).includes("echo: cześć"), "odpowiedź na pierwszą wiadomość");

  const init = started.gateway.sessions.get(created.id)!.events.find((event) => event.payload["subtype"] === "init")!.payload;
  expect(init["marker"]).toBe("1");
  expect(String(init["cwd"])).toContain(created.id);
  expect((init["spec"] as Record<string, unknown>)["model"]).toBe("model-x");

  await user.sendMessage(created.id, { clientId: "terminal-1", clientMessageId: "m2", text: "narzędzie:ls" });
  await eventually(
    () => started!.gateway.sessions.get(created.id)!.events.some((event) => (event.payload["request"] as { subtype?: string } | undefined)?.subtype === "can_use_tool"),
    "żądanie uprawnienia",
  );
  expect(await user.sendApproval(created.id, { clientId: "terminal-1", requestId: "zadanie-1", behavior: "allow", updatedInput: { command: "ls" } })).toBe(true);
  await eventually(() => replies(created.id).includes("wynik: allow"), "wynik po zatwierdzeniu");

  await user.archiveSession(created.id);
  expect(await run.done).toBe(0);

  const runner = [...started.gateway.runners.values()][0]!;
  expect(runner.released).toEqual([{ sessionId: created.id, outcome: "completed", exitCode: 0 }]);
  expect(runner.deregistered).toBe(true);
  expect(runner.registration["max_sessions"]).toBe(1);
  expect(started.gateway.sessions.get(created.id)!.workerStates).toContain("requires_action");
  expect(started.gateway.sessions.get(created.id)!.heartbeats).toBeGreaterThan(0);
  expect(existsSync(join(workDir, created.id))).toBe(false);
  expect(run.logs.join("\n")).toContain("maszyna wraca do stanu początkowego");
});

test("the runner reports a crashed session and releases it as failed", async () => {
  started = startGateway();
  started.gateway.resetAfterRelease = true;
  const run = launchRunner(fakeSessionFactory);
  const user = started.client();
  const created = await user.createSession({ environmentId: "env-linux", clientId: "terminal-1" });
  await user.sendMessage(created.id, { clientId: "terminal-1", clientMessageId: "m1", text: "zakończ-błędem" });
  expect(await run.done).toBe(0);
  const runner = [...started.gateway.runners.values()][0]!;
  expect(runner.failures).toHaveLength(1);
  expect(runner.failures[0]).toMatchObject({ sessionId: created.id, kind: "crash" });
  expect(runner.released[0]).toMatchObject({ sessionId: created.id, outcome: "failed", exitCode: 3 });
});

test("the runner reports a setup failure when the session process cannot be created", async () => {
  started = startGateway();
  started.gateway.resetAfterRelease = true;
  const run = launchRunner(() => {
    throw new Error("brak miejsca na dysku");
  });
  const user = started.client();
  const created = await user.createSession({ environmentId: "env-linux", clientId: "terminal-1" });
  await eventually(() => [...started!.gateway.runners.values()][0]?.failures.length === 1, "zgłoszenie błędu uruchomienia");
  const runner = [...started.gateway.runners.values()][0]!;
  expect(runner.failures[0]).toMatchObject({ sessionId: created.id, kind: "setup", reason: "brak miejsca na dysku" });
  expect(runner.released).toHaveLength(0);
  run.abort.abort();
  expect(await run.done).toBe(0);
});

test("the runner stops and deregisters when it is interrupted", async () => {
  started = startGateway();
  const run = launchRunner(fakeSessionFactory);
  await eventually(() => started!.gateway.runners.size === 1, "rejestracja programu wykonawczego");
  run.abort.abort();
  expect(await run.done).toBe(0);
  expect([...started.gateway.runners.values()][0]!.deregistered).toBe(true);
});

test("the runner exits with the pending code and message when the interface address is empty", async () => {
  const logs: string[] = [];
  const code = await runRunner({
    api: new CodeApiClient({ env: {}, token: async () => "token" }),
    factory: fakeSessionFactory,
    workDir: tmpdir(),
    version: "test",
    log: (line) => logs.push(line),
  });
  expect(code).toBe(UNAVAILABLE_EXIT_CODE);
  expect(logs.join("\n")).toContain("usługa niedostępna (do dokończenia): adres interfejsu danaco-code");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
