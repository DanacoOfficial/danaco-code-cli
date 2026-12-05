// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/relay.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy trybu usługi dla aplikacji desktopowej: żądania `list_environments` i `set_default_environment`, żądanie `initialize` z polem `environment`, przekazywanie wiadomości i odpowiedzi na żądania uprawnień do sesji w chmurze oraz zachowanie przy końcu wejścia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { runCloudRelay } from "@danaco-code-cli/engine/cloud/relay.ts";
import { eventually, launchRunnerFor, lineQueue, startGateway } from "./support/helpers.ts";
import type { LaunchedRunner, Started } from "./support/helpers.ts";

let started: Started | undefined;
let runner: LaunchedRunner | undefined;

afterEach(async () => {
  await runner?.stop();
  runner = undefined;
  await started?.gateway.stop();
  started = undefined;
});

/** Ta funkcja zwraca wiersze wyjścia po sparsowaniu. */
function parsed(lines: string[]): Record<string, any>[] {
  return lines.map((line) => JSON.parse(line) as Record<string, any>);
}

test("the desktop application lists environments, sets the default one and starts a session in a chosen environment", async () => {
  started = startGateway();
  runner = launchRunnerFor(started, "env-windows");
  const input = lineQueue();
  const lines: string[] = [];
  const running = runCloudRelay({ api: started.client(), input: input.iterable, write: (line) => void lines.push(line), log: () => undefined, pollWaitMs: 100, drainMs: 5000 });

  input.push(JSON.stringify({ type: "control_request", request_id: "a1", request: { subtype: "list_environments" } }));
  await eventually(() => lines.length === 1, "lista środowisk");
  const listed = parsed(lines)[0]!;
  expect(listed["response"]["subtype"]).toBe("success");
  expect(listed["response"]["response"]["default_environment_id"]).toBe("env-linux");
  expect(listed["response"]["response"]["environments"].map((environment: { id: string }) => environment.id)).toEqual(["env-linux", "env-windows", "env-android", "env-studio"]);

  input.push(JSON.stringify({ type: "control_request", request_id: "a2", request: { subtype: "set_default_environment", environment_id: "env-studio" } }));
  await eventually(() => lines.length === 2, "ustawienie środowiska domyślnego");
  expect(started.gateway.defaultEnvironmentId).toBe("env-studio");

  input.push(JSON.stringify({ type: "control_request", request_id: "a3", request: { subtype: "initialize", environment: "env-windows" } }));
  await eventually(() => lines.length === 4, "inicjalizacja sesji");
  const init = parsed(lines).find((row) => row["subtype"] === "init")!;
  expect(init["environment"]["id"]).toBe("env-windows");
  const sessionId = init["session_id"] as string;
  expect(started.gateway.sessions.get(sessionId)!.environmentId).toBe("env-windows");
  expect(parsed(lines).find((row) => row["response"]?.request_id === "a3")!["response"]["response"]["session_id"]).toBe(sessionId);

  input.push(JSON.stringify({ type: "user", message: { role: "user", content: "witaj" }, parent_tool_use_id: null }));
  await eventually(() => lines.some((line) => line.includes("echo: witaj")), "odpowiedź sesji");

  input.push(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: "narzędzie:ls" }] }, parent_tool_use_id: null }));
  await eventually(() => lines.some((line) => line.includes("can_use_tool")), "żądanie uprawnienia");
  input.push(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "zadanie-1", response: { behavior: "allow", updatedInput: { command: "ls" } } } }));
  input.close();
  expect(await running).toBe(0);
  expect(lines.some((line) => line.includes("wynik: allow"))).toBe(true);
  expect(started.gateway.sessions.get(sessionId)!.status).not.toBe("archived");
});

test("the session uses the default environment when the first message arrives without initialization", async () => {
  started = startGateway();
  runner = launchRunnerFor(started);
  const input = lineQueue();
  const lines: string[] = [];
  const running = runCloudRelay({ api: started.client(), input: input.iterable, write: (line) => void lines.push(line), log: () => undefined, pollWaitMs: 100, drainMs: 5000 });
  input.push(JSON.stringify({ type: "user", message: { role: "user", content: "bez inicjalizacji" }, parent_tool_use_id: null }));
  input.close();
  expect(await running).toBe(0);
  expect(lines.some((line) => line.includes("echo: bez inicjalizacji"))).toBe(true);
  expect([...started.gateway.sessions.values()][0]!.environmentId).toBe("env-linux");
});

test("the environment named by the flag of the process is used and unsupported requests are refused", async () => {
  started = startGateway();
  runner = launchRunnerFor(started, "env-android");
  const input = lineQueue();
  const lines: string[] = [];
  const running = runCloudRelay({
    api: started.client(),
    input: input.iterable,
    write: (line) => void lines.push(line),
    log: () => undefined,
    environmentSelector: "android",
    pollWaitMs: 100,
    drainMs: 5000,
  });
  input.push(JSON.stringify({ type: "control_request", request_id: "b1", request: { subtype: "set_model", model: "x" } }));
  input.push(JSON.stringify({ type: "control_request", request_id: "b2", request: { subtype: "initialize" } }));
  input.push("to nie jest JSON");
  await eventually(() => lines.length >= 3, "odpowiedzi");
  input.push(JSON.stringify({ type: "control_request", request_id: "b3", request: { subtype: "end_session" } }));
  expect(await running).toBe(0);
  const rows = parsed(lines);
  expect(rows.find((row) => row["response"]?.request_id === "b1")!["response"]["error_code"]).toBe("unsupported_request");
  expect([...started.gateway.sessions.values()][0]!.environmentId).toBe("env-android");
  expect([...started.gateway.sessions.values()][0]!.status).toBe("archived");
});

test("an unreachable environment list is answered with an error row", async () => {
  started = startGateway({ withCloud: false });
  const input = lineQueue();
  const lines: string[] = [];
  const running = runCloudRelay({ api: started.client(), input: input.iterable, write: (line) => void lines.push(line), log: () => undefined, pollWaitMs: 50 });
  input.push(JSON.stringify({ type: "control_request", request_id: "c1", request: { subtype: "initialize" } }));
  input.close();
  expect(await running).toBe(0);
  const answer = parsed(lines).find((row) => row["response"]?.request_id === "c1")!;
  expect(answer["response"]["subtype"]).toBe("error");
  expect(answer["response"]["error"]).toContain("konto nie ma żadnych środowisk");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
