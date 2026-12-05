// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/classifier-port.test.ts
// Responsibility:   Testy portu modelu klasyfikatora: zapytanie, błędy portu i port podpinany po utworzeniu klienta.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { classifierModelPort, lateClassifierPort } from "@danaco-code-cli/engine/engine/classifier-port.ts";
import type { CreateMessage } from "@danaco-code-cli/engine/engine/classifier-port.ts";
import type { Message, MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";
import { createWorkspace, request, runtimeIn } from "../permissions/gate-fixture.ts";

const workspace = createWorkspace();
afterAll(() => workspace.cleanup());

const ASKED = { model: "", system: "classifier rules", prompt: "<action>ls</action>", maxTokens: 64 };

function reply(...blocks: Message["content"]): Message {
  return { id: "m1", type: "message", role: "assistant", model: "session-model", content: blocks, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } as Message;
}

test("the port sends one user message with the system text and returns the text of the reply", async () => {
  const seen: MessageCreateParams[] = [];
  const create: CreateMessage = async (params) => {
    seen.push(params);
    return reply({ type: "text", text: "<block>no" } as never, { type: "text", text: "</block>" } as never);
  };
  const port = classifierModelPort(create, () => "session-model");
  const signal = new AbortController().signal;
  expect(await port.complete(ASKED, signal)).toEqual({ ok: true, value: "<block>no</block>" });
  expect(await port.complete({ ...ASKED, model: "classifier-model" }, signal)).toEqual({ ok: true, value: "<block>no</block>" });
  expect(seen).toEqual([
    { model: "session-model", max_tokens: 64, system: "classifier rules", messages: [{ role: "user", content: "<action>ls</action>" }] },
    { model: "classifier-model", max_tokens: 64, system: "classifier rules", messages: [{ role: "user", content: "<action>ls</action>" }] },
  ]);
});

test("a reply without text, a failed call and an aborted call are port errors, never a verdict", async () => {
  const signal = new AbortController().signal;
  const empty = classifierModelPort(async () => reply({ type: "tool_use", id: "t", name: "x", input: {} } as never), () => "m");
  expect(await empty.complete(ASKED, signal)).toEqual({ ok: false, error: { code: "failed", message: "the classifier model returned no text" } });
  const failing = classifierModelPort(async () => Promise.reject(new Error("upstream 529")), () => "m");
  expect(await failing.complete(ASKED, signal)).toEqual({ ok: false, error: { code: "failed", message: "upstream 529" } });
  const thrown = classifierModelPort(async () => Promise.reject("plain text"), () => "m");
  expect(await thrown.complete(ASKED, signal)).toEqual({ ok: false, error: { code: "failed", message: "plain text" } });
  const controller = new AbortController();
  controller.abort();
  expect((await failing.complete(ASKED, controller.signal)).ok ? "" : "aborted").toBe("aborted");
  const aborted = await failing.complete(ASKED, controller.signal);
  expect(aborted.ok ? "" : aborted.error.code).toBe("aborted");
});

test("the late port is unavailable until it is bound and then delegates", async () => {
  const late = lateClassifierPort();
  const signal = new AbortController().signal;
  const before = await late.port.complete(ASKED, signal);
  expect(before.ok ? "" : before.error.code).toBe("unavailable");
  late.bind(classifierModelPort(async () => reply({ type: "text", text: "<block>yes</block>" } as never), () => "m"));
  expect(await late.port.complete(ASKED, signal)).toEqual({ ok: true, value: "<block>yes</block>" });
});

test("auto mode asks the operator until the late port is bound and follows the classifier afterwards", async () => {
  const late = lateClassifierPort();
  const env = { DANACO_CODE_CLI_PERMISSION_CLASSIFIER_ENABLED: "true", DANACO_CODE_CLI_PERMISSION_MODE_DEFAULT: "auto" };
  const runtime = runtimeIn(workspace, env, { classifierPort: late.port });
  const install = request({ tool: "Bash", sideEffects: "exec", input: { command: "npm install" }, command: "npm install" });
  const unbound = await runtime.evaluate(install);
  expect(unbound).toMatchObject({ behavior: "ask", checkIncomplete: true });
  let verdict = "<block>no</block>";
  late.bind(classifierModelPort(async () => reply({ type: "text", text: verdict } as never), () => "m"));
  expect((await runtime.evaluate(install)).reason.mode).toBe("auto");
  verdict = "<block>yes</block><reason>installs unreviewed packages</reason>";
  const blocked = await runtime.evaluate(install);
  expect(blocked).toMatchObject({ behavior: "deny", reason: { type: "safetyCheck" } });
  verdict = "maybe";
  expect((await runtime.evaluate(install)).behavior).toBe("ask");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
