// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy wykazu startowego narzędzi natywnych: treść w konfiguracji systemowej objęta pamięcią podręczną,
// definicje dla modelu bez opisów i schematów, definicja na żądanie raz na sesję, stan załadowania
// w katalogu sesji, ponowne doręczenie po kompakcji oraz pluginy i skille w mechanizmie Code CLI.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyRequestPlan, resolveCacheKeys } from "../../../src/cache/index.ts";
import { resolveCoreConfig } from "../../../src/core/keys.ts";
import { assemble, promptAssemblyStore } from "../../../src/core/prompt-assembly.ts";
import { runLoop } from "../../../src/engine/index.ts";
import type { MessageStreamResult } from "../../../src/sdk/messages.ts";
import type { ContentBlock, Message, MessageCreateParams, MessageParam, StopReason, ToolDefinition } from "../../../src/sdk/types.ts";
import { buildSources } from "../../../src/plugins/discovery.ts";
import { loadPlugins } from "../../../src/plugins/loader.ts";
import { MarketplaceRegistry } from "../../../src/plugins/marketplace.ts";
import { pluginModelTools } from "../../../src/plugins/model-tools.ts";
import { catalogTools } from "../../../src/skills/catalog-tools.ts";
import { loadSkills } from "../../../src/skills/loader.ts";
import { skillTool } from "../../../src/skills/tool.ts";
import { SECTION_NAME, catalogSection, catalogWire, measureStart, startCatalog, withStartCatalog } from "../../../src/tools/bridge/catalog.ts";
import type { Delivered } from "../../../src/tools/bridge/contract.ts";
import { NativeSessions } from "../../../src/tools/bridge/session.ts";
import { NATIVE_PLUGINS_DIRECTORY } from "../../../src/tools/bridge/tools.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "../../../src/tools/registry.ts";
import type { ToolContext, ToolRegistry, ToolResult } from "../../../src/tools/tool.ts";

const SHORT_LIMIT = 500;
const OPERATOR_ONLY = ["SessionRewind", "SubcorAssist", "SubpromAssist", "SubverAssist"];
const REMAINING = ["Agent", "AgentControl", "ScheduleWakeup", "SendMessage", "SubagentHandback", "TeamCreate", "TeamStatus", "TeamTeardown", "Workflow"];

let dir = "";
let sessions = new NativeSessions();
let registry: ToolRegistry;
let log: Delivered[] = [];
let waiters: Array<() => void> = [];

function env(): Record<string, string> {
  return { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir };
}

function context(): ToolContext {
  return createToolContext({
    env: env(),
    cwd: dir,
    signal: new AbortController().signal,
    session: { dir, id: "session-under-test" },
    emit: () => undefined,
    permission: async () => ({ behavior: "allow" }),
  });
}

function open(): void {
  sessions = new NativeSessions();
  log = [];
  waiters = [];
  const built = createBuiltinRegistry(env(), sessions);
  if (!built.ok) throw built.error;
  registry = built.value;
  sessions.for(context()).subscribe((delivered) => {
    log.push(delivered);
    for (const waiter of waiters.splice(0, waiters.length)) waiter();
  });
}

async function call(name: string, input: Record<string, unknown>): Promise<ToolResult> {
  const result = await runBuiltinTool(registry, name, input, context());
  if (!result.ok) throw result.error;
  return result.value;
}

/** Pierwsze zdarzenie spełniające warunek; czeka na nie, gdy jeszcze nie nadeszło. */
async function seen(matches: (delivered: Delivered) => boolean): Promise<Delivered> {
  for (;;) {
    const found = log.find(matches);
    if (found !== undefined) return found;
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
}

function resultOf(id: string): Promise<Delivered> {
  return seen((delivered) => delivered.event.type === "result" && delivered.event.id === id);
}

function definitions(): Delivered[] {
  return log.filter((delivered) => delivered.event.type === "definition");
}

function reasons(): string[] {
  return definitions().map((delivered) => (delivered.event.type === "definition" ? delivered.event.reason : ""));
}

function message(content: ContentBlock[], stop: StopReason): Message {
  return {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "test-model",
    model_upstream: "test-model",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null },
  };
}

