// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/operator/commands.test.ts
// Responsibility:   Testy poleceń Operatora, ich wykonania w terminalu i w trybie usługi oraz kontraktu okien w protokole usługi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { CommandContext, CommandEffect } from "@danaco-code-cli/engine/commands/index.ts";
import { contextReport, modelWindowInfo, resolveCoreConfig } from "@danaco-code-cli/engine/core/index.ts";
import { runSlash } from "../../src/terminal/slash.ts";
import type { SlashHost } from "../../src/terminal/slash.ts";
import { operatorHost } from "@danaco-code-cli/engine/operator/host.ts";
import type { OperatorHost } from "@danaco-code-cli/engine/operator/host.ts";
import { sessionModel } from "@danaco-code-cli/engine/operator/models.ts";
import { OPERATOR_TOOLS, operatorSessions } from "@danaco-code-cli/engine/operator/session.ts";
import { attestOperatorChannel } from "@danaco-code-cli/engine/operator/signals.ts";
import type { MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";
import { OPERATOR_SUBTYPES, UploadFeed, contract, createOperatorRequests, isOperatorRow, operatorEventRow } from "@danaco-code-cli/engine/service/operator.ts";
import { nativeSessions } from "@danaco-code-cli/engine/tools/bridge/session.ts";
import type { Receipt } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import { modelStub, reply, simulate } from "../../../../packages/engine/tests/operator/support.ts";
import type { Simulated } from "../../../../packages/engine/tests/operator/support.ts";

const CONTEXT = { model: "m", permissionMode: "default", cwd: "/repo", sessionId: "s", danacoVersion: "1", protocolVersion: "1", tools: [], skills: [], slashCommands: [], mcpServers: [], memoryFiles: [], hooks: [], models: [], costUsd: 0, turns: 0, contextTokens: 0, contextLimit: 0 } satisfies CommandContext;

let sim: Simulated | undefined;

afterEach(async () => {
  await sim?.close();
  sim = undefined;
});

async function effectOf(line: string): Promise<CommandEffect | undefined> {
  const parsed = createBuiltinRegistry().parse(line);
  if (parsed === undefined) throw new Error("unknown command: " + line);
  return (await parsed.command.run(parsed.args, CONTEXT)).effect;
}

/** Funkcja dotyczy: host Operatora na symulowanej sesji z atestacją podanego kanału. */
function hostOf(current: Simulated): OperatorHost & { calls: Array<[string, Record<string, unknown>, string | undefined]> } {
  const attestation = attestOperatorChannel("service-control");
  const calls: Array<[string, Record<string, unknown>, string | undefined]> = [];
  const run = (tool: string, input: Record<string, unknown>, window?: string): Receipt => {
    calls.push([tool, input, window]);
    return window === undefined ? current.session.call(attestation, tool, input) : current.session.assistant(attestation, window as "subprom", input);
  };
  return { session: current.session, calls, run, command: (effect) => run(effect.tool, effect.input, effect.window) };
}

test("Operator commands map a typed line to a tool call with the Operator role", async () => {
  const cases: Array<[string, string, Record<string, unknown>, string?]> = [
    ["/queue add Uruchom testy i zrób rewizję", "PromptQuery", { action: "add", content: "Uruchom testy i zrób rewizję" }],
    ["/queue", "PromptQuery", { action: "list" }],
    ["/queue move prompt-2 1", "PromptQuery", { action: "move", item: "prompt-2", position: 1 }],
    ["/queue order prompt-2 prompt-1", "PromptQuery", { action: "order", items: ["prompt-2", "prompt-1"] }],
    ["/subprom compose niech poprawi test", "SubpromAssist", { action: "compose", content: "niech poprawi test" }, "subprom"],
    ["/subcor mode on_demand consent", "SubcorAssist", { action: "mode", mode: "on_demand", autonomy: "consent" }, "subcor"],
    ["/subver trigger periodic 15", "SubverAssist", { action: "trigger", trigger: "periodic", every_min: 15 }, "subver"],
    ["/subver", "SubverAssist", { action: "status" }, "subver"],
    ["/checkpoint create przed zmianą schematu", "SessionCheckpoint", { action: "create", label: "przed zmianą schematu" }],
    ["/checkpoint restore point-3 plan-1", "SessionCheckpoint", { action: "restore", checkpoint_id: "point-3", plan_id: "plan-1" }],
    ["/retry zrób to bez nowej zależności", "SessionRewind", { action: "retry", hint: "zrób to bez nowej zależności" }],
    ["/retry run plan-7", "SessionRewind", { action: "retry", plan_id: "plan-7" }],
    ["/rewind-change 3 dodaj test zamiast poprawki", "SessionRewind", { action: "change", turn: 3, message: "dodaj test zamiast poprawki" }],
    ["/rewind-change run plan-9", "SessionRewind", { action: "change", plan_id: "plan-9" }],
    ["/rewind-change", "SessionRewind", { action: "list" }],
    ["/workspace add /repo/drugi drugi write", "SessionWorkspace", { action: "add", path: "/repo/drugi", alias: "drugi", mode: "write" }],
    ["/attach add /tmp/a.png /tmp/b.pdf", "SessionAttach", { action: "add", paths: ["/tmp/a.png", "/tmp/b.pdf"] }],
    ["/voice speak Dzień dobry", "MediaVoice", { action: "speak", text: "Dzień dobry" }],
    ["/debug start /repo znajdź przyczynę błędu", "AgentDebug", { action: "start", repository: "/repo", goal: "znajdź przyczynę błędu" }],
  ];
  for (const [line, tool, input, window] of cases) {
    expect(await effectOf(line)).toEqual({ kind: "operatorTool", tool, input, ...(window === undefined ? {} : { window }) });
  }
  expect(await effectOf("/queue nieznane")).toBeUndefined();
  const tools = new Set(cases.map(([, tool]) => tool));
  for (const tool of OPERATOR_TOOLS) expect(tools.has(tool)).toBe(true);
});

test("the terminal runs an Operator command through the Operator host and reports its absence", async () => {
  const commands: unknown[] = [];
  const report = contextReport({ usedTokens: 0, model: modelWindowInfo(200000, 32000, "m", {}), setting: undefined, compactEnabled: true }, resolveCoreConfig({}));
  const engine = { model: "m", session: { id: "s", dir: "/tmp" }, toolNames: [], skills: [], programs: { servers: [] }, instructions: { files: () => [] }, context: () => report } as unknown as SlashHost["engine"];
  const base: SlashHost = { engine, registry: createBuiltinRegistry(), version: "1", cwd: "/repo" };
  const accepted = { accepted: true, id: "work-1", tool: "PromptQuery", command: "pause", state: "running", text: "work-1 PromptQuery.pause" } satisfies Receipt;
  const outcome = await runSlash({ ...base, operator: { command: (effect) => (commands.push(effect), accepted) } }, "/queue pause");
  expect(outcome).toEqual({ kind: "text", text: "work-1 PromptQuery.pause" });
  expect(commands).toEqual([{ kind: "operatorTool", tool: "PromptQuery", input: { action: "pause" } }]);
  expect(await runSlash(base, "/queue pause")).toEqual({ kind: "text", text: "Operator commands are not available in this session." });
});

test("the Operator host opens the native session of Code CLI and runs commands and window actions with the Operator role", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-operator-host-"));
  const views: unknown[] = [];
  try {
    const host = operatorHost({ env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir }, cwd: dir, session: { dir, id: "host-session" }, permission: async () => ({ behavior: "allow" }), emit: (view) => void views.push(view) }, "terminal");
    expect(host.session).toBe(operatorSessions.for(dir));
    const queued = host.command({ kind: "operatorTool", tool: "PromptQuery", input: { action: "add", content: "z terminala" } });
    expect(queued).toMatchObject({ accepted: true, tool: "PromptQuery", command: "add" });
    const window = host.command({ kind: "operatorTool", tool: "SubcorAssist", input: { action: "status" }, window: "subcor" });
    expect(window).toMatchObject({ accepted: true, tool: "SubcorAssist" });
    const native = nativeSessions.get(dir)?.native;
    expect(native?.isOperatorWork(queued.id ?? "")).toBe(true);
    expect(native?.assistants.owns(window.id ?? "")).toBe(true);
    expect(host.run("Write", { file_path: join(dir, "x"), content: "x" }).accepted).toBe(false);
  } finally {
    await nativeSessions.shutdown(dir, "test");
    operatorSessions.close(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the service protocol exposes window actions, switches and attachments as attested Operator requests", async () => {
  sim = simulate({ model: modelStub([], []) });
  const current = sim;
  const host = hostOf(current);
  const handle = createOperatorRequests(host);
  const described = handle({ subtype: "operator_contract" });
  expect(described).toEqual({ ok: true, response: contract() });
  expect(contract()).toMatchObject({ requests: OPERATOR_SUBTYPES, tools: OPERATOR_TOOLS, windows: [{ window: "subprom", tool: "SubpromAssist" }, { window: "subcor", tool: "SubcorAssist" }, { window: "subver", tool: "SubverAssist" }] });
  const queued = handle({ subtype: "operator_tool", tool: "PromptQuery", input: { action: "add", content: "z okna" } });
  expect(queued).toMatchObject({ ok: true, response: { receipt: { accepted: true, tool: "PromptQuery" } } });
  const switched = handle({ subtype: "operator_assistant", window: "subver", input: { action: "mode", mode: "on_demand" } });
  expect(switched).toMatchObject({ ok: true, response: { receipt: { accepted: true, tool: "SubverAssist" } } });
  await current.until(() => current.client.find((event) => event.channel === "assistant" && event.event.window === "subver" && event.event.type === "mode_changed"));
  expect(handle({ subtype: "operator_tool", tool: "Bash", input: { command: "true" } })).toMatchObject({ ok: true, response: { receipt: { accepted: false } } });
  expect(handle({ subtype: "operator_tool", input: {} })).toEqual({ ok: false, error: "operator_tool: tool must be a string" });
  expect(handle({ subtype: "operator_assistant", window: "subcor", input: [] })).toEqual({ ok: false, error: "operator_assistant: input must be an object" });
  expect(handle({ subtype: "operator_voice_frame", stream: "s1", frame: { type: "end" } })).toEqual({ ok: true, response: { delivered: false } });
  expect(createOperatorRequests(undefined)({ subtype: "operator_tool" })).toEqual({ ok: false, error: "Unsupported control request subtype: operator_tool", code: "unsupported_request" });
});

test("an upload announced by the client streams its chunks into the attachment and the agent learns about the file", async () => {
  sim = simulate();
  const current = sim;
  const handle = createOperatorRequests(hostOf(current));
  const started = handle({ subtype: "operator_attach", action: { kind: "upload", uploads: [{ upload: "u1", name: "dane.csv", size: 7 }], note: "pomiary" } });
  expect(started).toMatchObject({ ok: true, response: { receipt: { accepted: true, tool: "SessionAttach" } } });
  expect(handle({ subtype: "operator_upload_chunk", upload: "u1", data_base64: Buffer.from("a;b\n").toString("base64") })).toEqual({ ok: true });
  expect(handle({ subtype: "operator_upload_chunk", upload: "u1", data_base64: Buffer.from("1;2").toString("base64"), last: true })).toEqual({ ok: true });
  expect(handle({ subtype: "operator_upload_chunk", upload: "u1", data_base64: "" })).toMatchObject({ ok: false });
  const announced = await current.until(() => current.agent.find((event) => event.type === "operator"));
  expect(announced.text).toContain("Operator załączył plik");
  expect(announced.text).toContain("dane.csv");
  expect(handle({ subtype: "operator_attach", action: { kind: "paste", name: "schowek.txt", content_base64: Buffer.from("tekst").toString("base64") } })).toMatchObject({ ok: true });
  expect(handle({ subtype: "operator_attach", action: { kind: "drop", paths: "x" } })).toMatchObject({ ok: false });
});

test("upload chunks arrive in order, an input row is an Operator row only without foreign origin and events become system rows", async () => {
  const feed = new UploadFeed();
  const read = (async () => {
    const parts: string[] = [];
    for await (const chunk of feed.chunks()) parts.push(Buffer.from(chunk).toString());
    return parts;
  })();
  feed.push(Buffer.from("a"), false);
  await Promise.resolve();
  feed.push(Buffer.from("b"), true);
  expect(await read).toEqual(["a", "b"]);
  expect(isOperatorRow({ parent_tool_use_id: null })).toBe(true);
  expect(isOperatorRow({ parent_tool_use_id: null, isSynthetic: true })).toBe(false);
  expect(isOperatorRow({ parent_tool_use_id: null, origin: { kind: "task-notification" } })).toBe(false);
  expect(isOperatorRow({ parent_tool_use_id: "toolu_1" })).toBe(false);
  const row = operatorEventRow({ channel: "voice", event: { type: "state", session: "v1", state: "speaking" } }, "uuid-1", "session-1");
  expect(row).toEqual({ type: "system", subtype: "operator_event", channel: "voice", event: { type: "state", session: "v1", state: "speaking" }, uuid: "uuid-1", session_id: "session-1" });
});

test("the session model receives an image as multimodal content and refuses audio", async () => {
  sim = simulate();
  const file = join(sim.dir, "zrzut.png");
  writeFileSync(file, Buffer.from([137, 80, 78, 71]));
  const seen: MessageCreateParams[] = [];
  const model = sessionModel(() => modelStub([() => reply([{ type: "text", text: "Zrzut ekranu z błędem." }], "session-model")], seen));
  const signal = new AbortController().signal;
  expect(await model.describe({ kind: "image", path: file, mime: "image/png", question: "Co widać?" }, signal)).toEqual({ text: "Zrzut ekranu z błędem.", model: "session-model" });
  expect(seen[0]).toMatchObject({ model: "session-model", max_tokens: 777 });
  expect(seen[0]?.messages[0]?.content).toEqual([
    { type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from([137, 80, 78, 71]).toString("base64") } },
    { type: "text", text: "Co widać?" },
  ]);
  await expect(model.describe({ kind: "audio", path: file, mime: "audio/wav", question: "" }, signal)).rejects.toThrow("wyłącznie obraz");
  await expect(sessionModel(() => undefined).describe({ kind: "image", path: file, mime: "image/png", question: "" }, signal)).rejects.toThrow("nie jest podłączony");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
