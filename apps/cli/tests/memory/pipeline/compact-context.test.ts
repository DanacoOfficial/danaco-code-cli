// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/memory/pipeline/compact-context.test.ts
// Responsibility:   Test potoku okna kontekstu, czyszczenia wyników i kompakcji: sesja Code CLI na zaślepce bramy, zegar ustawiany przez `setSystemTime`, żądania odczytywane z zaślepki, zdarzenia z dziennika sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import { runSlash } from "../../../src/terminal/slash.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";
import { loadCostMeter } from "@danaco-code-cli/engine/service/pricing.ts";
import type { CompactionOutcome } from "@danaco-code-cli/engine/engine/compactor.ts";
import {
  betasOf,
  clearingRefused,
  contextManagementOf,
  contextManagementRejected,
  lastUserText,
  localOutputs,
  messagesOf,
  recordingHooks,
  replyWithUsage,
  serviceRows,
  startGatewayStub,
  startPipelineSession,
  terminalHost,
  textOf,
  until,
  userRow,
} from "../../../../../packages/engine/tests/memory/pipeline/gateway-stub.ts";
import type { GatewayStub, HookCall, PipelineSession, RecordedRequest, Script, StubReply } from "../../../../../packages/engine/tests/memory/pipeline/gateway-stub.ts";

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


test("D1 context: okna, źródła okna i limity wyjścia rodzin modeli Code CLI bez katalogu modeli zgodne z wbudowanym katalogiem pierwowzoru", async () => {
  const expected: [string, number, number, string][] = [
    ["danaco-haiku-4-5", 200000, 32000, "auto"],
    ["claude-sonnet-4-5", 200000, 32000, "auto"],
    ["claude-sonnet-4-6", 200000, 32000, "model-default"],
    ["claude-opus-4-1", 200000, 32000, "auto"],
    ["claude-opus-4-8", 1000000, 64000, "model-default"],
    ["claude-fable-5-2", 1000000, 128000, "model-default"],
    ["stub-unknown-model", 1000000, 32000, "unknown-model"],
  ];
  const meter = await loadCostMeter({});
  for (const [model, window, output, source] of expected) {
    session = await startPipelineSession(() => undefined, { env: { DANACO_CODE_CLI_ENGINE_MODEL: model } });
    const report = session.engine.context();
    expect([report.contextWindow, report.thresholds.effective, String(report.source)]).toEqual([window, window - Math.min(output, 20000), source]);
    expect(meter.limits(model)).toEqual({ contextWindow: window, maxOutputTokens: output });
    await session.close();
    session = undefined;
  }
});

/** Pliki źródłowe Code CLI wczytujące katalog modeli z pliku poza `loadModelCatalog`. */
function catalogReaders(): string[] {
  const root = join(import.meta.dir, "..", "..", "..", "src");
  return readdirSync(root, { recursive: true })
    .map((entry) => String(entry))
    .filter((path) => path.endsWith(".ts") && path !== join("core", "model-catalog.ts"))
    .filter((path) => readFileSync(join(root, path), "utf8").includes("ModelCatalog.load("));
}

