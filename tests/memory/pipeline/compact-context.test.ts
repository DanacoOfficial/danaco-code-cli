// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test potoku kontekstu i kompakcji (kryteria D dokumentu
// /danaco-nexus/danaco-projects/danaco-code/docs/memory/memory-compaction-wiring.md):
// sesja Code CLI na zaślepce bramy, zegar ustawiany przez `setSystemTime`, żądania odczytywane
// z zaślepki, zdarzenia z dziennika sesji.

import { afterEach, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "../../../src/engine/index.ts";
import { saveTranscript, transcriptPath } from "../../../src/engine/transcript.ts";
import type { MessageParam } from "../../../src/sdk/types.ts";
import { betasOf, clearingRefused, contextManagementOf, contextManagementRejected, messagesOf, recordingHooks, startGatewayStub, startPipelineSession } from "./gateway-stub.ts";
import type { GatewayStub, HookCall, PipelineSession, Script } from "./gateway-stub.ts";

type Row = Record<string, unknown>;

const BETA = "context-management-2025-06-27";
const START = new Date("2026-11-20T10:00:00Z").getTime();
const IDLE_MS = 3960 * 1000;

let session: PipelineSession | undefined;
let resumed: ResumedSession | undefined;

afterEach(async () => {
  setSystemTime();
  await session?.close();
  await resumed?.close();
  session = undefined;
  resumed = undefined;
});

function at(ms: number): void {
  setSystemTime(new Date(ms));
}

function signal(): AbortSignal {
  return new AbortController().signal;
}

function journalOf(rows: Row[], type: string): Row[] {
  return rows.filter((row) => row["type"] === type).map((row) => row["payload"] as Row);
}

const CLEARING_EDIT = {
  type: "clear_tool_uses_20250919",
  trigger: { type: "tool_uses", value: 27 },
  keep: { type: "tool_uses", value: 12 },
  clear_at_least: { type: "input_tokens", value: 20000 },
  exclude_tools: [],
};

test("D6 context: po bezczynności powyżej 3900 s żądanie niesie context_management clear_tool_uses_20250919 i betę", async () => {
  at(START);
  session = await startPipelineSession(() => undefined, { env: { DANACO_ENGINE_MODEL: "stub-clearing-on" } });
  await session.engine.send("pierwsza", {}, signal());
  at(START + 1000);
  await session.engine.send("druga bez przerwy", {}, signal());
  at(START + 1000 + IDLE_MS);
  await session.engine.send("trzecia po przerwie", {}, signal());
  at(START + 2000 + IDLE_MS);
  await session.engine.send("czwarta", {}, signal());
  const [first, second, third, fourth] = session.gateway.requests;
  expect(contextManagementOf(first!.body)).toBeUndefined();
  expect(contextManagementOf(second!.body)).toBeUndefined();
  expect(betasOf(second!)).not.toContain(BETA);
  expect(contextManagementOf(third!.body)).toEqual({ edits: [CLEARING_EDIT] });
  expect(betasOf(third!)).toContain(BETA);
  expect(contextManagementOf(fourth!.body)).toEqual({ edits: [CLEARING_EDIT] });
  expect(journalOf(session.journal(), "context.tool_clearing")).toEqual([{ mode: "on", model: "stub-clearing-on", idleSeconds: 3960 }]);
});

test("D6 context: tryb off nie wysyła pola, a tryb shadow zapisuje plan w dzienniku bez pola i bety", async () => {
  for (const mode of ["off", "shadow"]) {
    at(START);
    session = await startPipelineSession(() => undefined, { env: { DANACO_ENGINE_MODEL: "stub-clearing-" + mode, DANACO_CONTEXT_TOOL_CLEARING: mode } });
    await session.engine.send("pierwsza", {}, signal());
    at(START + IDLE_MS);
    await session.engine.send("druga po przerwie", {}, signal());
    const second = session.gateway.requests[1]!;
    expect(contextManagementOf(second.body)).toBeUndefined();
    expect(betasOf(second)).not.toContain(BETA);
    const planned = journalOf(session.journal(), "context.tool_clearing");
    expect(planned).toEqual(mode === "shadow" ? [{ mode: "shadow", model: "stub-clearing-shadow", idleSeconds: 3960, edits: [CLEARING_EDIT] }] : []);
    await session.close();
    session = undefined;
  }
});

test("D7 context: odrzucenie strategii przez model ponawia żądanie bez edycji i wyłącza ją dla modelu do końca procesu", async () => {
  const model = "stub-refusing-model";
  at(START);
  session = await startPipelineSession((request) => (request.index === 2 ? clearingRefused(model) : undefined), { env: { DANACO_ENGINE_MODEL: model } });
  await session.engine.send("pierwsza", {}, signal());
  at(START + IDLE_MS);
  const result = await session.engine.send("druga po przerwie", {}, signal());
  at(START + 2 * IDLE_MS);
  await session.engine.send("trzecia po kolejnej przerwie", {}, signal());
  const requests = session.gateway.requests;
  expect(result.end).toBe("completed");
  expect(requests).toHaveLength(4);
  expect(contextManagementOf(requests[1]!.body)).toEqual({ edits: [CLEARING_EDIT] });
  expect(contextManagementOf(requests[2]!.body)).toBeUndefined();
  expect(betasOf(requests[2]!)).not.toContain(BETA);
  expect(contextManagementOf(requests[3]!.body)).toBeUndefined();
  expect(journalOf(session.journal(), "context.tool_clearing.refused")).toEqual([{ model, kind: "strategy" }]);
});

test("D7 context: odrzucenie pola context_management przez API zdejmuje pole i betę do końca sesji", async () => {
  const model = "stub-field-model";
  at(START);
  session = await startPipelineSession((request) => (request.index === 2 ? contextManagementRejected() : undefined), { env: { DANACO_ENGINE_MODEL: model } });
  await session.engine.send("pierwsza", {}, signal());
  at(START + IDLE_MS);
  await session.engine.send("druga po przerwie", {}, signal());
  at(START + 2 * IDLE_MS);
  await session.engine.send("trzecia po kolejnej przerwie", {}, signal());
  const requests = session.gateway.requests;
  expect(requests).toHaveLength(4);
  expect(betasOf(requests[1]!)).toContain(BETA);
  for (const request of requests.slice(2)) {
    expect(contextManagementOf(request.body)).toBeUndefined();
    expect(betasOf(request)).not.toContain(BETA);
  }
  expect(journalOf(session.journal(), "context.tool_clearing.refused")).toEqual([{ model, kind: "field" }]);
});

interface ResumedSession {
  gateway: GatewayStub;
  engine: Awaited<ReturnType<typeof createEngine>>;
  dir: string;
  journal(): Row[];
  close(): Promise<void>;
}

const RESULT_CHARS = 30000;

/** Osiem wywołań narzędzia Read z wynikami po 30000 znaków (7500 tokenów szacunku). */
function readHistory(): MessageParam[] {
  const history: MessageParam[] = [{ role: "user", content: "przeczytaj pliki" }];
  for (let index = 1; index <= 8; index++) {
    history.push({ role: "assistant", content: [{ type: "tool_use", id: "toolu_" + String(index), name: "Read", input: { file_path: "/tmp/plik-" + String(index) } }] });
    history.push({ role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_" + String(index), content: String(index).repeat(RESULT_CHARS) }] });
  }
  history.push({ role: "assistant", content: "przeczytane" });
  return history;
}

/** Sesja wznowiona z zapisu: historia z wynikami narzędzi i tura zakończona przed dwiema godzinami. */
async function startResumed(script: Script, env: Record<string, string>): Promise<ResumedSession> {
  const root = mkdtempSync(join(tmpdir(), "danaco-compact-context-"));
  const cwd = join(root, "project");
  const id = "resumed-session";
  const dir = join(root, "sessions", id);
  for (const path of [cwd, join(root, "home"), dir]) mkdirSync(path, { recursive: true });
  const model = env["DANACO_ENGINE_MODEL"] ?? "stub";
  const turns = [{ number: 1, message: "przeczytaj pliki", startedAt: Date.now() - 7300000, endedAt: Date.now() - 7200000, index: 0 }];
  saveTranscript(transcriptPath(dir, "history.json"), { sessionId: id, model, cwd, savedAt: new Date().toISOString(), messages: readHistory(), turns });
  const gateway = startGatewayStub(script);
  const hookCalls: HookCall[] = [];
  const engineEnv = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: join(root, "home"), DANACO_AUTH_API_KEY: "test-key", DANACO_AUTH_API_URL: gateway.url, DANACO_ENGINE_SESSIONS_ROOT: join(root, "sessions"), ...env };
  const engine = await createEngine({ env: engineEnv, cwd, resume: id, permission: async () => ({ behavior: "allow" }), hooks: recordingHooks(hookCalls) });
  const journal = (): Row[] =>
    readFileSync(join(engine.session.dir, "events.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as Row);
  const close = async (): Promise<void> => {
    await engine.close("compact context test finished");
    gateway.stop();
    rmSync(root, { recursive: true, force: true });
  };
  return { gateway, engine, dir, journal, close };
}

function toolResults(body: Row): Row[] {
  return messagesOf(body).flatMap((message) => (Array.isArray(message["content"]) ? (message["content"] as Row[]) : [])).filter((block) => block["type"] === "tool_result");
}

test("D8 context: przy odmowie edycji i powrocie po bezczynności stare wyniki narzędzi są zastąpione odnośnikiem do pliku sesji", async () => {
  const model = "stub-refusing-before-microcompact";
  resumed = await startResumed((request) => (request.index === 1 ? clearingRefused(model) : undefined), { DANACO_ENGINE_MODEL: model });
  await resumed.engine.send("wracam po przerwie", {}, signal());
  const [refused, retried] = resumed.gateway.requests;
  expect(contextManagementOf(refused!.body)).toEqual({ edits: [CLEARING_EDIT] });
  expect(toolResults(refused!.body).every((block) => String(block["content"]).length === RESULT_CHARS)).toBe(true);
  const results = toolResults(retried!.body);
  expect(results).toHaveLength(8);
  for (const block of results.slice(0, 3)) {
    const path = join(resumed.dir, "tool-results", String(block["tool_use_id"]) + ".txt");
    expect(block["content"]).toBe(`<persisted-output>Tool result saved to: ${path}\n\nUse Read to view</persisted-output>`);
    expect(readFileSync(path, "utf8")).toHaveLength(RESULT_CHARS);
  }
  for (const block of results.slice(3)) expect(String(block["content"])).toHaveLength(RESULT_CHARS);
  expect(journalOf(resumed.journal(), "context.microcompact")).toEqual([{ toolsCleared: 3, toolsKept: 5, keepRecent: 5, tokensSaved: 22500, trigger: "idle" }]);
});

test("D8 context: tryb off czyści stare wyniki po bezczynności bez pola, a oszczędność poniżej progu zostawia historię", async () => {
  resumed = await startResumed(() => undefined, { DANACO_ENGINE_MODEL: "stub-off-microcompact", DANACO_CONTEXT_TOOL_CLEARING: "off" });
  await resumed.engine.send("wracam po przerwie", {}, signal());
  const first = resumed.gateway.requests[0]!;
  expect(contextManagementOf(first.body)).toBeUndefined();
  expect(toolResults(first.body).filter((block) => String(block["content"]).startsWith("<persisted-output>"))).toHaveLength(3);
  expect(existsSync(join(resumed.dir, "tool-results"))).toBe(true);
  await resumed.close();
  resumed = await startResumed(() => undefined, { DANACO_ENGINE_MODEL: "stub-off-threshold", DANACO_CONTEXT_TOOL_CLEARING: "off", DANACO_CONTEXT_MICROCOMPACT_MIN_SAVED_TOKENS: "30000" });
  await resumed.engine.send("wracam po przerwie", {}, signal());
  expect(toolResults(resumed.gateway.requests[0]!.body).every((block) => String(block["content"]).length === RESULT_CHARS)).toBe(true);
  expect(journalOf(resumed.journal(), "context.microcompact")).toEqual([]);
});
