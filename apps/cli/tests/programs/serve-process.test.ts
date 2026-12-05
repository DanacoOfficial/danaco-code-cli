// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/programs/serve-process.test.ts
// Responsibility:   Test integracyjny polecenia `mcp serve`: proces potomny Code CLI obsługuje po standardowym wejściu i wyjściu uzgodnienie `initialize`, wykaz narzędzi oraz wywołanie narzędzia tylko do odczytu, a narzędzie ze skutkiem zapisu jest domyślnie odrzucane.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ENTRY = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));

type Frame = { jsonrpc: string; id?: number; result?: Record<string, unknown>; error?: { code: number; message: string } };

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-serve-process-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Uruchamia `mcp serve`, wysyła wiadomości, zamyka wejście i zwraca ramki z wyjścia oraz kod zakończenia. */
async function exchange(messages: unknown[], extraEnv: Record<string, string> = {}): Promise<{ frames: Frame[]; code: number; stderr: string }> {
  const child = Bun.spawn([process.execPath, ENTRY, "mcp", "serve"], {
    cwd: dir,
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir, ...extraEnv },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  child.stdin.write(messages.map((message) => JSON.stringify(message)).join("\n") + "\n");
  await child.stdin.end();
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  const frames = stdout
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Frame);
  return { frames, code, stderr };
}

const byId = (frames: Frame[], id: number): Frame => {
  const found = frames.find((frame) => frame.id === id);
  if (found === undefined) throw new Error(`no response with id ${id}`);
  return found;
};

test("the child process negotiates initialize, lists tools and runs a read-only tool", async () => {
  const note = join(dir, "note.txt");
  writeFileSync(note, "contents-from-the-child-process\n");
  const { frames, code, stderr } = await exchange([
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "Read", arguments: { file_path: note } } },
  ]);

  expect(code).toBe(0);
  expect(stderr).toContain("input closed after 4 message(s)");
  expect(frames.every((frame) => frame.jsonrpc === "2.0")).toBe(true);

  expect(byId(frames, 1).result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "danaco-code" } });

  const tools = (byId(frames, 2).result?.["tools"] ?? []) as { name: string; annotations: { readOnlyHint: boolean } }[];
  const names = tools.map((tool) => tool.name);
  expect(names).toContain("Read");
  expect(names).toContain("Bash");
  expect(tools.find((tool) => tool.name === "Read")?.annotations.readOnlyHint).toBe(true);
  expect(tools.find((tool) => tool.name === "Bash")?.annotations.readOnlyHint).toBe(false);

  const read = byId(frames, 3).result as { content: { type: string; text: string }[]; isError: boolean };
  expect(read.isError).toBe(false);
  expect(read.content[0]?.text).toContain("contents-from-the-child-process");
});

test("the child process refuses a tool with a write side effect by default", async () => {
  const target = join(dir, "created.txt");
  const { frames, code } = await exchange([
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "Bash", arguments: { command: `printf x > ${target}` } } },
  ]);
  expect(code).toBe(0);
  const refused = byId(frames, 2).result as { isError: boolean; content: { text: string }[] };
  expect(refused.isError).toBe(true);
  expect(refused.content[0]?.text).toContain("is not allowed in MCP server mode");
  expect(existsSync(target)).toBe(false);
});

test("the allowed side effects come from DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW", async () => {
  const note = join(dir, "note.txt");
  writeFileSync(note, "x\n");
  const { frames } = await exchange(
    [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "Read", arguments: { file_path: note } } },
    ],
    { DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW: "none" },
  );
  const refused = byId(frames, 2).result as { isError: boolean };
  expect(refused.isError).toBe(true);
  expect(readFileSync(note, "utf8")).toBe("x\n");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