function stream(reply: () => Promise<Message>): MessageStreamResult {
  return {
    requestId: "request",
    async *[Symbol.asyncIterator]() {},
    finalMessage: reply,
  } as unknown as MessageStreamResult;
}

/** Definicje rejestru w kształcie pola `tools` żądania. */
function wire(): ToolDefinition[] {
  return registry.wire().map((tool) => ({ name: tool.name, description: tool.description, input_schema: { ...tool.input_schema } }));
}

function stateFiles(): string[] {
  return readdirSync(join(dir, "native", "catalog")).filter((name) => name.startsWith("loaded-"));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-native-catalog-"));
  open();
});

afterEach(async () => {
  await sessions.shutdownAll("test finished");
  rmSync(dir, { recursive: true, force: true });
});

test("the start catalog lists every offered tool once, grouped by plugin, with a short description and no parameters", () => {
  const start = startCatalog(env());
  const listed = start.plugins.flatMap((plugin) => plugin.tools.map((tool) => tool.name));
  expect(listed.toSorted()).toEqual(registry.names().filter((name) => !REMAINING.includes(name)));
  expect(start.tools).toBe(listed.length);
  expect(start.plugins.map((plugin) => plugin.name)).toEqual(start.plugins.map((plugin) => plugin.name).toSorted());
  for (const plugin of start.plugins) {
    expect(plugin.tools.map((tool) => tool.name)).toEqual(plugin.tools.map((tool) => tool.name).toSorted());
    expect(start.text).toContain("[" + plugin.name + "] " + plugin.title + "\n- " + plugin.tools[0]?.name + ": ");
    for (const tool of plugin.tools) {
      expect(tool.short.length).toBeGreaterThan(0);
      expect(tool.short.length).toBeLessThanOrEqual(SHORT_LIMIT);
      expect(start.pluginOf.get(tool.name)).toBe(plugin.name);
    }
  }
  expect(start.text).not.toContain("input_schema");
  expect(start.text).not.toContain('"properties"');
  expect(start.text).toContain('{"definition": true}');
  expect(start.chars).toBe(start.text.length);
  expect(startCatalog(env()).text).toBe(start.text);
});

test("a tool driven only by the Operator is left out and a tool with Operator commands is marked", () => {
  const start = startCatalog(env());
  for (const name of OPERATOR_ONLY) {
    expect(start.pluginOf.has(name)).toBe(false);
    expect(start.text).not.toContain("- " + name + ": ");
  }
  const marked = start.plugins.flatMap((plugin) => plugin.tools.filter((tool) => tool.operatorCommands.length > 0).map((tool) => tool.name));
  expect(marked.toSorted()).toEqual(["MediaVoice", "SessionAttach", "SessionWorkspace"]);
  expect(start.text).toContain("Polecenia wyłącznie dla Operatora: add, remove.");
});