test("D2 context: jedno źródło okna modelu loadModelCatalog dla instrukcji, kompakcji i usługi", async () => {
  expect(catalogReaders()).toEqual([]);
  const dir = mkdtempSync(join(tmpdir(), "danaco-catalog-"));
  const path = join(dir, "models.json");
  const record = {
    id: "stub-catalog-model",
    family: "stub",
    contextWindow: { window: 300000 },
    maxOutput: { default: 16000, upper: 32000 },
    caps: { thinking: false, interleavedThinking: false, context1m: false, structuredOutputs: false, effort: false, cache1h: false },
    pricing: { inputPerM: 1, outputPerM: 1, cacheWrite5mPerM: 1, cacheReadPerM: 1, webSearchPerRequest: 0 },
    status: "active",
  };
  writeFileSync(path, JSON.stringify([record]));
  const env = { DANACO_CODE_CLI_ENGINE_MODEL: "stub-catalog-model", DANACO_CODE_CLI_MODEL_CATALOG_PATH: path };
  try {
    session = await startPipelineSession(() => undefined, { env, project: { "DANACO.md": "x".repeat(50000) } });
    await session.engine.send("pierwsza", {}, signal());
    const report = session.engine.context();
    expect([report.contextWindow, report.thresholds.effective, report.thresholds.compactAt]).toEqual([300000, 284000, 271000]);
    expect(journalOf(session.journal(), "memory.instructions_limit").map((payload) => payload["limitChars"])).toEqual([45000]);
    expect((await loadCostMeter(env)).limits("stub-catalog-model")).toEqual({ contextWindow: 300000, maxOutputTokens: 16000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const CONTEXT_WARN = ["Kontekst: 150000 z 200000 tokenów (75%).", "Autokompakcja: okno 200000 tokenów (źródło auto), próg 167000 tokenów.", "Poziom: warn.", "83% context used"].join("\n");

test("D3 context: /context w terminalu i usłudze oraz get_context_usage podają zajętość, okno, próg, poziom i wskaźnik", async () => {
  session = await startPipelineSession(() => replyWithUsage("gotowe", 150000), { env: { DANACO_CODE_CLI_ENGINE_MODEL: "danaco-haiku-4-5" } });
  const before = await runSlash(terminalHost(session.engine, session.cwd), "/context");
  expect(before).toEqual({ kind: "text", text: ["Kontekst: 0 z 200000 tokenów (0%).", "Autokompakcja: okno 200000 tokenów (źródło auto), próg 167000 tokenów.", "Poziom: ok."].join("\n") });
  await session.engine.send("pierwsza", {}, signal());
  expect(await runSlash(terminalHost(session.engine, session.cwd), "/context")).toEqual({ kind: "text", text: CONTEXT_WARN });
  const rows = await serviceRows(session.engine, session.cwd, [userRow("/context"), { type: "control_request", request_id: "c1", request: { subtype: "get_context_usage" } }]);
  expect(localOutputs(rows)).toEqual([CONTEXT_WARN]);
  const usage = rows.find((row) => row["type"] === "control_response")!["response"] as Row;
  expect(usage["response"]).toEqual({
    totalTokens: 150000,
    maxTokens: 200000,
    rawMaxTokens: 200000,
    percentage: 75,
    model: "danaco-haiku-4-5",
    autoCompactThreshold: 167000,
    isAutoCompactEnabled: true,
    autocompactSource: "auto",
    level: "warn",
    indicator: "83% context used",
  });
});

test("D5 context: /autocompact ustawia okno autokompakcji sesji w obu trybach, a zmienna środowiska ma pierwszeństwo", async () => {
  session = await startPipelineSession(() => undefined, { env: { DANACO_CODE_CLI_ENGINE_MODEL: "danaco-haiku-4-5" } });
  const host = terminalHost(session.engine, session.cwd);
  expect(await runSlash(host, "/autocompact 150000")).toEqual({ kind: "text", text: "Auto-compact window set to 150000 tokens; compaction starts at 117000 tokens." });
  expect(session.engine.context().source).toBe("settings");
  const rows = await serviceRows(session.engine, session.cwd, [userRow("/autocompact 120k"), userRow("/context")]);
  expect(localOutputs(rows)[0]).toBe("Auto-compact window set to 120000 tokens; compaction starts at 87000 tokens.");
  expect(localOutputs(rows)[1]).toContain("Autokompakcja: okno 120000 tokenów (źródło settings), próg 87000 tokenów.");
  await session.close();
  session = await startPipelineSession(() => undefined, { env: { DANACO_CODE_CLI_ENGINE_MODEL: "danaco-haiku-4-5", DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "180k" } });
  const text = await runSlash(terminalHost(session.engine, session.cwd), "/autocompact 150000");
  expect(text).toEqual({ kind: "text", text: "The session auto-compact window of 150000 tokens is stored, but DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW takes precedence: the window stays 180000 tokens." });
  expect(session.engine.context().source).toBe("env");
});

test("D5 context: kolejne sprawdzenie progu przed żądaniem używa okna /autocompact i zachowuje ostatnią rundę", async () => {
  session = await startPipelineSession(scripted([replyWithUsage("pierwsza", 120000), replyWithUsage("druga", 120000)]), { env: { DANACO_CODE_CLI_ENGINE_MODEL: "danaco-haiku-4-5" } });
  await session.engine.send("pierwsza", {}, signal());
  await session.engine.send("druga", {}, signal());
  expect(session.gateway.requests.filter(isSummary)).toHaveLength(0);
  await runSlash(terminalHost(session.engine, session.cwd), "/autocompact 150000");
  const outcomes: CompactionOutcome[] = [];
  await session.engine.send("trzecia", { compacted: (outcome) => void outcomes.push(outcome) }, signal());
  expect(session.gateway.requests.filter(isSummary)).toHaveLength(1);
  expect(outcomes.map((outcome) => [outcome.trigger, outcome.kept.length > 0])).toEqual([["auto", true]]);
  expect(session.engine.context().usedTokens).toBeLessThan(117000);
});

const CLEARING_EDIT = {
  type: "clear_tool_uses_20250919",
  trigger: { type: "tool_uses", value: 27 },
  keep: { type: "tool_uses", value: 12 },
  clear_at_least: { type: "input_tokens", value: 20000 },
  exclude_tools: [],
};

test("D6 context: po bezczynności powyżej 3900 s żądanie niesie context_management clear_tool_uses_20250919 i betę", async () => {
  at(START);
  session = await startPipelineSession(() => undefined, { env: { DANACO_CODE_CLI_ENGINE_MODEL: "stub-clearing-on" } });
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
    session = await startPipelineSession(() => undefined, { env: { DANACO_CODE_CLI_ENGINE_MODEL: "stub-clearing-" + mode, DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING: mode } });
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
  session = await startPipelineSession((request) => (request.index === 2 ? clearingRefused(model) : undefined), { env: { DANACO_CODE_CLI_ENGINE_MODEL: model } });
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
  session = await startPipelineSession((request) => (request.index === 2 ? contextManagementRejected() : undefined), { env: { DANACO_CODE_CLI_ENGINE_MODEL: model } });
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

/** Funkcja dotyczy: osiem wywołań narzędzia Read z wynikami po 30000 znaków (7500 tokenów szacunku). */
function readHistory(): MessageParam[] {
  const history: MessageParam[] = [{ role: "user", content: "przeczytaj pliki" }];
  for (let index = 1; index <= 8; index++) {
    history.push({ role: "assistant", content: [{ type: "tool_use", id: "toolu_" + String(index), name: "Read", input: { file_path: "/tmp/plik-" + String(index) } }] });
    history.push({ role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_" + String(index), content: String(index).repeat(RESULT_CHARS) }] });
  }
  history.push({ role: "assistant", content: "przeczytane" });
  return history;
}

/** Funkcja dotyczy: sesja wznowiona z zapisu: historia z wynikami narzędzi i tura zakończona przed dwiema godzinami. */
async function startResumed(script: Script, env: Record<string, string>): Promise<ResumedSession> {
  const root = mkdtempSync(join(tmpdir(), "danaco-compact-context-"));
  const cwd = join(root, "project");
  const id = "resumed-session";
  const dir = join(root, "sessions", id);
  for (const path of [cwd, join(root, "home"), dir]) mkdirSync(path, { recursive: true });
  const model = env["DANACO_CODE_CLI_ENGINE_MODEL"] ?? "stub";
  const ended = Date.now() - 7200000;
  const turns = [{ number: 1, message: "przeczytaj pliki", startedAt: ended - 100000, endedAt: ended, index: 0 }];
  // Migracja zapisu daje wpisom transkryptu czas zapisu, więc zapis następuje w chwili końca tury.
  const saved = { version: 1, sessionId: id, model, cwd, savedAt: new Date(ended).toISOString(), messages: readHistory(), turns };
  writeFileSync(join(dir, "history.json"), JSON.stringify(saved) + "\n", { mode: 0o600 });
  const gateway = startGatewayStub(script);
  const hookCalls: HookCall[] = [];
  const engineEnv = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: join(root, "home"), DANACO_CODE_CLI_CODE_CONFIG_DIR: join(root, "home", ".danaco"), DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco", DANACO_CODE_CLI_ACCESS_KEY: "test-key", DANACO_CODE_CLI_CODE_API_URL: gateway.url, DANACO_AUTH_ACCOUNTS_DIR: join(root, "accounts"), DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: join(root, "sessions"), ...env };
  const engine = await createEngine({ env: engineEnv, cwd, launch: { kind: "resume", target: { sessionId: id }, fork: false, persist: true }, permission: async () => ({ behavior: "allow" }), hooks: recordingHooks(hookCalls) });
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
  resumed = await startResumed((request) => (request.index === 1 ? clearingRefused(model) : undefined), { DANACO_CODE_CLI_ENGINE_MODEL: model });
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
  resumed = await startResumed(() => undefined, { DANACO_CODE_CLI_ENGINE_MODEL: "stub-off-microcompact", DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING: "off" });
  await resumed.engine.send("wracam po przerwie", {}, signal());
  const first = resumed.gateway.requests[0]!;
  expect(contextManagementOf(first.body)).toBeUndefined();
  expect(toolResults(first.body).filter((block) => String(block["content"]).startsWith("<persisted-output>"))).toHaveLength(3);
  expect(existsSync(join(resumed.dir, "tool-results"))).toBe(true);
  await resumed.close();
  resumed = await startResumed(() => undefined, { DANACO_CODE_CLI_ENGINE_MODEL: "stub-off-threshold", DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING: "off", DANACO_CODE_CLI_CONTEXT_MICROCOMPACT_MIN_SAVED_TOKENS: "30000" });
  await resumed.engine.send("wracam po przerwie", {}, signal());
  expect(toolResults(resumed.gateway.requests[0]!.body).every((block) => String(block["content"]).length === RESULT_CHARS)).toBe(true);
  expect(journalOf(resumed.journal(), "context.microcompact")).toEqual([]);
});

const SUMMARY = "<analysis>przegląd rozmowy</analysis>\n<summary>1. Primary Request and Intent: test kontekstu</summary>";

function isSummary(request: RecordedRequest): boolean {
  return lastUserText(request.body).includes("CRITICAL: Respond with TEXT ONLY");
}

/** Funkcja dotyczy: kolejka odpowiedzi tury ze ścieżkami względem katalogu projektu sesji; streszczenie z blokiem `<summary>`. */
function scripted(turns: (StubReply | undefined)[]): Script {
  return (request) => {
    if (isSummary(request)) return { kind: "stream", blocks: [{ type: "text", text: SUMMARY }] };
    const reply = turns.shift();
    return reply === undefined ? undefined : (JSON.parse(JSON.stringify(reply).replaceAll("$CWD", session!.cwd)) as StubReply);
  };
}

function toolCall(id: string, name: string, input: Row, tokens = 1000): StubReply {
  return { kind: "stream", blocks: [{ type: "tool_use", id, name, input }], stop: "tool_use", startUsage: { input_tokens: tokens - 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
}

function requestText(request: RecordedRequest): string {
  return messagesOf(request.body).map((message) => textOf(message["content"])).join("\n");
}

test("D4 context: /compact w terminalu i usłudze wykonuje kompakcję ręczną z wierszem compact_boundary trigger manual", async () => {
  session = await startPipelineSession(scripted([]), { env: { DANACO_CODE_CLI_ENGINE_MODEL: "danaco-haiku-4-5" } });
  await session.engine.send("pierwsza", {}, signal());
  const slash = await runSlash(terminalHost(session.engine, session.cwd), "/compact skup się na testach");
  expect(slash).toEqual({ kind: "compact", instructions: "skup się na testach" });
  const outcomes: CompactionOutcome[] = [];
  await session.engine.compact({ instructions: "skup się na testach" }, { compacted: (outcome) => void outcomes.push(outcome) }, signal());
  expect(outcomes.map((outcome) => outcome.trigger)).toEqual(["manual"]);
  expect(lastUserText(session.gateway.requests.filter(isSummary)[0]!.body)).toContain("skup się na testach");
  await session.engine.send("druga", {}, signal());
  const rows = await serviceRows(session.engine, session.cwd, [userRow("/compact skup się na kodzie")]);
  const boundary = rows.find((row) => row["subtype"] === "compact_boundary");
  expect((boundary?.["compact_metadata"] as Row | undefined)?.["trigger"]).toBe("manual");
  expect(localOutputs(rows)[0]).toMatch(/^Conversation compacted: \d+ → \d+ tokens\.$/);
  expect(lastUserText(session.gateway.requests.filter(isSummary)[1]!.body)).toContain("skup się na kodzie");
});

test("D4 context: przy DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED=false /compact odpowiada komunikatem bez żądania, a wskaźnik nie podpowiada /compact", async () => {
  session = await startPipelineSession(scripted([replyWithUsage("gotowe", 170000)]), { env: { DANACO_CODE_CLI_ENGINE_MODEL: "danaco-haiku-4-5", DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED: "false" } });
  await session.engine.send("pierwsza", {}, signal());
  expect(session.engine.context().indicator).toBe("Context low (6% remaining)");
  expect(await runSlash(terminalHost(session.engine, session.cwd), "/compact")).toEqual({ kind: "compact", instructions: "" });
  await expect(session.engine.compact({}, {}, signal())).rejects.toThrow("Compaction is turned off: DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED is false.");
  const rows = await serviceRows(session.engine, session.cwd, [userRow("/compact")]);
  expect(localOutputs(rows)).toEqual(["Compaction is turned off: DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED is false."]);
  expect(rows.some((row) => row["subtype"] === "compact_boundary")).toBe(false);
  expect(session.gateway.requests.filter(isSummary)).toHaveLength(0);
});

/** Funkcja dotyczy: definicje narzędzi doręczone w sesji: nazwa narzędzia i powód z treści zdarzenia `definition`. */
function definitionsOf(engine: PipelineSession["engine"]): { tool: string; text: string }[] {
  const seen: { tool: string; text: string }[] = [];
  engine.onDelivery((delivered) => {
    if (delivered.event.type === "definition") seen.push({ tool: delivered.event.tool, text: delivered.text });
  });
  return seen;
}

test("D9 context: po kompakcji z zachowaną rundą narzędzie natywne dostaje definicję ponownie, a pominięte są odnotowane", async () => {
  session = await startPipelineSession(
    scripted([
      toolCall("toolu_stat", "Stat", { paths: ["$CWD"] }),
      undefined,
      toolCall("toolu_read", "Read", { file_path: "$CWD/notes.txt" }, 80000),
      undefined,
      toolCall("toolu_stat_2", "Stat", { paths: ["$CWD"] }),
      undefined,
    ]),
    { env: { DANACO_CODE_CLI_ENGINE_MODEL: "danaco-haiku-4-5", DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "100k" }, project: { "notes.txt": "notatki" } },
  );
  const definitions = definitionsOf(session.engine);
  const once = { follow: false };
  await session.engine.send("pierwsza", {}, signal(), once);
  const outcomes: CompactionOutcome[] = [];
  await session.engine.send("druga", { compacted: (outcome) => void outcomes.push(outcome) }, signal(), once);
  expect(outcomes).toHaveLength(1);
  expect(outcomes[0]!.kept.length).toBe(2);
  expect(outcomes[0]!.boundary.compactMetadata.preCompactDiscoveredTools).toEqual(["Read", "Stat"]);
  expect(journalOf(session.journal(), "context.tools_dropped_at_compaction")).toEqual([{ dropped: 1, tools: ["Stat"] }]);
  await session.engine.send("trzecia", {}, signal(), once);
  await session.engine.send("czwarta", {}, signal(), once);
  const reasons = definitions.map((item) => item.tool + ": " + (/\): ([^;.]+)/.exec(item.text)?.[1] ?? ""));
  expect(reasons).toEqual(["Stat: pierwsze wywołanie w sesji", "Read: pierwsze wywołanie w sesji", "Read: ponowne doręczenie po kompakcji kontekstu", "Stat: pierwsze wywołanie w sesji"]);
  const summaryAt = session.gateway.requests.findIndex(isSummary);
  const later = session.gateway.requests.slice(summaryAt + 1).map(requestText).join("\n");
  expect(later).toMatch(/Definicja narzędzia Read \(plugin files\): ponowne doręczenie po kompakcji kontekstu/);
  expect(later).toMatch(/Definicja narzędzia Stat \(plugin files\): pierwsze wywołanie w sesji/);
});

test("D10 context: reakcja po kompakcji dołącza ponownie plik zagnieżdżony i przeładowuje instrukcje z load_reason compact", async () => {
  session = await startPipelineSession(
    scripted([toolCall("toolu_1", "Read", { file_path: "$CWD/pkg/src/x.ts" }), undefined, toolCall("toolu_2", "Read", { file_path: "$CWD/pkg/src/x.ts" }), undefined]),
    { env: { DANACO_CODE_CLI_ENGINE_MODEL: "danaco-haiku-4-5" }, project: { "DANACO.md": "Zasada projektu.", "pkg/DANACO.md": "Zasada pakietu.", "pkg/src/x.ts": "export {};" } },
  );
  await session.engine.send("pierwsza", {}, signal());
  const nested = (): number => session!.gateway.requests.filter((request) => !isSummary(request) && requestText(request).includes("Zasada pakietu.")).length;
  expect(nested()).toBe(1);
  await session.engine.compact({}, {}, signal());
  await until(() => session!.hookCalls.some((call) => call.target === "InstructionsLoaded" && call.payload["load_reason"] === "compact"));
  await session.engine.send("druga", {}, signal());
  const last = session.gateway.requests.at(-1)!;
  expect(requestText(last)).toContain("Zasada pakietu.");
  expect(session.hookCalls.filter((call) => call.target === "InstructionsLoaded" && call.payload["load_reason"] === "compact").map((call) => call.payload["file_path"])).toContain(join(session.cwd, "DANACO.md"));
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
