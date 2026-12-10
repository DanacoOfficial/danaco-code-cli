// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/agent-sdk/tests/agent-sdk.test.ts
// Responsibility:   Testy publicznego SDK agenta: tool(), createSdkMcpServer(), budowa argumentów procesu oraz query() na atrapie procesu CLI (komunikaty, canUseTool, most MCP, sterowanie, błędy i limity).
// Dependencies:     bun:test; pakiet agent-sdk; parseCliArguments silnika; atrapa fake-cli.ts.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createSdkMcpServer, query, tool } from "@danaco-code-cli/agent-sdk";
import type { SdkMessage, SdkUserMessage } from "@danaco-code-cli/agent-sdk";
import { buildArguments, resolveLaunch } from "@danaco-code-cli/agent-sdk/options.ts";
import { parseCliArguments } from "@danaco-code-cli/engine/service/cli-args.ts";

const FAKE = fileURLToPath(new URL("./fake-cli.ts", import.meta.url));

async function collect(stream: AsyncIterable<SdkMessage>): Promise<SdkMessage[]> {
  const rows: SdkMessage[] = [];
  for await (const row of stream) rows.push(row);
  return rows;
}

function text(rows: readonly SdkMessage[]): string {
  const assistant = rows.find((row) => row.type === "assistant") as unknown as { message: { content: Array<{ text: string }> } } | undefined;
  return assistant?.message.content[0]?.text ?? "";
}

const adder = tool("add", "Dodaje dwie liczby.", { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"], additionalProperties: false }, async (args) => ({
  content: [{ type: "text", text: String(Number(args["a"]) + Number(args["b"])) }],
}));

test("tool() sprawdza nazwę i schemat, a createSdkMcpServer() odrzuca duplikaty", () => {
  expect(() => tool("zła nazwa", "x", { type: "object" }, () => ({ content: [] }))).toThrow(/Tool name/);
  expect(() => tool("ok", "x", { type: "string" } as never, () => ({ content: [] }))).toThrow(/type object/);
  expect(() => createSdkMcpServer({ name: "a b" })).toThrow(/Server name/);
  expect(() => createSdkMcpServer({ name: "calc", tools: [adder, adder] })).toThrow(/Duplicate tool add/);
  expect(createSdkMcpServer({ name: "calc" })).toMatchObject({ type: "sdk", name: "calc", version: "1.0.0", tools: [] });
});

test("serwer MCP w procesie obsługuje initialize, tools/list i tools/call z walidacją argumentów", async () => {
  const server = createSdkMcpServer({ name: "calc", version: "2.0.0", tools: [adder, tool("boom", "Zawsze zgłasza błąd.", { type: "object" }, () => Promise.reject(new Error("awaria")))] });
  const extra = { signal: new AbortController().signal };
  const init = await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize" }, extra);
  expect(init?.result).toMatchObject({ capabilities: { tools: {} }, serverInfo: { name: "calc", version: "2.0.0" } });
  expect(await server.handle({ jsonrpc: "2.0", method: "notifications/initialized" }, extra)).toBeUndefined();
  const listed = await server.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" }, extra);
  expect((listed?.result as { tools: Array<{ name: string }> }).tools.map((item) => item.name)).toEqual(["add", "boom"]);
  expect((await server.handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "add", arguments: { a: 2, b: 3 } } }, extra))?.result).toEqual({ content: [{ type: "text", text: "5" }] });
  const missing = await server.handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "add", arguments: { a: 2 } } }, extra);
  expect(missing?.result).toMatchObject({ isError: true, content: [{ text: "Invalid arguments for add: missing required argument b." }] });
  const wrong = await server.handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "add", arguments: { a: "x", b: 1 } } }, extra);
  expect(wrong?.result).toMatchObject({ isError: true });
  const extraField = await server.handle({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "add", arguments: { a: 1, b: 1, c: 1 } } }, extra);
  expect(JSON.stringify(extraField?.result)).toContain("unknown argument c");
  expect((await server.handle({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "boom" } }, extra))?.result).toMatchObject({ isError: true, content: [{ text: "awaria" }] });
  expect((await server.handle({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "none" } }, extra))?.error?.code).toBe(-32602);
  expect((await server.handle({ jsonrpc: "2.0", id: 9, method: "resources/list" }, extra))?.error?.code).toBe(-32601);
});