test("the catalog sits in the stable part of the system prompt and is identical between requests", () => {
  const start = startCatalog(env());
  const recorded = catalogSection(start, (text) => Math.ceil(text.length / 4));
  expect(recorded.name).toBe(SECTION_NAME);
  const config = resolveCoreConfig({});
  const events = promptAssemblyStore.apply(promptAssemblyStore.init(config), { type: "prompt.recordSection", payload: recorded, actor: "system" }, config);
  expect(events.ok).toBe(true);
  const dynamic = { name: "cwd", section: { text: "Working directory: " + dir, tokens: 4, segment: "T2" as const, stable: false } };
  const assembled = assemble({ sections: { [recorded.name]: recorded.section, cwd: dynamic.section }, order: [recorded.name, "cwd"], epoch: 0, lastInvalidationReason: undefined });
  expect(assembled.stablePart).toBe(start.text);
  expect(assembled.dynamicPart).not.toContain("Narzędzia wbudowane");
  const system = withStartCatalog("base", start) + "\n\nWorking directory: " + dir;
  expect(system.startsWith("base\n\nNarzędzia wbudowane: " + start.tools + " w " + start.plugins.length + " pluginach.")).toBe(true);
  const tools = catalogWire(wire(), start);
  const plan = (text: string) => applyRequestPlan({ model: "m", max_tokens: 10, system, tools, messages: [{ role: "user", content: text }] }, resolveCacheKeys(env())).params;
  const first = plan("first");
  const second = plan("second");
  expect(JSON.stringify(first.system)).toBe(JSON.stringify(second.system));
  expect(JSON.stringify(first.tools)).toBe(JSON.stringify(second.tools));
  expect(JSON.stringify(first.system)).toContain("Narzędzia wbudowane: ");
  expect(JSON.stringify(first.messages)).toContain("cache_control");
  expect(withStartCatalog("base", { ...start, tools: 0 })).toBe("base");
});

test("a catalogued tool goes to the model with a pointer and a bare schema while the other tools keep their definitions", () => {
  const start = startCatalog(env());
  const full = wire();
  const sent = catalogWire(full, start);
  expect(sent.map((tool) => tool.name)).toEqual(full.map((tool) => tool.name));
  for (const tool of sent) {
    const plugin = start.pluginOf.get(tool.name);
    if (plugin === undefined) expect(tool).toEqual(full.find((entry) => entry.name === tool.name) as never);
    else expect(tool).toEqual({ name: tool.name, description: "Wykaz narzędzi wbudowanych, plugin " + plugin + ".", input_schema: { type: "object" } } as never);
  }
  expect(sent.filter((tool) => !start.pluginOf.has(tool.name)).map((tool) => tool.name)).toEqual(REMAINING);
});

test("the start listing is a fraction of the full definitions of the offered tools", () => {
  const measure = measureStart(env(), registry.wire());
  expect(measure.tools).toBe(startCatalog(env()).tools);
  expect(measure.startChars).toBe(measure.catalogChars + measure.wireChars);
  expect(measure.fullChars).toBe(measure.fullWireChars + measure.skillChars);
  expect(measure.wireChars).toBeLessThan(measure.shortWireChars);
  expect(measure.startChars).toBeLessThan(measure.fullWireChars / 4);
  expect(measure.ratio).toBeLessThan(0.1);
  expect(measure.ratio).toBe(Math.round((measure.startChars / measure.fullChars) * 10_000) / 10_000);
});

test("the first valid call runs at once and brings the schema and the skill exactly once per session", async () => {
  const target = join(dir, "sample.txt");
  writeFileSync(target, "hello\n");
  const first = await call("Stat", { paths: [target] });
  expect(first.isError).toBeUndefined();
  expect(first.text).toBe("work-1");
  expect((await resultOf("work-1")).text).toContain(target);
  const second = await call("Stat", { paths: [target] });
  await resultOf(second.text ?? "");
  expect(reasons()).toEqual(["first_call"]);
  const delivered = definitions()[0];
  const event = delivered?.event;
  if (event?.type !== "definition") throw new Error("definition event expected");
  expect(log.indexOf(delivered as Delivered)).toBeLessThan(log.findIndex((entry) => entry.event.type === "result"));
  expect(event.skill).toBe(true);
  expect(event.definitionPath).toBe(join(dir, "native", "catalog", "Stat.md"));
  expect(event.text).toContain("Schemat wejścia:\n{");
  expect(event.text).toContain("Skill, część zasadnicza:\n## Do czego służy");
  expect(event.text).toEndWith("Pełna definicja (schemat i cały skill): " + event.definitionPath);
  const full = readFileSync(event.definitionPath, "utf8");
  expect(full).toContain("## Schemat wejścia");
  expect(full).toContain("## Przykłady");
  expect(event.text).not.toContain("## Przykłady");
});

