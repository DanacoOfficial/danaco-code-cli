// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test potoku cache, grupa Operatora: polecenie /cache w sesji Code CLI, wiersz statusu cache w
// protokole usługi oraz wybór planisty znaczników zmienną DANACO_CACHE_PLANNER.

import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createBuiltinRegistry } from "../../../src/commands/index.ts";
import { createEngine } from "../../../src/engine/index.ts";
import type { Engine } from "../../../src/engine/index.ts";
import { runSlash } from "../../../src/launcher/slash.ts";
import { runService } from "../../../src/service/runner.ts";
import { readServiceConfig } from "../../../src/service/keys.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { quietHooks, startPipelineSession } from "./gateway-stub.ts";
import type { PipelineSession, RecordedRequest, StreamReply } from "./gateway-stub.ts";

type Row = Record<string, unknown>;

let session: PipelineSession | undefined;
const extra: Engine[] = [];

afterEach(async () => {
  for (const engine of extra.splice(0)) await engine.close("pipeline test finished");
  await session?.close();
  session = undefined;
});

/** Pierwsze żądanie zapisuje prefiks, kolejne czytają go z cache. */
function cachedReply(request: RecordedRequest): StreamReply {
  const first = request.index === 1;
  return {
    kind: "stream",
    blocks: [{ type: "text", text: "odpowiedź " + String(request.index) }],
    startUsage: { input_tokens: 40, output_tokens: 1, cache_read_input_tokens: first ? 0 : 3000, cache_creation_input_tokens: first ? 3000 : 120 },
  };
}

/** Druga sesja Code CLI wznawia pierwszą w tym samym katalogu i z tą samą zaślepką bramy. */
async function resumeSession(base: PipelineSession, env: Record<string, string> = {}): Promise<Engine> {
  const engine = await createEngine({
    env: {
      PATH: process.env["PATH"] ?? "/usr/bin:/bin",
      HOME: base.dir,
      DANACO_AUTH_API_KEY: "test-key",
      DANACO_AUTH_API_URL: base.gateway.url,
      DANACO_ENGINE_SESSIONS_ROOT: join(base.dir, "sessions"),
      ...env,
    },
    cwd: base.dir,
    resume: base.engine.session.id,
    permission: async () => ({ behavior: "allow" }),
    hooks: quietHooks(),
  });
  extra.push(engine);
  return engine;
}

function lineValue(text: string, key: string): string | undefined {
  return text
    .split("\n")
    .find((line) => line.startsWith(key + ": "))
    ?.slice(key.length + 2);
}

test("D operator: polecenie /cache po dwóch turach i wznowieniu ze zmianą DANACO.md pokazuje liczby dziennika, znaczniki, unieważnienie i symulację", async () => {
  session = await startPipelineSession(cachedReply);
  await session.engine.send("pierwsza wiadomość", {}, new AbortController().signal);
  await session.engine.close("restart");
  writeFileSync(join(session.dir, "DANACO.md"), "Zasady projektu: odpowiadaj krótko.\n");
  const resumed = await resumeSession(session);
  await resumed.send("druga wiadomość", {}, new AbortController().signal);
  expect(session.gateway.requests).toHaveLength(2);
  const outcome = await runSlash({ engine: resumed, registry: createBuiltinRegistry(), version: "1.1.0", cwd: session.dir }, "/cache");
  expect(outcome?.kind).toBe("text");
  const text = outcome?.kind === "text" ? outcome.text : "";
  expect(lineValue(text, "Planista")).toBe("prototype");
  expect(lineValue(text, "Żądania")).toBe("2");
  expect(lineValue(text, "Odczyt")).toBe("3000");
  expect(lineValue(text, "Zapis")).toBe("3120 (1h: 0)");
  const last = session.gateway.requests[1]!.body;
  const tools = last["tools"] as unknown[];
  expect(text).toContain("  tools[" + String(tools.length - 1) + "] · 5m · tools · T0");
  expect(text).toMatch(/\n {2}messages\[\d+\] · 5m · messages\[\d+\] · T2/);
  expect(text).toMatch(/Unieważnienie: Powód edited, Pierwszy zmieniony blok system\[\d+\]/);
  const simulation = text.split("\n").filter((line) => /^ {2}\w+ \| \d+ \| /.test(line));
  expect(simulation.map((line) => line.trim().split(" | ")[0])).toEqual(["prototype", "economical", "balanced", "aggressive"]);
});

test("D operator: wiersz statusu cache w protokole usługi po każdej turze zawiera te same liczby co panel /cache", async () => {
  session = await startPipelineSession(cachedReply);
  const engine = session.engine;
  const rows: Row[] = [];
  const input = ["pierwsza", "druga", "/cache"].map((text) => JSON.stringify({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null }) + "\n");
  let counter = 0;
  const code = await runService({
    input: (async function* () {
      yield* input;
    })(),
    write: (text) => {
      for (const line of text.split("\n").filter(Boolean)) rows.push(JSON.parse(line) as Row);
    },
    logError: () => {},
    config: readServiceConfig({}),
    clock: systemClock,
    version: "1.1.0",
    apiKeySource: "none",
    cwd: session.dir,
    permissionMode: "default",
    includePartialMessages: false,
    replayUserMessages: false,
    maxTurns: 3,
    limits: () => ({ contextWindow: 200000, maxOutputTokens: 8192 }),
    newUuid: () => "u" + String(++counter),
    commands: createBuiltinRegistry(),
    createEngine: async () => engine,
  });
  expect(code).toBe(0);
  const statuses = rows.filter((row) => row["subtype"] === "cache_status");
  expect(statuses).toHaveLength(2);
  const last = statuses[1]!;
  const totals = (last["cache"] as { totals: Row }).totals;
  expect(totals["requests"]).toBe(2);
  expect(totals["readTokens"]).toBe(3000);
  expect(totals["writeTokens"]).toBe(3120);
  const panel = rows.find((row) => row["subtype"] === "local_command_output");
  const content = String(panel?.["content"] ?? "");
  expect(content.split("\n")[0]).toBe(String(last["status_line"]));
  expect(lineValue(content, "Odczyt")).toBe(String(totals["readTokens"]));
  expect(lineValue(content, "Żądania")).toBe(String(totals["requests"]));
  expect((last["view"] as { root: Row }).root["id"]).toBe("prompt-cache");
  const order = rows.map((row) => String(row["type"]) + "/" + String(row["subtype"] ?? ""));
  expect(order.indexOf("system/cache_status")).toBeLessThan(order.indexOf("result/success"));
});