test("opcje przechodzą na argumenty rozpoznawane przez parser procesu", () => {
  const args = buildArguments({
    model: "o1",
    fallbackModel: "s1",
    permissionMode: "acceptEdits",
    maxTurns: 7,
    permissionPromptToolName: "mcp__calc__ask",
    settingSources: ["user", "project"],
    allowedTools: ["Read", "Bash(git:*)"],
    disallowedTools: ["WebFetch"],
    additionalDirectories: ["/work/a", "/work/b"],
    resume: "sess-1",
    includePartialMessages: true,
    mcpServers: { calc: createSdkMcpServer({ name: "calc" }), files: { command: "files-mcp", args: ["--ro"] } },
    extraArgs: { "max-budget-usd": "2.5", "dangerously-skip-permissions": null },
  });
  expect(args.slice(0, 3)).toEqual(["--print", "--input-format", "stream-json"]);
  const parsed = parseCliArguments(args);
  expect(parsed.unknown).toEqual([]);
  expect(parsed).toMatchObject({ print: true, inputFormat: "stream-json", outputFormat: "stream-json", model: "o1", permissionMode: "acceptEdits", maxTurns: "7", includePartialMessages: true, resume: "sess-1", dangerouslySkipPermissions: true });
  expect(parsed.addDirs).toEqual(["/work/a", "/work/b"]);
  expect(parsed.allowedTools).toContain("Read");
  expect(parsed.disallowedTools).toContain("WebFetch");
  expect(parsed.mcpConfig).toHaveLength(1);
  expect(JSON.parse(parsed.mcpConfig[0] ?? "{}")).toEqual({ mcpServers: { files: { command: "files-mcp", args: ["--ro"] } } });
  expect(args).toContain("--fallback-model");
  expect(args).toContain("--setting-sources");
  expect(args.at(-1)).toBe("--dangerously-skip-permissions");
});

test("resolveLaunch wybiera uruchamiacz według rozszerzenia i opcji", () => {
  expect(resolveLaunch({ pathToExecutable: "/x/cli.ts" })).toEqual({ command: "bun", args: ["/x/cli.ts"] });
  expect(resolveLaunch({ pathToExecutable: "/x/cli.js", executable: "node", executableArgs: ["--no-warnings"] })).toEqual({ command: "node", args: ["--no-warnings", "/x/cli.js"] });
  expect(resolveLaunch({ pathToExecutable: "/usr/bin/danaco-code" })).toEqual({ command: "/usr/bin/danaco-code", args: [] });
  expect(resolveLaunch({}, null)).toEqual({ command: "danaco-code", args: [] });
  expect(resolveLaunch({}, "/repo/cli.ts")).toEqual({ command: "bun", args: ["/repo/cli.ts"] });
});

test("query() zwraca komunikaty procesu i kończy po wyniku", async () => {
  const rows = await collect(query({ prompt: "cześć", options: { pathToExecutable: FAKE } }));
  expect(rows.map((row) => row.type)).toEqual(["system", "assistant", "result"]);
  expect(text(rows)).toBe("echo: cześć");
  expect(rows.at(-1)).toMatchObject({ subtype: "success", result: "done" });
});

test("query() przekazuje opcje do procesu i initialize z promptem systemowym oraz serwerami SDK", async () => {
  const rows = await collect(query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "args" }, model: "h1", maxTurns: 3, extraArgs: { "max-budget-usd": "1" } } }));
  const args = JSON.parse(text(rows)) as string[];
  expect(args).toEqual(expect.arrayContaining(["--model", "h1", "--max-turns", "3", "--max-budget-usd", "1", "--await-initialize"]));
});

test("canUseTool rozstrzyga żądania uprawnień: zgoda uzupełnia updatedInput, odmowa niesie komunikat, brak funkcji odmawia", async () => {
  const seen: Array<{ tool: string; id: string; suggestions: unknown; reason: unknown }> = [];
  const allowed = await collect(
    query({
      prompt: "x",
      options: {
        pathToExecutable: FAKE,
        env: { FAKE_MODE: "tool" },
        canUseTool: async (name, input, context) => {
          seen.push({ tool: name, id: context.toolUseID, suggestions: context.suggestions, reason: context.decisionReason });
          return { behavior: "allow", updatedInput: { ...input, command: "ls -la" } };
        },
      },
    }),
  );
  expect(JSON.parse(text(allowed))).toEqual({ behavior: "allow", updatedInput: { command: "ls -la" } });
  expect(seen).toEqual([{ tool: "Bash", id: "tu-1", suggestions: [{ type: "addRules" }], reason: "reguła" }]);
  const plain = await collect(query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "tool" }, canUseTool: () => ({ behavior: "allow" }) } }));
  expect(JSON.parse(text(plain))).toEqual({ behavior: "allow", updatedInput: { command: "ls" } });
  const denied = await collect(query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "tool" }, canUseTool: () => ({ behavior: "deny", message: "nie wolno", interrupt: true }) } }));
  expect(JSON.parse(text(denied))).toEqual({ behavior: "deny", message: "nie wolno", interrupt: true });
  const none = await collect(query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "tool" } } }));
  expect(JSON.parse(text(none))).toEqual({ behavior: "deny", message: "No canUseTool callback was provided." });
  const thrown = await collect(query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "tool" }, canUseTool: () => { throw new Error("błąd decyzji"); } } }));
  expect(JSON.parse(text(thrown))).toEqual({ error: "błąd decyzji" });
});

