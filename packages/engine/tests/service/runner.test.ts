// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/runner.test.ts
// Responsibility:   Testy pętli trybu usługi na atrapie sesji: wiersze tury, wynik każdego zakończenia, żądania sterujące, pytanie o uprawnienie, przerwanie, zakończenie sesji, błędy wejścia i uruchomienia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import { createWorkspace, runtimeIn } from "../permissions/gate-fixture.ts";
import { runService } from "@danaco-code-cli/engine/service/runner.ts";
import type { EngineHooks, ServiceEngine, ServiceOptions } from "@danaco-code-cli/engine/service/runner.ts";
import { readServiceConfig } from "@danaco-code-cli/engine/service/keys.ts";
import { compactBoundary } from "@danaco-code-cli/engine/core/compaction.ts";
import type { LoopResult } from "@danaco-code-cli/engine/engine/loop.ts";
import type { Message } from "@danaco-code-cli/sdk/types.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";
import { toDelivered } from "@danaco-code-cli/engine/tools/native-adapter/contract.ts";
import { closeSelection, selectionFor } from "@danaco-code-cli/engine/tools/bindings/target.ts";
import type { Delivered } from "@danaco-code-cli/engine/tools/native-adapter/contract.ts";
import { createCommandRegistry } from "@danaco-code-cli/engine/commands/index.ts";

type Row = Record<string, unknown>;

const workspace = createWorkspace();
afterAll(() => workspace.cleanup());

/** Klasa buduje strumień wejścia sterowany z testu, do którego wiersze są dopisywane w trakcie, a na końcu następuje zamknięcie. */
class Input implements AsyncIterable<string> {
  private lines: string[] = [];
  private waiting: ((value: IteratorResult<string>) => void) | undefined;
  private closed = false;

  push(row: Row | string): void {
    const line = (typeof row === "string" ? row : JSON.stringify(row)) + "\n";
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = undefined;
      resolve({ value: line, done: false });
    } else this.lines.push(line);
  }

  close(): void {
    this.closed = true;
    this.waiting?.({ value: undefined, done: true });
    this.waiting = undefined;
  }

  [Symbol.asyncIterator](): AsyncIterator<string> {
    return {
      next: () => {
        const line = this.lines.shift();
        if (line !== undefined) return Promise.resolve({ value: line, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => (this.waiting = resolve));
      },
    };
  }
}

function message(text: string, stop: Message["stop_reason"] = "end_turn"): Message {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "s1",
    content: [{ type: "text", text }],
    stop_reason: stop,
    stop_sequence: null,
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 2,
    },
  } as Message;
}

type Behavior = (
  text: string,
  events: Parameters<ServiceEngine["send"]>[1],
  signal: AbortSignal,
  hooks: EngineHooks,
) => Promise<LoopResult>;

function harness(behavior: Behavior, overrides: Partial<ServiceOptions> = {}) {
  const input = new Input();
  const rows: Row[] = [];
  const errors: string[] = [];
  let counter = 0;
  let hooks: EngineHooks | undefined;
  const models: string[] = [];
  const options: ServiceOptions = {
    input,
    write: (text) => {
      for (const line of text.split("\n").filter(Boolean)) rows.push(JSON.parse(line) as Row);
    },
    logError: (text) => errors.push(text),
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
    newUuid: () => "u" + ++counter,
    createEngine: async (given) => {
      hooks = given;
      return {
        model: "s1",
        session: { id: "session-1", dir: "/tmp" },
        toolNames: ["Read", "Bash"],
        send: (text, events, signal) => behavior(text, events, signal, hooks as EngineHooks),
        setModel: (model) => models.push(model),
      };
    },
    ...overrides,
  };
  const done = runService(options);
  return { input, rows, errors, done, models };
}

function user(text: string): Row {
  return { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null };
}

function control(id: string, request: Row): Row {
  return { type: "control_request", request_id: id, request };
}

const replyOk: Behavior = async (text, events) => {
  const reply = message("echo: " + text);
  events.message?.(reply, "req_1");
  return { end: "completed", turns: 1, last: reply };
};

test("a user turn writes init, the assistant message and a success result", async () => {
  const { input, rows, done } = harness(replyOk);
  input.push(user("hello"));
  input.close();
  expect(await done).toBe(0);
  expect(rows.map((row) => `${row.type}/${row.subtype ?? ""}`)).toEqual([
    "system/init",
    "assistant/",
    "result/success",
  ]);
  const init = rows[0] as Row;
  expect(init.protocol_version).toBe("1");
  expect(init.danaco_code_version).toBe("1.1.0");
  expect(init.tools).toEqual(["Read", "Bash"]);
  expect(init.session_id).toBe("session-1");
  const result = rows[2] as Row;
  expect(result.result).toBe("echo: hello");
  expect(result.is_error).toBe(false);
  expect(result.num_turns).toBe(1);
  expect((result.usage as Row).input_tokens).toBe(10);
  expect((result.usage as Row).cache_read_input_tokens).toBe(2);
});

