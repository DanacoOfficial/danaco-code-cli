// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/e2e/native-session.test.ts
// Responsibility:   Próba całościowa sesji Code CLI z narzędziami natywnymi na zastępczym serwerze modelu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import type { Engine } from "@danaco-code-cli/engine/engine/index.ts";
import type { EngineHooks } from "@danaco-code-cli/engine/hooks/session-hooks.ts";
import { operatorHost } from "@danaco-code-cli/engine/operator/host.ts";
import type { Delivered } from "@danaco-code-cli/engine/tools/native-adapter/contract.ts";
import { nativeSessions } from "@danaco-code-cli/engine/tools/native-adapter/session.ts";
import { configureWorkflow, resetWorkflow } from "@danaco-code-cli/engine/tools/workflow/workflow-tool.ts";

type Row = Record<string, unknown>;
type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Row };

const SOURCE = ["export function alpha(): number {", "  return 1;", "}", "", "export function beta(): number {", "  return 2;", "}", ""].join("\n");
const SPANNING = { old_string: "  return 1;\n}\n\nexport function beta(): number {\n  return 2;", new_string: "  return 3;" };
/** Obliczenie trwające około sekundy; wynik zawiera znacznik nieobecny w treści wywołania. */
const COMPUTE = "total = sum(i * i for i in range(30000000))\nprint('slow-' + str(total % 2 + 2) + '-done')\n";
const FAKE_CLI = [
  'const emit = (event) => process.stdout.write(JSON.stringify(event) + "\\n");',
  'emit({ type: "system", subtype: "init", session_id: "cli-" + String(process.pid) });',
  "for await (const chunk of Bun.stdin.stream()) {",
  "  const text = new TextDecoder().decode(chunk).trim();",
  '  if (text === "") continue;',
  '  emit({ type: "result", subtype: "success", is_error: false, result: "child done", total_cost_usd: 0 });',
  "}",
].join("\n");

/** Proces sesji natywnej zleca długie obliczenie i trwa do zabicia; argumenty: moduł narzędzi natywnych, katalog sesji, katalog roboczy. */
const LOST_WORK = [
  "const [entry, session, cwd] = process.argv.slice(1);",
  "const { createNative } = await import(entry);",
  'const native = createNative({ env: { ...process.env, DANACO_SESSION: session }, cwd, origin: "res1" });',
  'const receipt = native.submit("Bash", { command: "timeout 9 seq 1 3000000000 | md5sum" });',
  'process.stdout.write(JSON.stringify({ accepted: receipt.accepted }) + "\\n");',
  "setInterval(() => {}, 1000);",
].join("\n");
const NATIVE_INDEX = join(import.meta.dir, "..", "..", "packages", "engine", "src", "tools", "native", "index.ts");

let dir = "";
let bodies: Row[] = [];
let script: Block[][] = [];
let server: ReturnType<typeof Bun.serve> | undefined;

function events(blocks: Block[]): Row[] {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const rows: Row[] = [{ type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage } }];
  blocks.forEach((block, index) => {
    const start = block.type === "text" ? { type: "text", text: "" } : { type: "tool_use", id: block.id, name: block.name, input: {} };
    const delta = block.type === "text" ? { type: "text_delta", text: block.text } : { type: "input_json_delta", partial_json: JSON.stringify(block.input) };
    rows.push({ type: "content_block_start", index, content_block: start }, { type: "content_block_delta", index, delta }, { type: "content_block_stop", index });
  });
  const stop = blocks.some((block) => block.type === "tool_use") ? "tool_use" : "end_turn";
  rows.push({ type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 2 } }, { type: "message_stop" });
  return rows;
}

