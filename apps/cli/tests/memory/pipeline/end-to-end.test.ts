// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/memory/pipeline/end-to-end.test.ts
// Responsibility:   Test całościowy potoku pamięci, kontekstu i kompakcji: jedna sesja Code CLI wznowiona po przerwie przechodzi na zaślepce bramy przez odrzucenie `context_management` z mikrokompakcją, odczyty plików, zmianę DANACO.md i katalogu, wyciąg pamięci w tle, poziomy okna w `/context`, autokompakcję z `prompt is too long`, hooki PreCompact i PostCompact oraz `/compact` w terminalu i usłudze. Drugi test sprawdza wyłączenie kompakcji (odpowiednik DISABLE_COMPACT pierwowzoru).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompactionOutcome } from "@danaco-code-cli/engine/engine/compactor.ts";
import { runSlash } from "../../../src/terminal/slash.ts";
import type { SlashHost } from "../../../src/terminal/slash.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";
import {
  betasOf,
  contextManagementOf,
  contextManagementRejected,
  lastUserText,
  localOutputs,
  messagesOf,
  promptTooLong,
  replyWithUsage,
  serviceRows,
  startPipelineSession,
  systemText,
  terminalHost,
  textOf,
  until,
  userRow,
} from "../../../../../packages/engine/tests/memory/pipeline/gateway-stub.ts";
import type { PipelineSession, RecordedRequest, Script, StubReply } from "../../../../../packages/engine/tests/memory/pipeline/gateway-stub.ts";

type Row = Record<string, unknown>;

const MODEL = "danaco-haiku-4-5";
const BETA = "context-management-2025-06-27";
const SUMMARY_MARK = "CRITICAL: Respond with TEXT ONLY";
const EXTRACTION_MARK = "You are now acting as the memory extraction subagent";
const SUMMARY = "<analysis>przegląd sesji</analysis>\n<summary>1. Primary Request and Intent: test całościowy potoku</summary>";
const PRECOMPACT_CONTEXT = "Zachowaj ustalenia o testach integracyjnych.";
const TRUNCATED = "[earlier conversation truncated for compaction retry]";
const RESULT_CHARS = 30000;
/** Stała dotyczy: zużycie odpowiedzi streszczenia rozpoznawane w zdarzeniach `usage.settled` dziennika kosztów. */
const SUMMARY_INPUT_TOKENS = 4321;
const MISSING = join(tmpdir(), "danaco-end-to-end-missing");
const COMPACT_HOOKS: readonly string[] = ["session.compact", "PreCompact", "SessionStart", "PostCompact"];

let session: PipelineSession | undefined;

afterEach(async () => {
  await session?.close();
  session = undefined;
});

function signal(): AbortSignal {
  return new AbortController().signal;
}

function messageTexts(request: RecordedRequest): string[] {
  return messagesOf(request.body).map((message) => textOf(message["content"]));
}

function kindOf(request: RecordedRequest): "summary" | "extraction" | "turn" {
  if (lastUserText(request.body).includes(SUMMARY_MARK)) return "summary";
  return messageTexts(request).some((text) => text.includes(EXTRACTION_MARK)) ? "extraction" : "turn";
}

function requestsOf(target: PipelineSession, kind: ReturnType<typeof kindOf>): RecordedRequest[] {
  return target.gateway.requests.filter((request) => kindOf(request) === kind);
}

function requestText(request: RecordedRequest): string {
  return messageTexts(request).join("\n");
}

function journalOf(target: PipelineSession, type: string): Row[] {
  return target.journal().filter((row) => row["type"] === type).map((row) => row["payload"] as Row);
}

function hookPayloads(target: PipelineSession, name: string): Row[] {
  return target.hookCalls.filter((call) => call.target === name).map((call) => call.payload);
}

function toolResults(request: RecordedRequest): Row[] {
  return messagesOf(request.body)
    .flatMap((message) => (Array.isArray(message["content"]) ? (message["content"] as Row[]) : []))
    .filter((block) => block["type"] === "tool_result");
}