test("turns run one after another in the order they arrived", async () => {
  const { input, rows, done } = harness(replyOk);
  input.push(user("first"));
  input.push(user("second"));
  input.close();
  await done;
  const results = rows.filter((row) => row.type === "result").map((row) => row.result);
  expect(results).toEqual(["echo: first", "echo: second"]);
});

test("a turn that hits the turn limit ends with error_max_turns", async () => {
  const limit: Behavior = async () => ({ end: "max_turns", turns: 3, last: undefined });
  const { input, rows, done } = harness(limit);
  input.push(user("loop"));
  input.close();
  await done;
  const result = rows.at(-1) as Row;
  expect(result.subtype).toBe("error_max_turns");
  expect(result.errors).toEqual(["Reached maximum number of turns (3)"]);
  expect(result.is_error).toBe(true);
});

test("an engine error ends the turn with error_during_execution and its message", async () => {
  const { input, rows, done } = harness(async () => {
    throw new Error("gateway down");
  });
  input.push(user("x"));
  input.close();
  await done;
  const result = rows.at(-1) as Row;
  expect(result.subtype).toBe("error_during_execution");
  expect(result.errors).toEqual(["gateway down"]);
});

test("partial messages are written as stream events when requested", async () => {
  const behavior: Behavior = async (text, events) => {
    events.streamEvent?.({ type: "message_stop" } as never);
    return replyOk(text, events, new AbortController().signal, {} as EngineHooks);
  };
  const { input, rows, done } = harness(behavior, { includePartialMessages: true });
  input.push(user("hi"));
  input.close();
  await done;
  expect(rows.some((row) => row.type === "stream_event")).toBe(true);
});

test("initialize describes the session and set_model reaches the engine", async () => {
  const { input, rows, done, models } = harness(replyOk);
  input.push(control("c1", { subtype: "initialize", skills: ["a"] }));
  input.push(control("c2", { subtype: "set_model", model: "s2" }));
  input.close();
  await done;
  const first = rows[0] as Row;
  expect(first.type).toBe("control_response");
  const response = first.response as Row;
  expect(response.subtype).toBe("success");
  expect((response.response as Row).current_model).toBe("s1");
  expect(((rows[1] as Row).response as Row).response).toEqual({ model: "s2" });
  expect(models).toEqual(["s2"]);
});

test("invalid initialize fields and unknown subtypes are refused with original texts", async () => {
  const { input, rows, done } = harness(replyOk);
  input.push(control("c1", { subtype: "initialize", skills: [1] }));
  input.push(control("c2", { subtype: "teleport" }));
  input.push(control("c3", { subtype: "set_permission_mode", mode: "wild" }));
  input.close();
  await done;
  const errors = rows.map((row) => (row.response as Row).error);
  expect(errors[0]).toBe("initialize: skills must be an array of strings");
  expect(errors[1]).toBe("Unsupported control request subtype: teleport");
  const modeError = String(errors[2]);
  expect(modeError.startsWith("Cannot set permission mode: must be one of acceptEdits")).toBe(true);
  expect(((rows[2] as Row).response as Row).error_code).toBe("invalid_mode");
});

