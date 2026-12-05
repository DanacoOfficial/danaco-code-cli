// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/session.test.ts
// Responsibility:   Test sesji złożonej przez `createEngine` na zastępczym serwerze modelu: narzędzie w tle, tura ze zdarzenia, wykaz startowy, zamknięcie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import { loadEntries, readTranscriptFile } from "@danaco-code-cli/engine/session/transcript-reader.ts";
import type { EngineHooks } from "@danaco-code-cli/engine/hooks/engine-hooks.ts";
import { nativeSessions } from "@danaco-code-cli/engine/tools/bridge/session.ts";

type Row = Record<string, unknown>;
type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Row };

let dir = "";
let bodies: Row[] = [];
let server: ReturnType<typeof Bun.serve> | undefined;

function events(blocks: Block[], stop: string): Row[] {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const rows: Row[] = [{ type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage } }];
  blocks.forEach((block, index) => {
    if (block.type === "text") {
      rows.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      rows.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
    } else {
      rows.push({ type: "content_block_start", index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } });
      rows.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
    }
    rows.push({ type: "content_block_stop", index });
  });
  rows.push({ type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 2 } });
  rows.push({ type: "message_stop" });
  return rows;
}

/** Pierwsze żądanie wywołuje narzędzie, każde następne kończy turę raportem. */
function answer(request: number): Response {
  const rows = request === 1 ? events([{ type: "tool_use", id: "call-1", name: "Bash", input: { command: "echo engine-under-test" } }], "tool_use") : events([{ type: "text", text: "report " + String(request) }], "end_turn");
  const text = rows.map((row) => "event: " + String(row["type"]) + "\ndata: " + JSON.stringify(row) + "\n\n").join("");
  return new Response(text, { headers: { "content-type": "text/event-stream", "request-id": "request-" + String(request) } });
}

/** Asystenci nadzorujący pytają ten sam serwer równolegle z agentem; ich żądania nie wchodzą do numeracji tur. */
function fromAssistant(body: Row): boolean {
  return JSON.stringify(body["system"] ?? "").includes("# Asystent ");
}

function quietHooks(reviewed: string[] = []): EngineHooks {
  const hooks = {
    async delivered(delivery: { workId: string; tool: string }) {
      reviewed.push(delivery.tool + " " + delivery.workId);
      return ["note of the result hook"];
    },
    registry: {},
    bind: () => {},
    run: async () => ({ notices: [], contexts: [], action: "allow" }),
    prompt: async (text: string) => ({ blocked: false, content: text }),
    wrapExecute: (execute: unknown) => execute,
    permissionRequest: async () => undefined,
    variables: () => ({}),
    attachTranscript: () => {},
  };
  return hooks as unknown as EngineHooks;
}

function texts(message: unknown): string {
  const content = (message as { content: string | Row[] }).content;
  return typeof content === "string" ? content : content.map((block) => String(block["text"] ?? block["content"] ?? "")).join("\n");
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-engine-"));
  bodies = [];
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as Row;
      if (fromAssistant(body)) return answer(0);
      bodies.push(body);
      return answer(bodies.length);
    },
  });
});

afterEach(() => {
  server?.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

test("a session runs a built-in tool in the background, is woken by its result and stops the tools when it closes", async () => {
  const env = {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: dir,
    DANACO_CODE_CLI_CODE_CONFIG_DIR: join(dir, ".danaco"),
    DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco",
    DANACO_CODE_CLI_ACCESS_KEY: "test-key",
    DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:" + String(server?.port),
    DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: join(dir, "sessions"),
    DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED: "false",
  };
  const reviewed: string[] = [];
  const engine = await createEngine({ env, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks(reviewed) });
  const kinds: string[] = [];
  engine.signals.onAny((signal) => void kinds.push(signal.type === "turn_start" ? signal.type + ":" + signal.origin : signal.type));
  const result = await engine.send("run the tool", {}, new AbortController().signal);

  expect(result).toMatchObject({ end: "completed", turns: 3 });
  expect(kinds).toEqual(["turn_start:operator", "operator_message", "tool_call", "tool_result", "agent_text", "turn_end", "turn_start:delivery", "delivery", "agent_text", "turn_end"]);
  const last = bodies.at(-1) ?? {};
  const messages = last["messages"] as unknown[];
  expect(texts(messages[2])).toMatch(/^work-\d+$/);
  expect(texts(messages[3])).toBe("report 2");
  expect(texts(messages[4])).toStartWith("<task-notification>");
  expect(texts(messages[4])).toContain("engine-under-test");
  expect(texts(messages[4])).toContain("<system-reminder>\nnote of the result hook\n</system-reminder>");
  expect(reviewed).toEqual(["Bash " + texts(messages[2])]);
  expect(JSON.stringify(last["system"])).toContain("Narzędzia wbudowane");
  const bash = (last["tools"] as Row[]).find((tool) => tool["name"] === "Bash");
  expect(bash?.["input_schema"]).toEqual({ type: "object" });
  expect(engine.wake.pending()).toBe(false);
  expect(engine.turns().map((turn) => [turn.number, turn.message])).toEqual([[1, "run the tool"]]);

  const path = join(engine.session.dir, "transcript.jsonl");
  const saved = loadEntries(readTranscriptFile(path), path);
  expect(saved.messages).toHaveLength(6);
  expect(saved.turns.map((turn) => turn.number)).toEqual([1]);
  const journalTypes = readFileSync(join(engine.session.dir, "events.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => (JSON.parse(line) as Row)["type"]);
  expect(journalTypes.filter((type) => type === "usage.settled")).toHaveLength(3);
  expect(journalTypes.filter((type) => type === "cache.settled")).toHaveLength(3);
  expect(existsSync(join(engine.session.dir, "native", "results"))).toBe(true);

  expect(nativeSessions.get(engine.session.dir)).toBeDefined();
  await engine.close("test finished");
  expect(nativeSessions.get(engine.session.dir)).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