test("the agent loop sends the catalog and bare definitions and the definition enters the conversation once without an extra round", async () => {
  const target = join(dir, "loop.txt");
  writeFileSync(target, "x\n");
  const start = startCatalog(env());
  const history: MessageParam[] = [{ role: "user", content: "check the file" }];
  const requests: MessageCreateParams[] = [];
  const stat = (id: string): Message => message([{ type: "tool_use", id, name: "Stat", input: { paths: [target] } }], "tool_use");
  const replies: Array<() => Promise<Message>> = [
    async () => stat("call-1"),
    async () => (await resultOf("work-1"), stat("call-2")),
    async () => (await resultOf("work-2"), stat("call-3")),
    async () => message([{ type: "text", text: "done" }], "end_turn"),
  ];
  const result = await runLoop({
    model: "test-model",
    maxTokens: 100,
    maxTurns: 6,
    system: withStartCatalog("system", start),
    tools: catalogWire(wire(), start),
    history,
    send: (params) => (requests.push(structuredClone(params)), stream(replies[requests.length - 1] ?? (async () => message([], "end_turn")))),
    execute: async (toolCall) => {
      const value = await call(toolCall.name, toolCall.input);
      return { content: value.text ?? "", isError: value.isError === true };
    },
    deliveries: () => sessions.get(dir)?.drain().map((delivered) => delivered.text) ?? [],
    signal: new AbortController().signal,
  });
  expect(result.turns).toBe(4);
  expect(requests.length).toBe(4);
  for (const request of requests) {
    expect(request.system).toBe("system\n\n" + start.text);
    expect(request.tools?.find((tool) => tool.name === "Stat")).toEqual({ name: "Stat", description: "Wykaz narzędzi wbudowanych, plugin files.", input_schema: { type: "object" } });
  }
  const conversation = JSON.stringify(requests[3]?.messages);
  expect(conversation.split("work-1 Stat [definicja]").length - 1).toBe(1);
  expect(conversation.split("Stat [definicja]").length - 1).toBe(1);
  expect(conversation).toContain("work-1 Stat [done");
  expect(conversation).toContain("work-2 Stat [done");
  expect(JSON.stringify(requests[0]?.messages)).not.toContain("Schemat wejścia");
});

test("invalid arguments return the schema with the list of errors and nothing runs", async () => {
  const rejected = await call("Stat", { unknown: 1 });
  expect(rejected.isError).toBe(true);
  expect(rejected.text).toStartWith("ERR invalid_argument");
  const event = (await seen((delivered) => delivered.event.type === "definition")).event;
  expect(event.text).toContain("Błędy wywołania: ");
  expect(event.text).toContain("Schemat wejścia:\n{");
  expect(log.some((delivered) => delivered.event.type === "result")).toBe(false);
});

test("the definition parameter fetches the schema and the skill without running the tool", async () => {
  const fetched = await call("Write", { definition: true });
  expect(fetched.isError).toBeUndefined();
  expect(fetched.text).toContain("definicja narzędzia Write, bez wykonania");
  const event = (await seen((delivered) => delivered.event.type === "definition")).event;
  expect(event.type === "definition" ? event.reason : "").toBe("explicit");
  expect(event.text).toContain("Skill, część zasadnicza:");
  expect(fetched.text).toStartWith("definition-1");
  expect(log.some((delivered) => delivered.event.type === "result")).toBe(false);
  expect(sessions.get(dir)?.native.executor.definitions()).toEqual(["Write"]);
});