test("a tool needing approval asks the client and follows the answer", async () => {
  const behavior: Behavior = async (text, events, _signal, hooks) => {
    events.toolStart?.({ id: "tu1", name: "Bash", input: { command: "ls" } });
    const request = { tool: "Bash", sideEffects: "exec" as const, input: { command: "ls" } };
    const decision = await hooks.permission(request);
    const call = { id: "tu1", name: "Bash", input: {} };
    events.toolEnd?.(call, { content: decision.behavior, isError: false });
    return replyOk(text, events, new AbortController().signal, hooks);
  };
  const { input, rows, done } = harness(behavior);
  input.push(user("run"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  const ask = rows.find((row) => row.type === "control_request") as Row;
  expect((ask.request as Row).subtype).toBe("can_use_tool");
  expect((ask.request as Row).tool_use_id).toBe("tu1");
  input.push({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: ask.request_id,
      response: { behavior: "deny", message: "no" },
    },
  });
  input.close();
  await done;
  const toolRow = rows.find((row) => row.type === "user") as Row;
  const block = ((toolRow.message as Row).content as Row[])[0] as Row;
  expect(block.content).toBe("deny");
  const result = rows.at(-1) as Row;
  expect(result.permission_denials).toEqual([
    { tool_name: "Bash", tool_use_id: "tu1", tool_input: { command: "ls" } },
  ]);
});

test("bypass mode allows a tool without asking the client", async () => {
  let decided = "";
  const behavior: Behavior = async (text, events, _signal, hooks) => {
    decided = (await hooks.permission({ tool: "Bash", sideEffects: "exec", input: {} })).behavior;
    return replyOk(text, events, new AbortController().signal, hooks);
  };
  const permissions = runtimeIn(workspace, { DANACO_CODE_CLI_PERMISSION_BYPASS_AVAILABLE: "true" }, { cli: { mode: "bypassPermissions" } });
  const { input, rows, done } = harness(behavior, { permissions });
  input.push(user("go"));
  input.close();
  await done;
  expect(decided).toBe("allow");
  expect(rows.some((row) => row.type === "control_request")).toBe(false);
  expect((rows[0] as Row).permissionMode).toBe("bypassPermissions");
});

test("a bypass mode that is not available starts as default and asks the client", async () => {
  let decided = "";
  const behavior: Behavior = async (text, events, _signal, hooks) => {
    decided = (await hooks.permission({ tool: "Bash", sideEffects: "exec", input: {} })).behavior;
    return replyOk(text, events, new AbortController().signal, hooks);
  };
  const { input, rows, done } = harness(behavior, { permissionMode: "bypassPermissions" });
  input.push(user("go"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect((rows[0] as Row).permissionMode).toBe("default");
  expect(rows.some((row) => row.type === "control_request")).toBe(true);
  input.close();
  await done;
  expect(decided).toBe("deny");
});

test("set_permission_mode accepts the manual alias and refuses a mode that is not available", async () => {
  const { input, rows, done } = harness(replyOk, { permissions: runtimeIn(workspace) });
  input.push(control("c1", { subtype: "set_permission_mode", mode: "manual" }));
  input.push(control("c2", { subtype: "set_permission_mode", mode: "bypassPermissions" }));
  input.push(control("c3", { subtype: "set_permission_mode", mode: "bubble" }));
  input.push(control("c4", { subtype: "set_permission_mode", mode: "acceptEdits" }));
  input.push(control("c5", { subtype: "get_settings" }));
  input.close();
  await done;
  const answers = rows.map((row) => row.response as Row);
  expect(answers[0]?.response).toEqual({ mode: "default" });
  expect(answers[1]?.error_code).toBe("mode_unavailable");
  expect(String(answers[1]?.error)).toContain("bypassPermissions");
  expect(answers[2]?.error_code).toBe("invalid_mode");
  expect(answers[3]?.response).toEqual({ mode: "acceptEdits" });
});

test("plan mode denies a state-changing tool without asking the client and lets reads through", async () => {
  const decided: string[] = [];
  const behavior: Behavior = async (text, events, _signal, hooks) => {
    const target = join(workspace.cwd, "a.txt");
    const write = await hooks.permission({ tool: "Write", sideEffects: "write", input: { file_path: target } });
    const read = await hooks.permission({ tool: "Read", sideEffects: "read", input: { file_path: target } });
    decided.push(`${write.behavior}:${write.reason}`, read.behavior);
    return replyOk(text, events, new AbortController().signal, hooks);
  };
  const { input, rows, done } = harness(behavior, { permissions: runtimeIn(workspace, {}, { cli: { mode: "plan" } }) });
  input.push(user("go"));
  input.close();
  await done;
  expect(decided).toEqual(["deny:Plan mode does not allow tools that change state.", "allow"]);
  expect(rows.some((row) => row.type === "control_request")).toBe(false);
  expect(((rows.at(-1) as Row).permission_denials as Row[]).map((denial) => denial.tool_name)).toEqual(["Write"]);
});

test("the client question carries suggestions and the updates of the answer are applied", async () => {
  const permissions = runtimeIn(workspace);
  const decided: string[] = [];
  const behavior: Behavior = async (text, events, _signal, hooks) => {
    events.toolStart?.({ id: "tu1", name: "Bash", input: { command: "git status" } });
    const request = { tool: "Bash", sideEffects: "exec" as const, input: { command: "git status" } };
    decided.push((await hooks.permission(request)).behavior, (await hooks.permission(request)).behavior);
    return replyOk(text, events, new AbortController().signal, hooks);
  };
  const { input, rows, errors, done } = harness(behavior, { permissions });
  input.push(user("run"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  const asks = rows.filter((row) => row.type === "control_request");
  const body = (asks[0] as Row).request as Row;
  const suggestion = { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "git status" }], behavior: "allow", destination: "session" };
  expect(body.permission_suggestions).toEqual([{ ...suggestion, destination: "localSettings" }]);
  expect(body.decision_reason).toBe("confirmation required by default");
  const response = { behavior: "allow", updatedPermissions: [suggestion, { type: "setMode", mode: "bypassPermissions", destination: "session" }] };
  input.push({ type: "control_response", response: { subtype: "success", request_id: (asks[0] as Row).request_id, response } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = rows.filter((row) => row.type === "control_request")[1] as Row;
  const narrow = { behavior: "allow", updatedPermissions: [suggestion] };
  input.push({ type: "control_response", response: { subtype: "success", request_id: second.request_id, response: narrow } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  input.close();
  await done;
  expect(decided).toEqual(["allow", "allow"]);
  expect(errors.some((text) => text.includes("permission updates were not applied"))).toBe(true);
  expect(permissions.context.rules.map((rule) => `${rule.source}:${rule.tool}(${rule.content})`)).toEqual(["session:Bash(git status)"]);
  expect(permissions.mode()).toBe("default");
});

test("command effects reach the permission state: mode, plan toggle and working directory", async () => {
  const permissions = runtimeIn(workspace);
  permissions.setMode("acceptEdits");
  const { input, rows, errors, done } = harness(replyOk, { permissions, commands: createBuiltinRegistry() });
  input.push(user("/plan"));
  input.push(control("c1", { subtype: "get_settings" }));
  input.push(user("/plan"));
  input.push(user(`/add-dir ${workspace.outside}`));
  input.push(user("/add-dir /missing-directory-for-test"));
  input.push(user("/permissions auto"));
  input.close();
  await done;
  expect(permissions.mode()).toBe("acceptEdits");
  expect(permissions.directories.list().map((entry) => entry.path)).toEqual([workspace.cwd, workspace.outside]);
  expect(errors.filter((text) => text.startsWith("[service]")).length).toBe(2);
  expect(rows.filter((row) => row.subtype === "local_command_output").length).toBe(5);
});

test("interrupt aborts the running turn, which ends with error_during_execution", async () => {
  const behavior: Behavior = (_text, _events, signal) =>
    new Promise((resolve) =>
      signal.addEventListener("abort", () =>
        resolve({ end: "aborted", turns: 0, last: undefined }),
      ),
    );
  const { input, rows, done } = harness(behavior);
  input.push(user("long"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  input.push(control("c1", { subtype: "interrupt" }));
  input.close();
  await done;
  const answer = rows.find((row) => row.type === "control_response") as Row;
  expect(((answer.response as Row).response as Row).turn).toBe("stopped");
  const result = rows.at(-1) as Row;
  expect(result.subtype).toBe("error_during_execution");
  expect(String((result.errors as string[])[0]).startsWith("[ede_diagnostic]")).toBe(true);
});

test("end_session stops reading input and drops waiting turns", async () => {
  const { input, rows, done } = harness(replyOk);
  input.push(control("c1", { subtype: "end_session" }));
  input.push(user("ignored"));
  expect(await done).toBe(0);
  expect(rows.filter((row) => row.type === "result").length).toBe(0);
});

test("a malformed input line ends the service with code 1 and the error on stderr", async () => {
  const { input, errors, done } = harness(replyOk);
  input.push("{not json");
  expect(await done).toBe(1);
  expect(errors.at(-1)).toContain("Error parsing streaming input line");
});

test("unknown row types are skipped with a warning", async () => {
  const { input, errors, done } = harness(replyOk);
  input.push({ type: "mystery" });
  input.close();
  expect(await done).toBe(0);
  expect(errors[0]).toBe("Ignoring unknown message type: mystery\n");
});

test("an engine that fails to start writes a zeroed error result and exits with 1", async () => {
  const { rows, done } = harness(replyOk, {
    createEngine: async () => {
      throw new Error("No authentication is configured");
    },
  });
  expect(await done).toBe(1);
  const result = rows[0] as Row;
  expect(result.subtype).toBe("error_during_execution");
  expect(result.errors).toEqual(["No authentication is configured"]);
  expect(result.num_turns).toBe(0);
});

test("environment updates apply accepted names and answer with the applied list", async () => {
  const applied: string[] = [];
  const { input, rows, errors, done } = harness(replyOk, {
    environment: { accepts: (name) => name === "DANACO_OK", apply: (name) => applied.push(name) },
  });
  input.push({
    type: "update_environment_variables",
    variables: { DANACO_OK: "1", OTHER: "2" },
    request_id: "e1",
  });
  input.close();
  await done;
  expect(applied).toEqual(["DANACO_OK"]);
  expect(((rows[0] as Row).response as Row).response).toEqual({ applied: ["DANACO_OK"] });
  expect(errors[0]).toContain("OTHER");
});

test("run_tool executes through the tool runner and answers with the tool result", async () => {
  const seen: string[] = [];
  const { input, rows, done } = harness(replyOk, {
    runTool: async (request) => {
      seen.push(request.name);
      const decision = await request.permission({ tool: "Write", sideEffects: "write", input: { file_path: join(workspace.cwd, "a.txt") } });
      return {
        ok: true,
        result: { view: { version: 1, root: { kind: "text" } } as never, text: decision.behavior },
      };
    },
    permissions: runtimeIn(workspace, {}, { cli: { mode: "acceptEdits" } }),
  });
  input.push(control("t1", { subtype: "run_tool", name: "Write", input: { path: "a" } }));
  input.close();
  await done;
  expect(seen).toEqual(["Write"]);
  const answer = (rows[0] as Row).response as Row;
  expect(answer.subtype).toBe("success");
  expect(((answer.response as Row).result as Row).text).toBe("allow");
});

test("run_tool refuses a missing name and is unsupported without a tool runner", async () => {
  const first = harness(replyOk, { runTool: async () => ({ ok: false, error: "never" }) });
  first.input.push(control("t1", { subtype: "run_tool", input: {} }));
  first.input.close();
  await first.done;
  expect(((first.rows[0] as Row).response as Row).error).toBe(
    "run_tool: name must be a string and input an object",
  );
  const second = harness(replyOk);
  second.input.push(control("t2", { subtype: "run_tool", name: "Read", input: {} }));
  second.input.close();
  await second.done;
  expect(((second.rows[0] as Row).response as Row).error).toBe(
    "Unsupported control request subtype: run_tool",
  );
});

test("run_tool, side_question and account requests answer with an error when their handler rejects", async () => {
  const { input, rows, done } = harness(replyOk, {
    runTool: async () => {
      throw new Error("tool runner failed");
    },
    forkRunner: async () => {
      throw new Error("fork failed");
    },
  });
  input.push(control("t1", { subtype: "run_tool", name: "Read", input: {} }));
  input.push(control("s1", { subtype: "side_question", question: "why" }));
  input.close();
  await done;
  const errors = rows.map((row) => (row.response as Row).error);
  expect(errors).toHaveLength(2);
  expect(errors).toContain("tool runner failed");
  expect(errors).toContain("fork failed");
});

test("mcp_set_servers replaces the client servers and reports the changes", async () => {
  const { input, rows, done } = harness(replyOk);
  input.push(control("m1", { subtype: "mcp_set_servers", servers: { a: { type: "sdk" } } }));
  const servers = { b: { type: "sdk" }, c: { type: "stdio" } };
  input.push(control("m2", { subtype: "mcp_set_servers", servers }));
  input.close();
  await done;
  const second = ((rows[1] as Row).response as Row).response as Row;
  const errors = { c: "unsupported server type: stdio" };
  expect(second).toEqual({ added: ["b"], removed: ["a"], errors });
});

test("client MCP server tools are listed and registered for the model", async () => {
  const registry = new ToolRegistry();
  const { input, rows, done } = harness(replyOk, {
    createEngine: async () => ({
      model: "s1",
      session: { id: "session-1", dir: "/tmp" },
      toolNames: [],
      tools: registry,
      send: replyOk as never,
    }),
  });
  input.push(control("i1", { subtype: "initialize", sdkMcpServers: ["files"] }));
  await new Promise((resolve) => setTimeout(resolve, 5));
  const ask = rows.find((row) => row.type === "control_request") as Row;
  expect((ask.request as Row).subtype).toBe("mcp_message");
  expect(((ask.request as Row).message as Row).method).toBe("tools/list");
  const schema = { type: "object", properties: {} };
  const tools = [{ name: "find", description: "Find files", inputSchema: schema }];
  input.push({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: ask.request_id,
      response: { mcp_response: { jsonrpc: "2.0", id: 1, result: { tools } } },
    },
  });
  input.close();
  await done;
  expect(registry.names()).toEqual(["mcp__files__find"]);
});

test("a message with priority now interrupts the turn and runs before waiting ones", async () => {
  const seen: string[] = [];
  const behavior: Behavior = (text, events, signal) => {
    seen.push(text);
    if (text !== "long") return replyOk(text, events, signal, {} as EngineHooks);
    return new Promise((resolve) =>
      signal.addEventListener("abort", () =>
        resolve({ end: "aborted", turns: 0, last: undefined }),
      ),
    );
  };
  const { input, done } = harness(behavior);
  input.push(user("long"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  input.push(user("later"));
  input.push({ ...user("urgent"), priority: "now" });
  input.close();
  await done;
  expect(seen).toEqual(["long", "urgent", "later"]);
});

/** Sesja z portem wybudzeń: `arrive` zgłasza zdarzenie doręczenia zadania w tle. */
function wakingEngine(closed: string[], follow: unknown[]) {
  let pending = false;
  let background = 1;
  const listeners = new Set<() => void>();
  const engine: ServiceEngine = {
    model: "s1",
    session: { id: "session-1", dir: "/tmp" },
    toolNames: [],
    send: (text, events, signal, options) => {
      follow.push(options?.follow);
      return replyOk(text, events, signal, {} as EngineHooks);
    },
    resume: async (events) => {
      if (!pending) return undefined;
      pending = false;
      background = 0;
      const reply = message("woken by a result");
      events.message?.(reply, "req_2");
      return { end: "completed", turns: 1, last: reply };
    },
    wake: {
      pending: () => pending,
      background: () => background,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      next: async () => pending,
    },
    close: async (reason) => void closed.push(reason ?? ""),
  };
  const arrive = (): void => {
    pending = true;
    for (const listener of [...listeners]) listener();
  };
  return { engine, arrive };
}

test("a delivery event of background work starts a turn of its own while the session is idle", async () => {
  const closed: string[] = [];
  const follow: unknown[] = [];
  const { engine, arrive } = wakingEngine(closed, follow);
  const { input, rows, done } = harness(replyOk, { createEngine: async () => engine });
  input.push(user("start"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(rows.filter((row) => row.type === "result")).toHaveLength(1);
  arrive();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(rows.filter((row) => row.type === "result").map((row) => row.result)).toEqual(["echo: start", "woken by a result"]);
  input.close();
  expect(await done).toBe(0);
  expect(follow).toEqual([false]);
  expect(closed).toEqual(["service ended"]);
});

test("a delivery event that arrived during a turn starts the next turn right after it and before the session ends", async () => {
  const closed: string[] = [];
  const { engine, arrive } = wakingEngine(closed, []);
  const send = engine.send;
  engine.send = (text, events, signal, options) => {
    arrive();
    return send(text, events, signal, options);
  };
  const { input, rows, done } = harness(replyOk, { createEngine: async () => engine });
  input.push(user("start"));
  input.close();
  expect(await done).toBe(0);
  expect(rows.filter((row) => row.type === "result").map((row) => row.result)).toEqual(["echo: start", "woken by a result"]);
  expect(closed).toEqual(["service ended"]);
});

test("a delivery event is written as a tool_delivery row also when no turn is running", async () => {
  const { engine } = wakingEngine([], []);
  let deliver: (delivered: Delivered, inContext: boolean) => void = () => {};
  let detached = false;
  engine.onDelivery = (listener) => {
    deliver = listener;
    return () => void (detached = true);
  };
  const { input, rows, done } = harness(replyOk, { createEngine: async () => engine });
  await new Promise((resolve) => setTimeout(resolve, 5));
  deliver(toDelivered({ type: "result", id: "work-7", tool: "Bash", command: null, at: 5, text: "body", state: "done", isError: false, chars: 4, omitted: 0, resultPath: "/session/native/results/work-7.txt", durationMs: 3 }), true);
  input.close();
  expect(await done).toBe(0);
  const row = rows.find((candidate) => candidate.subtype === "tool_delivery") as Row;
  expect(row).toMatchObject({ type: "system", work_id: "work-7", tool: "Bash", event: "result", state: "done", is_error: false, in_context: true, session_id: "session-1" });
  expect(detached).toBe(true);
});

test("an escalation for the Operator is written as a tool_delivery row outside the agent context", async () => {
  const { engine } = wakingEngine([], []);
  let deliver: (delivered: Delivered, inContext: boolean) => void = () => {};
  engine.onDelivery = (listener) => {
    deliver = listener;
    return () => {};
  };
  const { input, rows, done } = harness(replyOk, { createEngine: async () => engine });
  await new Promise((resolve) => setTimeout(resolve, 5));
  deliver(toDelivered({ type: "escalation", id: "escalation-1", tool: "SubverAssist", command: null, at: 5, text: "naruszenie pieczęci", role: "operator", topic: "integrity", chars: 19 }), false);
  input.close();
  expect(await done).toBe(0);
  const row = rows.find((candidate) => candidate.subtype === "tool_delivery") as Row;
  expect(row).toMatchObject({ work_id: "escalation-1", event: "escalation", view_kind: "escalation", in_context: false });
});

test("a local slash command answers without a model turn and applies its effect", async () => {
  const models: string[] = [];
  const turns: string[] = [];
  const behavior: Behavior = async (text, events, signal, hooks) => {
    turns.push(text);
    return replyOk(text, events, signal, hooks);
  };
  const commands = createCommandRegistry([
    {
      name: "model",
      aliases: [],
      description: "",
      argumentHint: "",
      kind: "local",
      run: (args) => ({ text: `model set to ${args}`, effect: { kind: "setModel", model: args } }),
    },
    {
      name: "review",
      aliases: [],
      description: "",
      argumentHint: "",
      kind: "prompt",
      run: (args) => ({ text: `Review ${args}` }),
    },
  ]);
  const { input, rows, done } = harness(behavior, {
    commands,
    createEngine: async () => ({
      model: "s1",
      session: { id: "session-1", dir: "/tmp" },
      toolNames: [],
      send: (text, events, signal) => behavior(text, events, signal, {} as EngineHooks),
      setModel: (model) => models.push(model),
    }),
  });
  input.push(user("/model s2"));
  input.push(user("/review src"));
  input.push(user("/unknown thing"));
  input.close();
  await done;
  const output = rows.find((row) => row.subtype === "local_command_output") as Row;
  expect(output.content).toBe("model set to s2");
  expect(models).toEqual(["s2"]);
  expect(turns).toEqual(["Review src", "/unknown thing"]);
});

test("the output-style command lists the styles of the session and reports the result of a change as a control row", async () => {
  const chosen: string[] = [];
  const entries = [
    { name: "default", description: "Opis domyślny.", source: "built-in" as const, active: true },
    { name: "Concise", description: "Opis krótki.", source: "built-in" as const, active: false },
  ];
  const { input, rows, done } = harness(replyOk, {
    commands: createBuiltinRegistry(),
    createEngine: async () => ({
      model: "s1",
      session: { id: "session-1", dir: "/tmp" },
      toolNames: [],
      send: (text, events, signal) => replyOk(text, events, signal, {} as EngineHooks),
      outputStyles: () => entries,
      setOutputStyle: (style) => {
        chosen.push(style);
        return `Ustawiono styl odpowiedzi: ${style}.`;
      },
    }),
  });
  input.push(user("/output-style"));
  input.push(user("/output-style Concise"));
  input.close();
  await done;
  const listing = rows.find((row) => row.subtype === "local_command_output") as Row;
  expect(String(listing.content)).toContain("Style odpowiedzi (bieżący: default):");
  expect(String(listing.content)).toContain("Concise  Opis krótki. [wbudowany]");
  expect(chosen).toEqual(["Concise"]);
  const control = rows.find((row) => row.subtype === "session_control") as Row;
  expect(control.content).toBe("Ustawiono styl odpowiedzi: Concise.");
});

test("the goal command stores the goal in the session and starts a turn that works toward it", async () => {
  const goals: string[] = [];
  const turns: string[] = [];
  const { input, done } = harness(replyOk, {
    commands: createBuiltinRegistry(),
    createEngine: async () => ({
      model: "s1",
      session: { id: "session-1", dir: "/tmp" },
      toolNames: [],
      send: (text, events, signal) => {
        turns.push(text);
        return replyOk(text, events, signal, {} as EngineHooks);
      },
      setGoal: (goal) => void goals.push(goal),
    }),
  });
  input.push(user("/goal ship the release"));
  input.close();
  await done;
  expect(goals).toEqual(["ship the release"]);
  expect(turns).toHaveLength(1);
  expect(turns[0]).toContain("Session goal set by the Operator: ship the release");
});

test("the ultraplan command enters plan mode and starts a turn with the multi-agent planning instructions", async () => {
  const turns: string[] = [];
  const { input, rows, done } = harness(replyOk, {
    commands: createBuiltinRegistry(),
    createEngine: async () => ({
      model: "s1",
      session: { id: "session-1", dir: "/tmp" },
      toolNames: [],
      send: (text, events, signal) => {
        turns.push(text);
        return replyOk(text, events, signal, {} as EngineHooks);
      },
    }),
  });
  input.push(user("/ultraplan add a billing page"));
  input.close();
  await done;
  expect(turns).toHaveLength(1);
  expect(turns[0]).toStartWith("add a billing page");
  expect(turns[0]).toContain("ExitPlanMode");
  expect(turns[0]).toContain("__ULTRAPLAN_TELEPORT_LOCAL__");
  expect(rows.length).toBeGreaterThan(0);
});

test("a /STOP message interrupts the running turn and passes its text to the model", async () => {
  const seen: string[] = [];
  const behavior: Behavior = (text, events, signal) => {
    seen.push(text);
    if (text !== "long") return replyOk(text, events, signal, {} as EngineHooks);
    return new Promise((resolve) =>
      signal.addEventListener("abort", () =>
        resolve({ end: "aborted", turns: 0, last: undefined }),
      ),
    );
  };
  const { input, done } = harness(behavior);
  input.push(user("long"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  input.push(user("/STOP check the build"));
  input.close();
  await done;
  expect(seen).toEqual(["long", "check the build"]);
});

test("a tool call emits a summary row and compaction emits a boundary row", async () => {
  const behavior: Behavior = async (text, events, signal, hooks) => {
    events.toolStart?.({ id: "tu1", name: "Bash", input: { command: "ls -la" } });
    events.toolEnd?.({ id: "tu1", name: "Bash", input: {} }, { content: "ok", isError: false });
    const boundary = compactBoundary("auto", 900000, { messagesSummarized: 4, postTokens: 1200, durationMs: 35 }, "boundary-1", "2026-01-01T00:00:00.000Z");
    events.compacted?.({ boundary, summary: { role: "user", content: "summary" }, kept: [], attachments: [], trigger: "auto", preTokens: 900000, postTokens: 1200, usage: undefined, ptlAttempts: 0, replacedByHook: false, keptRange: undefined });
    return replyOk(text, events, signal, hooks);
  };
  const { input, rows, done } = harness(behavior);
  input.push(user("go"));
  input.close();
  await done;
  const summary = rows.find((row) => row.type === "tool_use_summary") as Row;
  expect(summary.summary).toBe("Bash(ls -la)");
  expect(summary.preceding_tool_use_ids).toEqual(["tu1"]);
  const boundary = rows.find((row) => row.subtype === "compact_boundary") as Row;
  expect(boundary.compact_metadata).toEqual({ trigger: "auto", pre_tokens: 900000, post_tokens: 1200, duration_ms: 35 });
});

/** Zegar z licznikiem: zlicza uzbrojenia pulsu i wywołania funkcji zatrzymującej, bez uruchamiania czasomierza. */
function countingClock() {
  const counts = { armed: 0, stopped: 0 };
  const clock: typeof systemClock = {
    ...systemClock,
    setTimeout: () => {
      counts.armed++;
      return () => {
        counts.stopped++;
      };
    },
  };
  return { clock, counts };
}

/** Strumień wejścia, który po zgłoszeniu jednego wiersza kończy się podanym błędem. */
function failingInput(failure: Error): AsyncIterable<string> {
  return {
    [Symbol.asyncIterator]: () => {
      let sent = false;
      return {
        next: async () => {
          if (sent) throw failure;
          sent = true;
          return { value: JSON.stringify(user("hello")) + "\n", done: false };
        },
      };
    },
  };
}

const keepAliveConfig = { ...readServiceConfig({}), KEEP_ALIVE_MS: 50 };

test("the keep_alive timer is stopped when the input closes normally", async () => {
  const { clock, counts } = countingClock();
  const { input, done } = harness(replyOk, { clock, config: keepAliveConfig });
  input.push(user("hello"));
  input.close();
  expect(await done).toBe(0);
  expect(counts).toEqual({ armed: 1, stopped: 1 });
});

test("the keep_alive timer is stopped when the input stream fails with an ordinary error", async () => {
  const { clock, counts } = countingClock();
  const { done } = harness(replyOk, {
    clock,
    config: keepAliveConfig,
    input: failingInput(new Error("input stream broke")),
  });
  await expect(done).rejects.toThrow("input stream broke");
  expect(counts).toEqual({ armed: 1, stopped: 1 });
});

test("the keep_alive timer is stopped when draining the turn queue rejects", async () => {
  const { clock, counts } = countingClock();
  const { input, done } = harness(replyOk, {
    clock,
    config: keepAliveConfig,
    limits: () => {
      throw new Error("limits failed");
    },
  });
  input.push(user("hello"));
  input.close();
  await expect(done).rejects.toThrow("limits failed");
  expect(counts).toEqual({ armed: 1, stopped: 1 });
});

test("set_target i get_targets przełączają i wykazują cel wykonania narzędzi sesji", async () => {
  const dir = join(workspace.root, "target-session");
  selectionFor({ env: { PATH: "/usr/bin" }, session: { dir, id: "target-session" } }).register("box", { host: "box.example", user: "agent" });
  const { input, rows, done } = harness(replyOk, {
    createEngine: async () => ({ model: "s1", session: { id: "target-session", dir }, toolNames: [], send: async () => ({ end: "completed", turns: 1, last: undefined }) as never }),
  });
  input.push(control("t1", { subtype: "get_targets" }));
  input.push(control("t2", { subtype: "set_target", target: "box" }));
  input.push(control("t3", { subtype: "set_target", target: "brak" }));
  input.push(control("t4", { subtype: "set_target", target: "" }));
  input.push(control("t5", { subtype: "get_targets" }));
  input.close();
  await done;
  const responses = rows.filter((row) => row.type === "control_response").map((row) => row.response as Row);
  const byId = (id: string): Row => responses.find((response) => response.request_id === id) as Row;
  expect(byId("t1").subtype).toBe("success");
  expect(((byId("t1").response as Row).current as Row).name).toBe("local");
  expect(byId("t2").subtype).toBe("success");
  expect((((byId("t2").response as Row).target) as Row).host).toBe("agent@box.example:22");
  expect(byId("t3").subtype).toBe("error");
  expect(String(byId("t3").error)).toContain("nie jest zarejestrowany");
  expect(byId("t4").subtype).toBe("error");
  expect(((byId("t5").response as Row).current as Row).name).toBe("box");
  await closeSelection(dir);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