async function slashText(host: SlashHost, line: string): Promise<string> {
  const outcome = await runSlash(host, line);
  return outcome?.kind === "text" ? outcome.text : JSON.stringify(outcome);
}

function toolCall(id: string, name: string, input: Row, tokens: number): StubReply {
  return { kind: "stream", blocks: [{ type: "tool_use", id, name, input }], stop: "tool_use", startUsage: { input_tokens: tokens - 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
}

/** Funkcja dotyczy: zapis sesji sprzed przerwy: osiem odczytów plików z wynikami po 30000 znaków (7500 tokenów szacunku). */
function restoredHistory(): MessageParam[] {
  const history: MessageParam[] = [{ role: "user", content: "przeczytaj stare pliki" }];
  for (let index = 1; index <= 8; index++) {
    const id = "toolu_old_" + String(index);
    history.push({ role: "assistant", content: [{ type: "tool_use", id, name: "Read", input: { file_path: join(MISSING, "plik-" + String(index)) } }] });
    history.push({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: String(index).repeat(RESULT_CHARS) }] });
  }
  history.push({ role: "assistant", content: "stare pliki przeczytane" });
  return history;
}

interface FlowState {
  cwd: string;
  memoryDir: string;
  held: Promise<void>;
}

/**
 * Funkcja dotyczy: odpowiedzi według rodzaju żądania: tury z kolejki, pierwsze dwa żądania streszczenia (wspólne
 * i samodzielne) z `prompt is too long`, pierwszy wyciąg wstrzymany do zwolnienia z zapisem wpisu.
 */
function flowScript(state: FlowState): Script {
  const turns: StubReply[] = [
    contextManagementRejected(),
    toolCall("toolu_notes", "Read", { file_path: "$CWD/notes.txt" }, 20000),
    replyWithUsage("notatki przeczytane", 20000),
    replyWithUsage("druga gotowa", 150000),
    toolCall("toolu_plan", "Read", { file_path: "$CWD/sub/plan.md" }, 160000),
    replyWithUsage("plan przeczytany", 170000),
  ];
  let summaries = 0;
  let extractions = 0;
  return async (request) => {
    const kind = kindOf(request);
    if (kind === "summary") return ++summaries <= 2 ? promptTooLong(200010, 200000) : { kind: "stream", blocks: [{ type: "text", text: SUMMARY }], startUsage: { input_tokens: SUMMARY_INPUT_TOKENS, output_tokens: 1 } };
    if (kind === "extraction") {
      if (++extractions > 1) return undefined;
      await state.held;
      const content = "---\nname: notes\ndescription: notatki projektu\nmetadata:\n  type: project\n---\nNotatki projektu leżą w notes.txt.";
      return { kind: "stream", blocks: [{ type: "tool_use", id: "write-1", name: "Write", input: { file_path: join(state.memoryDir, "project_notes.md"), content } }], stop: "tool_use" };
    }
    const reply = turns.shift();
    return reply === undefined ? undefined : (JSON.parse(JSON.stringify(reply).replaceAll("$CWD", state.cwd)) as StubReply);
  };
}

const CONTEXT_WARN = ["Kontekst: 150000 z 200000 tokenów (75%).", "Autokompakcja: okno 200000 tokenów (źródło env), próg 167000 tokenów.", "Poziom: warn.", "10% until auto-compact"].join("\n");

