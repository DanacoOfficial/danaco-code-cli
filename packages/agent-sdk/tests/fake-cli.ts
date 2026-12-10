// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/agent-sdk/tests/fake-cli.ts
// Responsibility:   Atrapa procesu Danaco Code CLI w trybie strumieniowym do testów query(): odpowiada na initialize i sterowanie, a na wiadomość użytkownika zachowuje się według FAKE_MODE.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createInterface } from "node:readline";

const mode = process.env["FAKE_MODE"] ?? "echo";
const pending = new Map<string, (response: Record<string, unknown>) => void>();
let counter = 0;

function write(row: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(row) + "\n");
}

function ask(request: Record<string, unknown>): Promise<Record<string, unknown>> {
  counter += 1;
  const id = "fake-" + String(counter);
  return new Promise((resolve) => {
    pending.set(id, resolve);
    write({ type: "control_request", request_id: id, request });
  });
}

function assistant(text: string): void {
  write({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
}

function result(text: string): void {
  write({ type: "result", subtype: "success", is_error: false, result: text });
}

if (mode === "fail") {
  process.stderr.write("brak konta\n");
  process.exit(3);
}

async function turn(prompt: string): Promise<void> {
  write({ type: "system", subtype: "init", session_id: "fake-session" });
  if (mode === "args") {
    assistant(JSON.stringify(process.argv.slice(2)));
  } else if (mode === "tool") {
    const answer = await ask({ subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" }, tool_use_id: "tu-1", permission_suggestions: [{ type: "addRules" }], decision_reason: "reguła" });
    assistant(JSON.stringify(answer));
  } else if (mode === "mcp") {
    const listed = await ask({ subtype: "mcp_message", server_name: "calc", message: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    const called = await ask({ subtype: "mcp_message", server_name: "calc", message: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "add", arguments: { a: 2, b: 3 } } } });
    const unknown = await ask({ subtype: "mcp_message", server_name: "none", message: { jsonrpc: "2.0", id: 3, method: "ping" } }).catch(() => ({ error: "unknown server" }));
    assistant(JSON.stringify({ listed, called, unknown }));
  } else if (mode === "hook") {
    const initialize = (globalThis as { initializeRequest?: Record<string, any> }).initializeRequest ?? {};
    const ids: string[] = (initialize["hooks"]?.["PreToolUse"] ?? []).flatMap((matcher: { hookCallbackIds: string[] }) => matcher.hookCallbackIds);
    const first = await ask({ subtype: "hook_callback", callback_id: ids[0], input: { hook_event_name: "PreToolUse", tool_name: "Bash" }, tool_use_id: "tu-9" });
    const second = await ask({ subtype: "hook_callback", callback_id: ids[1], input: {} });
    const unknown = await ask({ subtype: "hook_callback", callback_id: "hook_99", input: {} });
    assistant(JSON.stringify({ wire: initialize["hooks"], first, second, unknown }));
  } else if (mode === "bigline") {
    write({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "x".repeat(5000) }] } });
  } else if (mode === "slow") {
    await new Promise((resolve) => setTimeout(resolve, 30_000));
  } else {
    assistant("echo: " + prompt);
  }
  result("done");
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const row = JSON.parse(line) as Record<string, any>;
  if (row.type === "control_request") {
    const request = row.request as Record<string, unknown>;
    if (request["subtype"] === "initialize") (globalThis as { initializeRequest?: Record<string, unknown> }).initializeRequest = request;
    const reply: Record<string, unknown> = request["subtype"] === "initialize" ? { initialized: true, seen: request } : { ok: true, subtype: request["subtype"], seen: request };
    write({ type: "control_response", response: { subtype: "success", request_id: row.request_id, response: reply } });
    if (request["subtype"] === "interrupt") result("interrupted");
    return;
  }
  if (row.type === "control_response") {
    const waiting = pending.get(row.response.request_id as string);
    pending.delete(row.response.request_id as string);
    if (row.response.subtype === "error") waiting?.({ error: row.response.error });
    else waiting?.(row.response.response ?? {});
    return;
  }
  if (row.type === "user") void turn(String(row.message.content));
});
lines.on("close", () => process.exit(0));

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
