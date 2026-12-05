// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/operator/assistants.test.ts
// Responsibility:   Testy połączeń asystentów bocznych: klient modelu przez bramę, strumień zdarzeń tury, sterowanie sesją główną, kontekst sesji głównej, harmonogram okresowy i pliki sterujące.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ASSISTANT_FILES, unpackAssistantFiles } from "@danaco-code-cli/engine/operator/assistant-files.ts";
import { assistantModel, wireParams } from "@danaco-code-cli/engine/operator/models.ts";
import { attestOperatorChannel } from "@danaco-code-cli/engine/operator/signals.ts";
import type { MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";
import { ModelFailure, PROFILES, PROGRAM_DIRECTORY, loadInstructions } from "@danaco-code-cli/engine/tools/native/sub-assist/index.ts";
import type { MainContextProvider, MainControl, MainEvent, ModelRequest } from "@danaco-code-cli/engine/tools/native/sub-assist/index.ts";
import { modelStub, reply, simulate, turnSignals } from "./support.ts";
import type { Simulated } from "./support.ts";

let sim: Simulated | undefined;

afterEach(async () => {
  await sim?.close();
  sim = undefined;
});

function request(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return { model: PROFILES.subcor.model, max_tokens: PROFILES.subcor.maxTokens, system: "system", skill: "skill", main_context: "kontekst", messages: [{ role: "user", content: "oceń" }], tools: [], ...overrides };
}

function windowEvents(current: Simulated, window: string): string[] {
  return current.client.flatMap((event) => (event.channel === "assistant" && event.event.window === window ? [event.event.type] : []));
}

test("the assistant model keeps the profile model and token limit and rejects any other request", async () => {
  const seen: MessageCreateParams[] = [];
  const port = modelStub([() => reply([{ type: "text", text: "wynik" }, { type: "tool_use", id: "call-1", name: "Read", input: { file_path: "/a" } }], PROFILES.subcor.model)], seen);
  const model = assistantModel(() => port);
  const chunks: string[] = [];
  const answer = await model.stream(
    request({
      messages: [
        { role: "user", content: "oceń" },
        { role: "assistant", content: "", tool_calls: [{ id: "call-0", name: "Stat", input: {} }] },
        { role: "tool", tool_call_id: "call-0", name: "Stat", content: "ok", is_error: false },
      ],
      tools: [{ name: "Read", description: "czyta", input_schema: { type: "object", properties: {} } }],
    }),
    (text) => void chunks.push(text),
    new AbortController().signal,
  );
  expect(answer).toEqual({ text: "wynik", tool_calls: [{ id: "call-1", name: "Read", input: { file_path: "/a" } }], model: PROFILES.subcor.model });
  expect(chunks).toEqual(["wynik"]);
  expect(seen[0]).toMatchObject({ model: PROFILES.subcor.model, max_tokens: PROFILES.subcor.maxTokens, system: [{ type: "text", text: "system" }, { type: "text", text: "skill" }] });
  expect(seen[0]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "user"]);
  expect(seen[0]?.tools?.map((tool) => tool.name)).toEqual(["Read"]);
  expect(() => wireParams(request({ model: "session-model" }))).toThrow(ModelFailure);
  expect(() => wireParams(request({ max_tokens: 9999 }))).toThrow(ModelFailure);
  await expect(assistantModel(() => undefined).stream(request(), () => undefined, new AbortController().signal)).rejects.toThrow(ModelFailure);
  expect(seen).toHaveLength(1);
});