/** Tura pierwsza po przerwie: odrzucenie pola, mikrokompakcja w ponowieniu, odczyt pliku i wyciąg pamięci w tle. */
async function idleReturn(current: PipelineSession, release: () => void): Promise<void> {
  const result = await current.engine.send("wracam po przerwie", {}, signal(), { follow: false });
  expect(result.end).toBe("completed");
  expect(current.engine.memory.extracting()).toBe(true);
  expect(existsSync(join(current.memoryDir, "project_notes.md"))).toBe(false);
  const [rejected, retried] = requestsOf(current, "turn");
  expect((contextManagementOf(rejected!.body)?.["edits"] as Row[]).map((edit) => edit["type"])).toEqual(["clear_tool_uses_20250919"]);
  expect(betasOf(rejected!)).toContain(BETA);
  expect(systemText(rejected!.body)).toContain("Zasada projektu: wersja 1.");
  expect(contextManagementOf(retried!.body)).toBeUndefined();
  expect(betasOf(retried!)).not.toContain(BETA);
  const results = toolResults(retried!);
  expect(results.slice(0, 3).every((block) => String(block["content"]).startsWith("<persisted-output>Tool result saved to: "))).toBe(true);
  expect(results.slice(3).every((block) => String(block["content"]).length === RESULT_CHARS)).toBe(true);
  expect(journalOf(current, "context.tool_clearing.refused")).toEqual([{ model: MODEL, kind: "field" }]);
  expect(journalOf(current, "context.microcompact")).toEqual([{ toolsCleared: 3, toolsKept: 5, keepRecent: 5, tokensSaved: 22500, trigger: "idle" }]);
  release();
  await current.engine.memory.idle();
  expect(readFileSync(join(current.memoryDir, "project_notes.md"), "utf8")).toContain("  type: project\n---\n\nNotatki projektu leżą w notes.txt.");
  expect(readFileSync(join(current.memoryDir, "MEMORY.md"), "utf8")).toContain("(project_notes.md)");
  expect(journalOf(current, "memory.auto.extracted")[0]).toMatchObject({ written: 1 });
  expect(current.engine.context().level).toEqual({ level: "ok" });
}

/** Funkcja dotyczy: tury druga i trzecia: nowa treść DANACO.md, zmiana katalogu, odczyt pliku i poziomy warn oraz compact. */
async function growContext(current: PipelineSession, host: SlashHost): Promise<void> {
  writeFileSync(join(current.cwd, "DANACO.md"), "Zasada projektu: wersja druga, rozszerzona.");
  await current.engine.send("druga", {}, signal(), { follow: false });
  await current.engine.memory.idle();
  const second = requestsOf(current, "turn").at(-1)!;
  expect(systemText(second.body)).toContain("Zasada projektu: wersja druga, rozszerzona.");
  expect(systemText(second.body)).not.toContain("Zasada projektu: wersja 1.");
  expect(hookPayloads(current, "InstructionsLoaded").some((payload) => payload["load_reason"] === "file_changed" && payload["file_path"] === join(current.cwd, "DANACO.md"))).toBe(true);
  expect(await slashText(host, "/context")).toBe(CONTEXT_WARN);

  expect(await slashText(host, "/cd sub")).toBe(`Katalog roboczy zmieniony na sub.\nInstruction files follow ${join(current.cwd, "sub")}.`);
  await current.engine.send("trzecia", {}, signal(), { follow: false });
  await current.engine.memory.idle();
  const [readPlan, afterPlan] = requestsOf(current, "turn").slice(-2);
  expect(systemText(readPlan!.body)).toContain("Zasada podkatalogu.");
  expect(hookPayloads(current, "CwdChanged")).toEqual([{ old_cwd: current.cwd, new_cwd: join(current.cwd, "sub") }]);
  expect(contextManagementOf(afterPlan!.body)).toBeUndefined();
  expect(requestsOf(current, "summary")).toHaveLength(0);
  expect(current.gateway.requests.some((request) => requestText(request).includes("Notatki: wersja 1."))).toBe(true);
  const report = current.engine.context();
  expect([report.usedTokens, report.level.level, report.indicator]).toEqual([170000, "compact", "0% until auto-compact"]);
}