test("most MCP kieruje mcp_message do serwera w procesie klienta", async () => {
  const rows = await collect(query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "mcp" }, mcpServers: { calc: createSdkMcpServer({ name: "calc", tools: [adder] }) } } }));
  const body = JSON.parse(text(rows)) as { listed: { mcp_response: { result: { tools: Array<{ name: string }> } } }; called: { mcp_response: { result: unknown } }; unknown: { error: string } };
  expect(body.listed.mcp_response.result.tools.map((item) => item.name)).toEqual(["add"]);
  expect(body.called.mcp_response.result).toEqual({ content: [{ type: "text", text: "5" }] });
  expect(body.unknown.error).toContain("Unknown SDK MCP server none");
});

test("hooki klienta trafiają do initialize, a hook_callback wywołuje funkcję z danymi zdarzenia", async () => {
  const seen: unknown[] = [];
  const hooks = {
    PreToolUse: [
      {
        matcher: "Bash",
        timeout: 5,
        hooks: [
          (input: Record<string, unknown>, toolUseID: string | undefined) => {
            seen.push({ input, toolUseID });
            return { decision: "block", reason: "nie" };
          },
          () => undefined,
        ],
      },
    ],
  };
  const rows = await collect(query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "hook" }, hooks } }));
  const body = JSON.parse(text(rows)) as { wire: { PreToolUse: Array<{ matcher: string; timeout: number; hookCallbackIds: string[] }> }; first: unknown; second: unknown; unknown: { error: string } };
  expect(body.wire.PreToolUse[0]).toEqual({ matcher: "Bash", timeout: 5, hookCallbackIds: ["hook_1", "hook_2"] });
  expect(body.first).toEqual({ decision: "block", reason: "nie" });
  expect(body.second).toEqual({});
  expect(body.unknown.error).toContain("Unknown hook callback hook_99");
  expect(seen).toEqual([{ input: { hook_event_name: "PreToolUse", tool_name: "Bash" }, toolUseID: "tu-9" }]);
});

test("wejście strumieniowe: kilka wiadomości, jedno zamknięcie po ostatnim wyniku", async () => {
  async function* prompts(): AsyncGenerator<SdkUserMessage> {
    yield { type: "user", message: { role: "user", content: "pierwsza" } };
    yield { type: "user", message: { role: "user", content: "druga" } };
  }
  const rows = await collect(query({ prompt: prompts(), options: { pathToExecutable: FAKE } }));
  expect(rows.filter((row) => row.type === "result")).toHaveLength(2);
  const spoken = rows.filter((row) => row.type === "assistant").map((row) => text([row]));
  expect(spoken).toEqual(["echo: pierwsza", "echo: druga"]);
});

test("sterowanie: interrupt, setPermissionMode i setModel wysyłają żądania sterujące", async () => {
  const stream = query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "slow" } } });
  const first = await stream.next();
  expect((first.value as SdkMessage).type).toBe("system");
  await stream.setPermissionMode("plan");
  await stream.setModel("s1");
  await stream.interrupt();
  const rest: SdkMessage[] = [];
  for await (const row of stream) rest.push(row);
  expect(rest.map((row) => row.type)).toEqual(["result"]);
  expect(rest[0]).toMatchObject({ result: "interrupted" });
  await expect(stream.interrupt()).rejects.toThrow(/already finished/);
});

test("błąd uruchomienia procesu i kod wyjścia zgłaszają wyjątek z końcówką stderr; stderr trafia do odbiornika", async () => {
  const stderr: string[] = [];
  await expect(collect(query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "fail" }, stderr: (data) => void stderr.push(data) } }))).rejects.toThrow(/exited with code 3: brak konta/);
  expect(stderr.join("")).toContain("brak konta");
  await expect(collect(query({ prompt: "x", options: { pathToExecutable: "/nie/ma/takiego", executable: "/nie/ma/uruchamiacza" } }))).rejects.toThrow();
});

test("maxBufferSize przerywa zbyt długi wiersz wyjścia", async () => {
  await expect(collect(query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "bigline" }, maxBufferSize: 1000 } }))).rejects.toThrow(/maxBufferSize/);
});

test("abortController i close() kończą proces bez wyjątku", async () => {
  const controller = new AbortController();
  const stream = query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "slow" }, abortController: controller } });
  await stream.next();
  controller.abort();
  const rest: SdkMessage[] = [];
  for await (const row of stream) rest.push(row);
  expect(rest).toEqual([]);
  const closed = query({ prompt: "x", options: { pathToExecutable: FAKE, env: { FAKE_MODE: "slow" } } });
  await closed.next();
  closed.close();
  expect((await closed.next()).done).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