test("the six control files are built in and unpack into the layout of the assistant profiles", () => {
  const directory = mkdtempSync(join(tmpdir(), "danaco-assistant-files-"));
  try {
    expect(Object.keys(ASSISTANT_FILES)).toHaveLength(6);
    unpackAssistantFiles(directory);
    for (const profile of Object.values(PROFILES)) {
      expect(loadInstructions(profile, directory)).toEqual(loadInstructions(profile, PROGRAM_DIRECTORY));
      expect(ASSISTANT_FILES[profile.systemFile]).toBe(readFileSync(join(PROGRAM_DIRECTORY, profile.systemFile), "utf8"));
      expect(ASSISTANT_FILES[profile.skillFile]).toBe(readFileSync(join(PROGRAM_DIRECTORY, profile.skillFile), "utf8"));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("main session services are offered only after the loop and the model are connected", () => {
  sim = simulate({ loop: false });
  const offered = Object.keys(sim.session.services());
  expect(offered).toEqual(expect.arrayContaining(["sub_assist_window", "attach_source", "attach_window", "media_voice_client"]));
  for (const name of ["sub_assist_model", "sub_assist_main_stream", "sub_assist_main_control", "sub_assist_main_context", "media_model", "media_voice_agent"]) expect(offered).not.toContain(name);
});

test("main control forwards assistant messages and stops to the loop and the context provider reads the main session", async () => {
  sim = simulate({ model: modelStub([], []) });
  const services = sim.session.services();
  const control = services["sub_assist_main_control"] as MainControl;
  const meta = { window: "subver" as const, intervention_id: "intervention-1", agreement_id: null, rule_id: null, basis: "polecenie Operatora" };
  await control.message("popraw test", meta);
  await control.stopTurn("naruszenie", meta);
  expect(sim.loop.messages).toEqual([{ text: "popraw test", origin: { source: "assistant", label: "subver" } }]);
  expect(sim.loop.stops).toEqual(["turn:naruszenie"]);
  const context = await (services["sub_assist_main_context"] as MainContextProvider).snapshot();
  expect(context).toMatchObject({ cwd: "/repo", instructions: "instrukcje projektu", conversation: [{ role: "operator", text: "zrób porządek" }] });
});

test("the prompt assistant window works through the gateway model with the model and limit of its profile", async () => {
  const seen: MessageCreateParams[] = [];
  sim = simulate({ model: modelStub([() => reply([{ type: "text", text: "<prompt>Popraw test terminów.</prompt>" }], PROFILES.subprom.model)], seen) });
  const current = sim;
  const operator = attestOperatorChannel("service-control");
  const receipt = current.session.assistant(operator, "subprom", { action: "compose", content: "niech poprawi ten test" });
  expect(receipt.accepted).toBe(true);
  await current.until(() => (windowEvents(current, "subprom").includes("proposal") ? true : undefined));
  expect(seen[0]).toMatchObject({ model: PROFILES.subprom.model, max_tokens: PROFILES.subprom.maxTokens });
  expect(seen[0]?.system).toEqual([
    { type: "text", text: loadInstructions(PROFILES.subprom).system },
    { type: "text", text: loadInstructions(PROFILES.subprom).skill },
  ]);
  expect(JSON.stringify(seen[0]?.messages)).toContain("zrób porządek");
  expect(current.agent.some((event) => event.id === receipt.id)).toBe(false);
  expect(current.native.assistants.owns(receipt.id ?? "")).toBe(true);
});

test("the coordinator reacts to the turn event stream and the verifier to the end of the turn, each on its own model", async () => {
  const seen: MessageCreateParams[] = [];
  sim = simulate({ model: modelStub([], seen) });
  const current = sim;
  const operator = attestOperatorChannel("service-control");
  const added = current.session.assistant(operator, "subcor", { action: "ledger_add", kind: "scope", content: "Zmiany wyłącznie w /repo/a.", rule: { type: "write_scope", allow: ["/repo/a"] } });
  expect(added.accepted).toBe(true);
  await current.until(() => (windowEvents(current, "subcor").includes("ledger_changed") ? true : undefined));
  const events: MainEvent[] = [];
  current.session.stream.subscribe((event) => void events.push(event));
  const turn = turnSignals(1);
  const input = { file_path: "/repo/b/x.ts", content: "x" };
  for (const signal of [...turn.start("dodaj plik"), turn.call("c1", "Write", input), turn.result("c1", "Write", input, "zapisano"), turn.text("gotowe")]) current.session.accept(signal);
  await current.until(() => (windowEvents(current, "subcor").includes("rule_violation") ? true : undefined));
  current.session.accept(turn.end("gotowe"));
  expect(events.map((event) => [event.seq, event.turn, event.kind])).toEqual([
    [1, 1, "turn_start"],
    [2, 1, "operator_message"],
    [3, 1, "tool_call"],
    [4, 1, "tool_result"],
    [5, 1, "agent_text"],
    [6, 1, "turn_end"],
  ]);
  expect(events[2]).toMatchObject({ tool: "Write", call_id: "c1", side_effects: "write", paths: ["/repo/b/x.ts"] });
  expect(events[5]).toMatchObject({ text: "gotowe" });
  await current.until(() => (seen.some((params) => params.model === PROFILES.subver.model) ? true : undefined));
  const verifier = seen.find((params) => params.model === PROFILES.subver.model);
  expect(verifier?.max_tokens).toBe(PROFILES.subver.maxTokens);
  expect(seen.every((params) => Object.values(PROFILES).some((profile) => profile.model === params.model && profile.maxTokens === params.max_tokens))).toBe(true);
});

test("the periodic trigger of an assistant is scheduled on the periodic signals of the session", async () => {
  sim = simulate({ model: modelStub([], []) });
  const current = sim;
  const operator = attestOperatorChannel("terminal");
  current.session.assistant(operator, "subcor", { action: "trigger", trigger: "periodic", every_min: 15 });
  const signal = await current.until(() => current.native.executor.deferred().find((record) => record.signal === true));
  expect(signal).toMatchObject({ name: "sub-assist-subcor", everyMs: 15 * 60_000 });
  expect(current.native.executor.deferred().filter((record) => record.signal === true)).toHaveLength(1);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