/** Funkcja dotyczy: tura czwarta: autokompakcja przed żądaniem z ponowieniem po `prompt is too long`, zachowaną rundą i plikami z dysku. */
async function autoCompact(current: PipelineSession): Promise<void> {
  writeFileSync(join(current.cwd, "notes.txt"), "Notatki: wersja 2 po zmianie na dysku.");
  const outcomes: CompactionOutcome[] = [];
  const result = await current.engine.send("czwarta", { compacted: (outcome) => void outcomes.push(outcome) }, signal(), { follow: false });
  expect(result.end).toBe("completed");
  expect(outcomes.map((outcome) => [outcome.trigger, outcome.ptlAttempts, outcome.kept.length])).toEqual([["auto", 1, 2]]);
  expect(outcomes[0]!.preTokens).toBeGreaterThanOrEqual(170000);
  const [shared, standalone, retried] = requestsOf(current, "summary");
  expect(shared!.body["tools"]).toEqual(requestsOf(current, "turn")[0]!.body["tools"]);
  expect(standalone!.body["tools"]).toBeUndefined();
  expect(lastUserText(shared!.body)).toContain("Additional Instructions:\n" + PRECOMPACT_CONTEXT);
  expect(requestText(shared!)).toContain("przeczytaj stare pliki");
  expect(requestText(retried!)).not.toContain("przeczytaj stare pliki");
  expect(messageTexts(retried!)[0]).toBe(TRUNCATED);
  expect(journalOf(current, "context.compact.ptl_retry").map((payload) => payload["attempt"])).toEqual([1]);
  const texts = messageTexts(requestsOf(current, "turn").at(-1)!);
  expect(texts[0]).toStartWith("This session is being continued from a previous conversation");
  expect(texts[0]).toContain("1. Primary Request and Intent: test całościowy potoku");
  expect(texts[1]).toBe("plan przeczytany");
  expect(texts[2]).toContain("czwarta");
  expect(texts[2]).toContain("Result of calling the Read tool:\nNotatki: wersja 2 po zmianie na dysku.");
  expect(texts[2]).toContain("Result of calling the Read tool:\nPlan: krok pierwszy.");
  expect(texts.join("\n")).not.toContain("Notatki: wersja 1.");
  await until(() => hookPayloads(current, "InstructionsLoaded").some((payload) => payload["load_reason"] === "compact"));
}