/** Kolejne żądanie agenta dostaje kolejną odpowiedź scenariusza; asystenci nadzorujący dostają raport. */
function reply(body: Row): Response {
  const assistant = JSON.stringify(body["system"] ?? "").includes("# Asystent ");
  if (!assistant) bodies.push(body);
  const blocks = assistant ? [text("OK")] : (script.shift() ?? [text("report")]);
  const stream = events(blocks).map((row) => "event: " + String(row["type"]) + "\ndata: " + JSON.stringify(row) + "\n\n").join("");
  return new Response(stream, { headers: { "content-type": "text/event-stream", "request-id": "request-" + String(bodies.length) } });
}

function quietHooks(): EngineHooks {
  const hooks = {
    delivered: async () => [],
    registry: {},
    bind: () => {},
    run: async () => ({ notices: [], contexts: [], action: "allow" }),
    prompt: async (value: string) => ({ blocked: false, content: value }),
    wrapExecute: (execute: unknown) => execute,
    permissionRequest: async () => undefined,
    variables: () => ({}),
    attachTranscript: () => {},
  };
  return hooks as unknown as EngineHooks;
}

function call(id: string, name: string, input: Row): Block {
  return { type: "tool_use", id, name, input };
}

function text(value: string): Block {
  return { type: "text", text: value };
}

function blockText(content: unknown): string {
  return typeof content === "string" ? content : (content as Row[]).map((part) => String(part["text"] ?? "")).join("\n");
}

/** Funkcja dotyczy: wynik narzędzia o identyfikatorze wywołania z treści żądania modelu. */
function toolResult(body: Row | undefined, id: string): { text: string; isError: boolean } {
  const blocks = ((body?.["messages"] ?? []) as Row[]).flatMap((message) => (typeof message["content"] === "string" ? [] : (message["content"] as Row[])));
  const found = blocks.find((block) => block["type"] === "tool_result" && block["tool_use_id"] === id);
  if (found === undefined) throw new Error("no tool result for " + id);
  return { text: blockText(found["content"]), isError: found["is_error"] === true };
}

async function until<T>(probe: () => T | undefined | false, label: string, timeoutMs = 15000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = probe();
    if (found !== undefined && found !== false) return found;
    if (Date.now() > deadline) throw new Error("timeout: " + label);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Tura ze zdarzeń doręczenia po zakończonej turze, gdy wybudzenie zgłosi zdarzenia czekające na agenta. */
async function resumeWhenWoken(engine: Engine): Promise<void> {
  await until(() => engine.wake.pending(), "wake");
  const result = await engine.resume({}, new AbortController().signal);
  expect(result?.end).toBe("completed");
}

function environment(cli: string): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: dir,
    DANACO_CODE_CLI_CODE_CONFIG_DIR: join(dir, ".danaco"),
    DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco",
    USER: "tester",
    DANACO_CODE_CLI_ACCESS_KEY: "test-key",
    DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:" + String(server?.port),
    DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: join(dir, "sessions"),
    DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_THRESHOLD_MS: "150",
    DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_INTERVAL_MS: "150",
    DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: join(dir, "agents", "{user}"),
    DANACO_CODE_CLI_TOOLS_AGENTS_CLI_COMMAND: cli,
    DANACO_CODE_CLI_TOOLS_AGENTS_CLI_ARGS: "[]",
    DANACO_CODE_CLI_TOOLS_AGENTS_START_WAIT_S: "2",
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-e2e-"));
  bodies = [];
  script = [];
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => reply((await request.json()) as Row) });
});

