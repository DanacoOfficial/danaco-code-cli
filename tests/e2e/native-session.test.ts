// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Próba całościowa sesji Code CLI z narzędziami natywnymi na zastępczym serwerze modelu.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "../../src/engine/index.ts";
import type { Engine } from "../../src/engine/index.ts";
import type { EngineHooks } from "../../src/hooks/engine-hooks.ts";
import { operatorHost } from "../../src/operator/host.ts";
import type { Delivered } from "../../src/tools/bridge/contract.ts";
import { nativeSessions } from "../../src/tools/bridge/session.ts";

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

/** Wynik narzędzia o identyfikatorze wywołania z treści żądania modelu. */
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
    USER: "tester",
    DANACO_AUTH_API_KEY: "test-key",
    DANACO_AUTH_API_URL: "http://127.0.0.1:" + String(server?.port),
    DANACO_ENGINE_SESSIONS_ROOT: join(dir, "sessions"),
    DANACO_TOOLS_CORE_WORK_TIMER_THRESHOLD_MS: "150",
    DANACO_TOOLS_CORE_WORK_TIMER_INTERVAL_MS: "150",
    DANACO_TOOLS_AGENTS_BASE_DIR_TEMPLATE: join(dir, "agents", "{user}"),
    DANACO_TOOLS_AGENTS_CLI_COMMAND: cli,
    DANACO_TOOLS_AGENTS_CLI_ARGS: "[]",
    DANACO_TOOLS_AGENTS_START_WAIT_S: "2",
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

test("a Code CLI session with native tools: start listing, definitions on demand, background results, alarms, Operator role, queue and checkpoints", async () => {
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
  expect(of("result", "Edit")[0]?.item.text).toContain("ALARM");
  expect(readFileSync(file, "utf8")).toBe(SOURCE);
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

test("the primitives of the parallel rebuild still work next to the native tools: subagent, team and workflow", async () => {
  const cli = join(dir, "fake-cli.ts");
  writeFileSync(cli, "#!" + process.execPath + "\n" + FAKE_CLI, { mode: 0o700 });
  chmodSync(cli, 0o700);
  const engine = await createEngine({ env: environment(cli), cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
  const task = "Inspect the repository tests and write a short report without changing any files.";
  script = [
    [call("a1", "Agent", { prompt: task, description: "e2e child", run_in_background: true }), call("t1", "TeamCreate", { team_name: "zespol-e2e" }), call("t2", "TeamStatus", {})],
    [call("w1", "Workflow", { script: "fanout", params: { prompts: [task] }, background: true })],
    [text("primitives done")],
  ];
  await engine.send("primitives", {}, new AbortController().signal, { follow: false });
  expect(toolResult(bodies[1], "a1").isError).toBe(false);
  expect(toolResult(bodies[1], "t1").isError).toBe(false);
  expect(toolResult(bodies[1], "t2").text).toContain("zespol-e2e");
  expect(toolResult(bodies[2], "w1").isError).toBe(false);
  await engine.close("test finished");
}, 30000);