test("sesja wieloturowa przechodzi przez pamięć, okno kontekstu i kompakcję w potoku terminala i usługi", async () => {
  let release: () => void = () => {};
  const state: FlowState = { cwd: "", memoryDir: "", held: new Promise<void>((resolve) => (release = resolve)) };
  session = await startPipelineSession(flowScript(state), {
    env: { DANACO_CODE_CLI_ENGINE_MODEL: MODEL, DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "200k", DANACO_CODE_CLI_CONTEXT_PRECOMPUTE_BUFFER_FRACTION: "0", DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED: "true" },
    project: { "DANACO.md": "Zasada projektu: wersja 1.", "notes.txt": "Notatki: wersja 1.", "sub/DANACO.md": "Zasada podkatalogu.", "sub/plan.md": "Plan: krok pierwszy." },
    hooks: (target) => (target === "PreCompact" ? { contexts: [PRECOMPACT_CONTEXT] } : undefined),
    restored: { messages: restoredHistory(), endedAt: Date.now() - 2 * 3600 * 1000 },
  });
  const current = session;
  state.cwd = current.cwd;
  state.memoryDir = current.memoryDir;
  const host = terminalHost(current.engine, current.cwd);

  await idleReturn(current, release);
  await growContext(current, host);
  await autoCompact(current);

  expect(await runSlash(host, "/compact skup się na testach")).toEqual({ kind: "compact", instructions: "skup się na testach" });
  const manual = await current.engine.compact({ instructions: "skup się na testach" }, {}, signal());
  expect(manual.trigger).toBe("manual");
  expect(lastUserText(requestsOf(current, "summary").at(-1)!.body)).toContain("skup się na testach");
  expect(hookPayloads(current, "PreCompact").at(-1)).toEqual({ trigger: "manual", custom_instructions: "skup się na testach" });

  const rows = await serviceRows(current.engine, current.cwd, [userRow("/compact skup się na kodzie"), userRow("/context"), { type: "control_request", request_id: "c1", request: { subtype: "get_context_usage" } }]);
  const boundary = rows.find((row) => row["subtype"] === "compact_boundary")?.["compact_metadata"] as Row | undefined;
  expect(boundary?.["trigger"]).toBe("manual");
  const [compacted, context] = localOutputs(rows);
  expect(compacted).toMatch(/^Conversation compacted: \d+ → \d+ tokens\.$/);
  expect(context).toContain("Autokompakcja: okno 200000 tokenów (źródło env), próg 167000 tokenów.\nPoziom: ok.");
  const usage = (rows.find((row) => row["type"] === "control_response")!["response"] as Row)["response"] as Row;
  expect([usage["level"], usage["autocompactSource"], usage["autoCompactThreshold"]]).toEqual(["ok", "env", 167000]);
  expect(lastUserText(requestsOf(current, "summary").at(-1)!.body)).toContain("skup się na kodzie");

  const compactHooks = current.hookCalls.filter((call) => COMPACT_HOOKS.includes(call.target) && (call.target !== "SessionStart" || call.payload["source"] === "compact"));
  expect(compactHooks.map((call) => call.target)).toEqual([...COMPACT_HOOKS, ...COMPACT_HOOKS, ...COMPACT_HOOKS]);
  expect(hookPayloads(current, "PostCompact").map((payload) => String(payload["compact_summary"]).includes("test całościowy potoku"))).toEqual([true, true, true]);
  expect(journalOf(current, "context.compacted").map((payload) => payload["trigger"])).toEqual(["auto", "manual", "manual"]);
  expect(requestsOf(current, "summary")).toHaveLength(5);
  const settled = journalOf(current, "usage.settled").map((payload) => (payload["usage"] as Row)["input_tokens"]);
  expect(settled.filter((tokens) => tokens === SUMMARY_INPUT_TOKENS)).toHaveLength(3);
});

test("wyłączona kompakcja (odpowiednik DISABLE_COMPACT) kończy turę na poziomie blocked bez żądania, a /compact odmawia w terminalu i usłudze", async () => {
  const turns: StubReply[] = [replyWithUsage("pełny kontekst", 178000)];
  session = await startPipelineSession(() => turns.shift(), { env: { DANACO_CODE_CLI_ENGINE_MODEL: MODEL, DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED: "false" } });
  const current = session;
  const host = terminalHost(current.engine, current.cwd);
  await current.engine.send("pierwsza", {}, signal());
  const report = current.engine.context();
  expect([report.level.level, report.thresholds.enabled, report.indicator]).toEqual(["blocked", false, "Context low (1% remaining)"]);
  expect(await slashText(host, "/context")).toBe(["Kontekst: 178000 z 200000 tokenów (89%).", "Autokompakcja wyłączona.", "Poziom: blocked.", "Context low (1% remaining)"].join("\n"));
  const blocked = await current.engine.send("druga", {}, signal());
  expect([blocked.end, blocked.notice]).toEqual(["blocking_limit", "Prompt is too long"]);
  expect(current.gateway.requests).toHaveLength(1);
  expect(journalOf(current, "context.blocked")).toHaveLength(1);
  expect(await runSlash(host, "/compact")).toEqual({ kind: "compact", instructions: "" });
  await expect(current.engine.compact({}, {}, signal())).rejects.toThrow("Compaction is turned off: DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED is false.");
  const rows = await serviceRows(current.engine, current.cwd, [userRow("/compact")]);
  expect(localOutputs(rows)).toEqual(["Compaction is turned off: DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED is false."]);
  expect(rows.some((row) => row["subtype"] === "compact_boundary")).toBe(false);
  expect(current.gateway.requests).toHaveLength(1);
  expect(hookPayloads(current, "PreCompact")).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