test("the loaded state lives in the session directory, survives a restart and is reset by compaction", async () => {
  const target = join(dir, "state.txt");
  writeFileSync(target, "x\n");
  await resultOf((await call("Stat", { paths: [target] })).text ?? "");
  expect(stateFiles().length).toBe(1);
  const state = JSON.parse(readFileSync(join(dir, "native", "catalog", stateFiles()[0] ?? ""), "utf8")) as { tools: Record<string, unknown> };
  expect(Object.keys(state.tools)).toEqual(["Stat"]);
  await sessions.shutdownAll("restart");
  open();
  const again = await call("Stat", { paths: [target] });
  await resultOf(again.text ?? "");
  expect(reasons()).toEqual([]);
  const executor = sessions.get(dir)?.native.executor;
  expect(executor?.compacted(["Stat"])).toEqual(["Stat"]);
  await seen((delivered) => delivered.event.type === "definition");
  expect(reasons()).toEqual(["compaction"]);
  expect(executor?.compacted()).toEqual(["Stat"]);
  const afterReset = await call("Stat", { paths: [target] });
  await resultOf(afterReset.text ?? "");
  expect(reasons()).toEqual(["compaction", "first_call"]);
});

test("the Operator reaches a withheld tool through the Operator call of the session, not through the registry", async () => {
  expect((await runBuiltinTool(registry, "SessionRewind", { action: "list" }, context())).ok).toBe(false);
  const native = sessions.get(dir)?.native;
  const refused = native?.submit("SessionRewind", { action: "list" });
  expect(refused?.accepted).toBe(false);
  expect(refused?.text).toContain("operator_required");
  expect(native?.operator("SessionRewind", { action: "list" }).accepted).toBe(true);
});

test("native plugins load through the plugin mechanism of Code CLI without an enabled list", async () => {
  const record = JSON.parse(readFileSync(join(NATIVE_PLUGINS_DIRECTORY, "..", "IMPORT.json"), "utf8")) as { plugins: { name: string; tools: string[] }[] };
  const sources = buildSources({});
  expect(sources.builtinDirs).toEqual([NATIVE_PLUGINS_DIRECTORY]);
  const loaded = loadPlugins({ sources });
  expect(loaded.failures).toEqual({});
  expect(loaded.plugins.map((plugin) => plugin.name)).toEqual(record.plugins.map((plugin) => plugin.name).toSorted());
  expect(new Set(loaded.plugins.map((plugin) => plugin.origin))).toEqual(new Set(["builtin"]));
  const list = pluginModelTools({ registry: () => loaded, marketplaces: new MarketplaceRegistry() }).find((tool) => tool.name === "ListPlugins");
  const listing = await list?.run({}, context());
  expect(listing?.text).toContain("- files@1.1.0 (builtin)");
});

test("skills of native tools are read from the plugin files, stay out of the Skill description and remain loadable", async () => {
  const record = JSON.parse(readFileSync(join(NATIVE_PLUGINS_DIRECTORY, "..", "IMPORT.json"), "utf8")) as { tools: { name: string }[] };
  const loaded = loadPlugins({ sources: buildSources({}) });
  const skills = loadSkills(loaded.plugins.flatMap((plugin) => plugin.components.skillDirs));
  expect(skills.length).toBe(record.tools.length);
  expect(skills.map((skill) => skill.tool).toSorted()).toEqual(record.tools.map((tool) => tool.name).toSorted());
  const stat = skills.find((skill) => skill.tool === "Stat");
  expect(stat?.directory).toBe(join(NATIVE_PLUGINS_DIRECTORY, "files", "tools", "Stat"));
  const tool = skillTool(skills);
  expect(tool.description).not.toContain("- " + stat?.name + ": ");
  expect(tool.description.length).toBeLessThan(400);
  const text = (await tool.run({ skill: stat?.name ?? "" }, context())).text ?? "";
  expect(text).toContain("## Do czego służy");
  expect(text).toStartWith("Base directory for this skill: " + stat?.directory);
  const listing = (await catalogTools(skills)[0]?.run({}, context()))?.text ?? "";
  expect(listing.split("\n").length).toBe(1);
  expect(listing).toContain(stat?.name + " (Stat)");
});
