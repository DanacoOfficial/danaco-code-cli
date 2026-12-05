// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/operator.test.ts
// Responsibility:   Testy wejścia Operatora w pętli trybu usługi: polecenia „/” z wiersza klienta, żądania `operator_*` i wiersze zdarzeń okien.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { OperatorHost } from "@danaco-code-cli/engine/operator/host.ts";
import { OperatorSession } from "@danaco-code-cli/engine/operator/session.ts";
import { readServiceConfig } from "@danaco-code-cli/engine/service/keys.ts";
import { runService } from "@danaco-code-cli/engine/service/runner.ts";
import type { ServiceOptions } from "@danaco-code-cli/engine/service/runner.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import type { VoiceClientPort } from "@danaco-code-cli/engine/tools/native/media/ports.ts";
import type { Receipt } from "@danaco-code-cli/engine/tools/native/core/index.ts";

type Row = Record<string, unknown>;

/** Wejście usługi z gotowych wierszy; `gate` wstrzymuje koniec wejścia do chwili zwolnienia. */
async function* lines(rows: Row[], gate: Promise<void>): AsyncGenerator<string> {
  for (const row of rows) yield JSON.stringify(row) + "\n";
  await gate;
}

function fakeHost(): { host: OperatorHost; calls: Array<[string, Record<string, unknown>, string | undefined]> } {
  const session = new OperatorSession({ dir: "/tmp/operator-service-test" });
  session.connect({ voiceClient: true });
  const calls: Array<[string, Record<string, unknown>, string | undefined]> = [];
  const run = (tool: string, input: Record<string, unknown>, window?: string): Receipt => {
    calls.push([tool, input, window]);
    return { accepted: true, id: "work-" + String(calls.length), tool, command: String(input["action"]), state: "running", text: "work-" + String(calls.length) + " " + tool };
  };
  return { host: { session, run, command: (effect) => run(effect.tool, effect.input, effect.window) }, calls };
}

async function serve(rows: Row[], host: OperatorHost | undefined, during: () => void = () => undefined): Promise<Row[]> {
  const written: Row[] = [];
  let counter = 0;
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const options: ServiceOptions = {
    input: lines(rows, gate),
    write: (text) => {
      for (const line of text.split("\n").filter(Boolean)) written.push(JSON.parse(line) as Row);
    },
    logError: () => undefined,
    config: readServiceConfig({}),
    clock: systemClock,
    version: "1.1.0",
    apiKeySource: "none",
    cwd: "/work",
    permissionMode: "default",
    includePartialMessages: false,
    replayUserMessages: false,
    maxTurns: 3,
    limits: () => ({ contextWindow: 200000, maxOutputTokens: 8192 }),
    newUuid: () => "u" + String(++counter),
    commands: createBuiltinRegistry(),
    createEngine: async () => ({ model: "s1", session: { id: "session-1", dir: "/tmp" }, toolNames: [], send: async () => ({ end: "completed", turns: 0, last: undefined }) }),
    ...(host === undefined ? {} : { operator: () => host }),
  };
  const done = runService(options);
  for (let attempt = 0; attempt < 200 && written.filter((row) => row["type"] === "result" || row["type"] === "control_response").length < rows.length; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  during();
  release();
  expect(await done).toBe(0);
  return written;
}

function outputs(rows: Row[]): unknown[] {
  return rows.filter((row) => row["subtype"] === "local_command_output").map((row) => row["content"]);
}

test("a slash command typed by the Operator runs with the Operator role and a synthetic row is refused", async () => {
  const { host, calls } = fakeHost();
  const typed = { type: "user", message: { role: "user", content: "/queue add Uruchom testy" }, parent_tool_use_id: null };
  const synthetic = { type: "user", message: { role: "user", content: "/queue clear" }, parent_tool_use_id: null, isSynthetic: true };
  const foreign = { type: "user", message: { role: "user", content: "/checkpoint restore point-1" }, parent_tool_use_id: null, origin: { kind: "channel" } };
  const rows = await serve([typed, synthetic, foreign], host);
  expect(calls).toEqual([["PromptQuery", { action: "add", content: "Uruchom testy" }, undefined]]);
  expect(outputs(rows)).toEqual(["work-1 PromptQuery", "Operator command rejected: the input does not come from the Operator channel.", "Operator command rejected: the input does not come from the Operator channel."]);
});

test("operator control requests reach the Operator host and window events are written as system rows", async () => {
  const { host, calls } = fakeHost();
  const emit = (): void => (host.session.services()["media_voice_client"] as VoiceClientPort).emit({ type: "state", session: "voice-1", state: "listening" });
  const rows = await serve(
    [
      { type: "control_request", request_id: "c1", request: { subtype: "operator_contract" } },
      { type: "control_request", request_id: "c2", request: { subtype: "operator_assistant", window: "subcor", input: { action: "mode", mode: "watch" } } },
    ],
    host,
    emit,
  );
  const responses = rows.filter((row) => row["type"] === "control_response").map((row) => row["response"] as Row);
  expect(responses[0]).toMatchObject({ subtype: "success", request_id: "c1", response: { requests: expect.arrayContaining(["operator_tool", "operator_assistant"]) } });
  expect(responses[1]).toMatchObject({ subtype: "success", request_id: "c2", response: { receipt: { accepted: true, tool: "SubcorAssist" } } });
  expect(calls).toEqual([["SubcorAssist", { action: "mode", mode: "watch" }, "subcor"]]);
  expect(rows.find((row) => row["subtype"] === "operator_event")).toMatchObject({ type: "system", channel: "voice", event: { type: "state", state: "listening" }, session_id: "session-1" });
});

test("without an Operator host the service refuses operator requests and commands", async () => {
  const rows = await serve([{ type: "control_request", request_id: "c1", request: { subtype: "operator_tool", tool: "PromptQuery", input: { action: "list" } } }, { type: "user", message: { role: "user", content: "/queue" }, parent_tool_use_id: null }], undefined);
  const response = rows.find((row) => row["type"] === "control_response")?.["response"] as Row;
  expect(response).toMatchObject({ subtype: "error", error: "Unsupported control request subtype: operator_tool" });
  expect(outputs(rows)).toEqual(["Operator command rejected: the input does not come from the Operator channel."]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
