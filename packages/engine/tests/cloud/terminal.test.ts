// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/terminal.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy prowadzenia sesji Danaco Environments z terminala: sesja w środowisku chmury obsługiwana przez program wykonawczy uruchomiony w teście, tryb wydruku, tryb interaktywny z zatwierdzaniem działań, zgłaszanie obecności klienta oraz opis zdarzeń wyjścia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { renderRow, runCloudTerminal } from "@danaco-code-cli/engine/cloud/terminal.ts";
import { eventually, launchRunnerFor, startGateway } from "./support/helpers.ts";
import type { LaunchedRunner, Started } from "./support/helpers.ts";

let started: Started | undefined;
let runner: LaunchedRunner | undefined;

afterEach(async () => {
  await runner?.stop();
  runner = undefined;
  await started?.gateway.stop();
  started = undefined;
});

test("print mode sends one message and prints the answer of the session in the cloud environment", async () => {
  started = startGateway();
  runner = launchRunnerFor(started);
  const api = started.client();
  const session = await api.createSession({ environmentId: "env-linux", clientId: "terminal-1" });
  const output: string[] = [];
  const code = await runCloudTerminal({
    api,
    io: { write: (text) => void output.push(text) },
    session,
    mode: "print",
    firstMessage: "pytanie",
    clientId: "terminal-1",
    pollWaitMs: 100,
  });
  expect(code).toBe(0);
  expect(output.join("")).toContain("echo: pytanie");
  expect(output.join("")).toContain("[success]");
  expect(started.gateway.sessions.get(session.id)!.presence.size).toBe(0);
});

test("print mode denies an action when no operator is available and still ends the turn", async () => {
  started = startGateway();
  runner = launchRunnerFor(started);
  const api = started.client();
  const session = await api.createSession({ environmentId: "env-linux", clientId: "terminal-1" });
  const output: string[] = [];
  const code = await runCloudTerminal({ api, io: { write: (text) => void output.push(text) }, session, mode: "print", firstMessage: "narzędzie:rm -rf x", pollWaitMs: 100 });
  expect(code).toBe(0);
  expect(output.join("")).toContain("wynik: deny");
});

test("print mode without a message fails", async () => {
  started = startGateway();
  const api = started.client();
  const session = await api.createSession({ environmentId: "env-linux", clientId: "terminal-1" });
  expect(await runCloudTerminal({ api, io: { write: () => undefined }, session, mode: "print", pollWaitMs: 50 })).toBe(1);
});

test("interactive mode asks for approvals, reports presence and leaves the session running in the cloud", async () => {
  started = startGateway();
  runner = launchRunnerFor(started);
  const api = started.client();
  const session = await api.createSession({ environmentId: "env-linux", clientId: "terminal-1" });
  const output: string[] = [];
  const questions: string[] = [];
  const answers = ["narzędzie:ls", "y", "/exit"];
  const code = await runCloudTerminal({
    api,
    io: {
      write: (text) => void output.push(text),
      ask: async (question) => {
        questions.push(question);
        if (question.startsWith("Zezwolić")) await eventually(() => started!.gateway.sessions.get(session.id)!.presence.has("terminal-1"), "obecność klienta");
        return answers.shift() ?? "/exit";
      },
    },
    session,
    mode: "interactive",
    clientId: "terminal-1",
    pollWaitMs: 100,
    presenceMs: 30,
  });
  expect(code).toBe(0);
  expect(questions.some((question) => question.startsWith("Zezwolić na Bash(ls)?"))).toBe(true);
  expect(output.join("")).toContain("wynik: allow");
  const stored = started.gateway.sessions.get(session.id)!;
  expect(stored.presence.size).toBe(0);
  expect(stored.status).not.toBe("archived");
});

test("a message sent by another client is shown in the terminal", async () => {
  started = startGateway();
  runner = launchRunnerFor(started);
  const api = started.client();
  const session = await api.createSession({ environmentId: "env-linux", clientId: "terminal-1" });
  const output: string[] = [];
  const phone = started.client();
  const running = runCloudTerminal({
    api,
    io: {
      write: (text) => void output.push(text),
      ask: async () => {
        await phone.sendMessage(session.id, { clientId: "phone-1", clientMessageId: "m1", text: "z telefonu" });
        await eventually(() => output.join("").includes("[inny klient] > z telefonu") && output.join("").includes("echo: z telefonu"), "wiadomość z telefonu");
        return "/exit";
      },
    },
    session,
    mode: "interactive",
    clientId: "terminal-1",
    pollWaitMs: 100,
  });
  expect(await running).toBe(0);
});

test("output rows are described as text, turn ends and approval requests", () => {
  expect(renderRow({ type: "assistant", message: { content: [{ type: "text", text: "Gotowe." }, { type: "tool_use", name: "Read", input: { path: "a.ts" } }] } })).toEqual({
    text: "Gotowe.\n● Read(a.ts)\n",
    turnEnded: false,
    succeeded: true,
  });
  expect(renderRow({ type: "result", subtype: "error_max_turns" })).toEqual({ text: "[error_max_turns]\n", turnEnded: true, succeeded: false });
  const approval = renderRow({ type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } });
  expect(approval?.approval).toEqual({ requestId: "r1", tool: "Bash", summary: "ls", input: { command: "ls" } });
  expect(renderRow({ type: "system", subtype: "init" })).toBeUndefined();
  expect(renderRow({ type: "stream_event" })).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
