// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/fake-mcp-server.ts
// Responsibility:   Serwer MCP do testów konektorów: odpowiada na inicjalizację, podaje wykaz narzędzi w dwóch stronach i wykonuje narzędzie zwracające tekst, odpowiedź z błędem albo zamknięcie procesu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

const decoder = new TextDecoder();
let buffer = "";
let exposed = false;

function answer(id: unknown, result: unknown): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}

function handle(message: { id?: unknown; method?: string; params?: Record<string, unknown> }): void {
  if (message.method === "initialize") return answer(message.id, { protocolVersion: message.params?.["protocolVersion"], capabilities: { tools: {} }, serverInfo: { name: "fake" } });
  if (message.method === "tools/list") {
    if (message.params?.["cursor"] === "second") return answer(message.id, { tools: [{ name: "fail", inputSchema: { type: "object" } }, { name: "exit" }, { name: "expose" }, ...(exposed ? [{ name: "late" }] : [])] });
    return answer(message.id, { tools: [{ name: "echo", description: "Echoes text.", inputSchema: { type: "object", properties: { text: { type: "string" } } }, annotations: { readOnlyHint: true } }], nextCursor: "second" });
  }
  if (message.method === "tools/call") {
    const name = message.params?.["name"];
    const args = (message.params?.["arguments"] ?? {}) as Record<string, unknown>;
    if (name === "echo") return answer(message.id, { content: [{ type: "text", text: "echo: " + String(args["text"]) }, { type: "resource_link", name: "r", uri: "file:///r" }], structuredContent: { text: args["text"] } });
    if (name === "fail") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: "tool failed" } }) + "\n");
      return;
    }
    if (name === "expose") {
      exposed = true;
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }) + "\n");
      answer(message.id, { content: [{ type: "text", text: "exposed" }] });
      return;
    }
    if (name === "exit") {
      process.stderr.write("server crashed on purpose\n");
      process.exit(3);
    }
  }
}

for await (const chunk of Bun.stdin.stream()) {
  buffer += decoder.decode(chunk, { stream: true });
  let newline = buffer.indexOf("\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (line.trim() !== "") handle(JSON.parse(line));
    newline = buffer.indexOf("\n");
  }
}

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