afterEach(() => {
  server?.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

test("a Code CLI session with native tools: start listing, definitions on demand, background results, Operator role, queue and checkpoints", async () => {
  const file = join(dir, "kod.ts");
  writeFileSync(file, SOURCE);
  writeFileSync(join(dir, "compute.py"), COMPUTE);
  const engine = await createEngine({ env: environment("/bin/false"), cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
  const delivered: Array<{ item: Delivered; inContext: boolean }> = [];
  engine.onDelivery((item, inContext) => void delivered.push({ item, inContext }));
  const of = (type: string, tool: string) => delivered.filter(({ item }) => item.event.type === type && item.event.tool === tool);

  script = [[call("c1", "Bash", { command: "python3 compute.py" }), call("c2", "Read", { file_path: file })], [text("turn one")]];
  const started = Date.now();
  await engine.send("start", {}, new AbortController().signal, { follow: false });
  expect(Date.now() - started).toBeLessThan(1000);
  const first = bodies[0] ?? {};
  expect(JSON.stringify(first["system"])).toContain("Narzędzia wbudowane");
  expect(JSON.stringify(first["system"])).toContain("Bash");
  expect(((first["tools"] as Row[]).find((tool) => tool["name"] === "Bash") ?? {})["input_schema"]).toEqual({ type: "object" });
  expect(toolResult(bodies[1], "c1").text).toMatch(/^work-\d+$/);
  expect(JSON.stringify(bodies[1])).not.toContain("slow-2-done");

  await until(() => of("result", "Bash").length > 0, "slow result");
  expect(of("timer", "Bash").length).toBeGreaterThan(0);
  script = [
    [call("c3", "Bash", { command: "echo second-call" }), call("c4", "Edit", { file_path: file, ...SPANNING }), call("c5", "PromptQuery", { action: "add", content: "x" }), call("c6", "SessionRewind", { action: "list" })],
    [text("turn two")],
  ];
  await resumeWhenWoken(engine);
  expect(JSON.stringify(bodies[2])).toContain("slow-2-done");
  expect(toolResult(bodies[3], "c6").isError).toBe(true);

  await until(() => of("result", "Edit").length > 0 && of("result", "Bash").length > 1 && of("result", "PromptQuery").length > 0, "second results");
  const queued = of("result", "PromptQuery")[0]?.item.event;
  expect(queued?.type === "result" && queued.isError).toBe(true);
  expect(queued?.text).toContain("operator_required");
  expect(of("result", "Edit")[0]?.item.text).not.toContain("ALARM");
  expect(readFileSync(file, "utf8")).toBe(SOURCE.replace(SPANNING.old_string, SPANNING.new_string));
  expect(of("definition", "Bash").length).toBe(1);
  script = [[text("turn three")]];
  await resumeWhenWoken(engine);

  const host = operatorHost({ env: environment("/bin/false"), cwd: dir, session: engine.session, permission: async () => ({ behavior: "allow" }), emit: () => {} }, "terminal");
  expect(host.run("PromptQuery", { action: "add", content: "QUEUED-PROMPT from the Operator" }).accepted).toBe(true);
  script = [[text("turn four")]];
  await resumeWhenWoken(engine);
  expect(JSON.stringify(bodies.at(-1))).toContain("QUEUED-PROMPT from the Operator");

  const native = nativeSessions.get(engine.session.dir)?.native;
  const checkpoints = native?.executor.works().filter((work) => work.tool === "SessionCheckpoint" && work.state === "done") ?? [];
  expect(checkpoints.length).toBeGreaterThanOrEqual(2);
  expect(delivered.some(({ item, inContext }) => item.event.tool === "SessionCheckpoint" && inContext)).toBe(false);
  await engine.close("test finished");
}, 30000);

test("the queue of the Operator releases one message after every turn ended with the report while a task still runs in the background", async () => {
  Bun.spawnSync(["mkfifo", join(dir, "gate")]);
  const env = { ...environment("/bin/false"), DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_THRESHOLD_MS: "600000" };
  const engine = await createEngine({ env, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
  script = [[call("c1", "Bash", { command: "cat gate" })], [text("turn one")]];
  await engine.send("start", {}, new AbortController().signal, { follow: false });
  const native = nativeSessions.get(engine.session.dir)?.native;
  const running = () => native?.executor.works().filter((work) => work.tool === "Bash" && work.state === "running") ?? [];
  expect(running()).toHaveLength(1);

  const host = operatorHost({ env, cwd: dir, session: engine.session, permission: async () => ({ behavior: "allow" }), emit: () => {} }, "terminal");
  expect(host.run("PromptQuery", { action: "add", contents: ["QUEUED-ONE", "QUEUED-TWO"] }).accepted).toBe(true);
  script = [[text("turn two")]];
  await resumeWhenWoken(engine);
  expect(JSON.stringify(bodies.at(-1))).toContain("QUEUED-ONE");
  expect(JSON.stringify(bodies.at(-1))).not.toContain("QUEUED-TWO");

  script = [[text("turn three")]];
  await resumeWhenWoken(engine);
  expect(JSON.stringify(bodies.at(-1))).toContain("QUEUED-TWO");
  expect(running()).toHaveLength(1);
  await engine.close("test finished");
}, 30000);

test("the primitives of the parallel rebuild run in the background: receipt at once, result and the end of the child as delivery events", async () => {
  const cli = join(dir, "fake-cli.ts");
  writeFileSync(cli, "#!" + process.execPath + "\n" + FAKE_CLI, { mode: 0o700 });
  chmodSync(cli, 0o700);
  const engine = await createEngine({ env: environment(cli), cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
  const delivered: Delivered[] = [];
  engine.onDelivery((item) => void delivered.push(item));
  const result = (id: string) => delivered.find((item) => item.event.type === "result" && item.event.id === id);
  const task = "Inspect the repository tests and write a short report without changing any files.";
  script = [
    [call("a1", "Agent", { prompt: task, description: "e2e child", run_in_background: false }), call("t1", "TeamCreate", { team_name: "zespol-e2e" })],
    [call("w1", "Workflow", { script: "fanout", params: { prompts: [task] }, background: false })],
    [text("primitives done")],
  ];
  await engine.send("primitives", {}, new AbortController().signal, { follow: false });
  const tools = (bodies[0]?.["tools"] ?? []) as Array<{ name: string; input_schema: { properties?: Record<string, unknown> } }>;
  expect(tools.some((tool) => tool.name === "WaitForMcpServers")).toBe(false);
  expect(Object.keys(tools.find((tool) => tool.name === "Agent")?.input_schema.properties ?? {})).not.toContain("run_in_background");
  expect(Object.keys(tools.find((tool) => tool.name === "Workflow")?.input_schema.properties ?? {})).not.toContain("background");
  expect(toolResult(bodies[1], "a1").text).toMatch(/^host-\d+ \(wynik nadejdzie zdarzeniem doręczenia\)$/);
  expect(toolResult(bodies[1], "t1").text).toMatch(/^host-\d+ /);
  expect(toolResult(bodies[2], "w1").text).toMatch(/^host-\d+ /);
  const child = await until(() => result("sub-1"), "end of the child agent");
  expect(child.event.tool).toBe("Agent");
  expect(child.text).toContain("child done");
  expect(delivered.some((item) => item.event.type === "result" && item.event.tool === "Agent" && item.text.includes("started in the background"))).toBe(true);
  expect(delivered.some((item) => item.event.type === "result" && item.event.tool === "TeamCreate" && !item.event.isError)).toBe(true);
  await until(() => delivered.some((item) => item.event.type === "result" && item.event.tool === "Workflow"), "workflow result");
  await until(() => engine.wake.background() === 0, "no background work");
  expect(engine.wake.pending()).toBe(true);
  await engine.close("test finished");
}, 30000);

test("a slow workflow script returns its receipt at once and its result wakes the agent after the turn", async () => {
  const engine = await createEngine({ env: { ...environment("/bin/false"), DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_THRESHOLD_MS: "60000" }, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
  configureWorkflow({ scripts: { slow: () => new Promise((resolve) => setTimeout(() => resolve("slow script done"), 1500)) } });
  script = [[call("w1", "Workflow", { script: "slow" })], [text("waiting for the event")], [text("got it")]];
  const begin = performance.now();
  await engine.send("run slow", {}, new AbortController().signal, { follow: false });
  expect(performance.now() - begin).toBeLessThan(1400);
  expect(toolResult(bodies[1], "w1").text).toMatch(/^host-1 /);
  expect(engine.wake.background()).toBe(1);
  await resumeWhenWoken(engine);
  expect(JSON.stringify(bodies.at(-1))).toContain("slow script done");
  resetWorkflow();
  await engine.close("test finished");
}, 30000);

test("a host tool result above 1000 characters reaches the agent cut, with the full result in a file of the session directory", async () => {
  const engine = await createEngine({ env: environment("/bin/false"), cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
  const delivered: Delivered[] = [];
  engine.onDelivery((item) => void delivered.push(item));
  script = [[call("p1", "ListSkills", {})], [text("listed")]];
  await engine.send("list skills", {}, new AbortController().signal, { follow: false });
  const listed = await until(() => delivered.find((item) => item.event.type === "result" && item.event.tool === "ListSkills"), "skill list");
  if (listed.event.type !== "result") throw new Error("no result");
  expect(listed.event.chars).toBeGreaterThan(1000);
  expect(listed.event.resultPath.startsWith(engine.session.dir)).toBe(true);
  expect(listed.text).toContain("pełny wynik: " + listed.event.resultPath);
  expect(readFileSync(listed.event.resultPath, "utf8").length).toBe(listed.event.chars);
  await engine.close("test finished");
}, 30000);

test("resuming a session opens its native tools at once: a work lost with the killed process wakes the agent without an Operator message", async () => {
  const session = join(dir, "sessions", "res1");
  mkdirSync(session, { recursive: true });
  const saved = { version: 1, sessionId: "res1", model: "m", cwd: dir, savedAt: new Date().toISOString(), messages: [{ role: "user", content: "start" }, { role: "assistant", content: "started" }] };
  writeFileSync(join(session, "history.json"), JSON.stringify(saved), { mode: 0o600 });
  const child = Bun.spawn([process.execPath, "-e", LOST_WORK, NATIVE_INDEX, session, dir], { stdout: "pipe", stderr: "ignore" });
  const first = await child.stdout.getReader().read();
  expect(new TextDecoder().decode(first.value)).toContain('"accepted":true');
  child.kill("SIGKILL");
  await child.exited;
  const engine = await createEngine({ env: environment("/bin/false"), cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks(), launch: { kind: "resume", target: { sessionId: "res1" }, fork: false, persist: true } });
  script = [[text("noted the lost work")]];
  await resumeWhenWoken(engine);
  expect(JSON.stringify(bodies.at(-1))).toContain("ERR lost");
  await engine.close("test finished");
}, 30000);

test("native tools follow the plugin mechanism of Code CLI: an entry disabling a built-in plugin and the plugin switch remove its tools from the session", async () => {
  const offered = async (extra: Record<string, string>) => {
    bodies = [];
    script = [[text("ok")]];
    const engine = await createEngine({ env: { ...environment("/bin/false"), ...extra }, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
    await engine.send("hello", {}, new AbortController().signal, { follow: false });
    const names = engine.toolNames;
    await engine.close("test finished");
    const tools = ((bodies[0]?.["tools"] ?? []) as Array<{ name: string }>).map((tool) => tool.name);
    return { tools, names, system: JSON.stringify(bodies[0]?.["system"] ?? "") };
  };
  const all = await offered({});
  expect(all.tools).toContain("Read");
  expect(all.system).toContain("[files]");
  const withoutFiles = await offered({ DANACO_CODE_CLI_PLUGINS_ENABLED: "-files" });
  expect(withoutFiles.tools).not.toContain("Read");
  expect(withoutFiles.names).not.toContain("Read");
  expect(withoutFiles.system).not.toContain("[files]");
  expect(withoutFiles.tools).toContain("Bash");
  const switchedOff = await offered({ DANACO_CODE_CLI_PLUGINS: "false" });
  expect(switchedOff.tools).not.toContain("Bash");
  expect(switchedOff.tools).not.toContain("Skill");
  expect(switchedOff.system).not.toContain("Narzędzia wbudowane:");
}, 30000);

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
