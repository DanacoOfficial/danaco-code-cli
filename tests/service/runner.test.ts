// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy pętli trybu usługi na silniku udawanym: wiersze tury, wynik każdego zakończenia, żądania
// sterujące, pytanie o uprawnienie, przerwanie, zakończenie sesji, błędy wejścia i uruchomienia.

import { expect, test } from "bun:test";
import { runService } from "../../src/service/runner.ts";
import type { EngineHooks, ServiceEngine, ServiceOptions } from "../../src/service/runner.ts";
import { readServiceConfig } from "../../src/service/keys.ts";
import type { LoopResult } from "../../src/engine/loop.ts";
import type { Message } from "../../src/sdk/types.ts";
import { systemClock } from "../../src/shared/index.ts";
import { ToolRegistry } from "../../src/tools/tool.ts";
import { createCommandRegistry } from "../../src/commands/index.ts";

type Row = Record<string, unknown>;

/** Strumień wejścia sterowany z testu: wiersze dopisywane w trakcie i zamknięcie. */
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
  const { input, rows, done } = harness(behavior, { permissionMode: "bypassPermissions" });
  input.push(user("go"));
  input.close();
  await done;
  expect(decided).toBe("allow");
  expect(rows.some((row) => row.type === "control_request")).toBe(false);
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
      const decision = await request.permission({ tool: "Write", sideEffects: "write", input: {} });
      return {
        ok: true,
        result: { view: { version: 1, root: { kind: "text" } } as never, text: decision.behavior },
      };
    },
    permissionMode: "acceptEdits",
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

test("account requests are answered through the accounts port", async () => {
  const requests: unknown[] = [];
  const { input, rows, done } = harness(replyOk, {
    accounts: async (request) => {
      requests.push(request);
      return { ok: true, accounts: [], active: null };
    },
  });
  input.push(control("a1", { subtype: "account_switch", account_id: "a" }));
  input.close();
  await done;
  expect(requests).toEqual([{ type: "account_switch", account_id: "a" }]);
  const answer = ((rows[0] as Row).response as Row).response as Row;
  expect(answer).toEqual({ ok: true, accounts: [], active: null });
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
    events.compacted?.(900000);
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
  expect(boundary.compact_metadata).toEqual({ trigger: "auto", pre_tokens: 900000 });
});
