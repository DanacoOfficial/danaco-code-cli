// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/memory/pipeline/compact-core.test.ts
// Responsibility:   Test potoku kompakcji (kryteria odbioru oznaczone w nazwach testów): sesja Code CLI na zaślepce bramy z `usage` i błędami, próg z okna modelu, wyłączniki, streszczenie ze wspólnym prefiksem, zachowanie rund, pliki, częściowa kompakcja, `prompt is too long`, streszczenie w tle, hooki i granica kompakcji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lastUserText, messagesOf, promptTooLong, replyWithUsage, startPipelineSession, systemText, textOf } from "./gateway-stub.ts";
import type { HookScript, PipelineOptions, PipelineSession, RecordedRequest, Script, StreamReply, StubReply } from "./gateway-stub.ts";
import type { CompactionOutcome } from "@danaco-code-cli/engine/engine/compactor.ts";
import type { LoopEvents } from "@danaco-code-cli/engine/engine/loop.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";

type Row = Record<string, unknown>;

let session: PipelineSession | undefined;
let proxy: HoldingProxy | undefined;

afterEach(async () => {
  proxy?.release();
  await session?.close();
  proxy?.stop();
  session = undefined;
  proxy = undefined;
});

const WINDOW_FROM_ENV = { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "200k" };
const SUMMARY = "<analysis>przegląd rozmowy</analysis>\n<summary>1. Primary Request and Intent: test kompakcji</summary>";
const REPO = join(import.meta.dir, "..", "..", "..");

function isSummary(request: RecordedRequest): boolean {
  return lastUserText(request.body).includes("CRITICAL: Respond with TEXT ONLY");
}

function summaries(current: PipelineSession): RecordedRequest[] {
  return current.gateway.requests.filter(isSummary);
}

function summaryReply(text = SUMMARY): StreamReply {
  return { kind: "stream", blocks: [{ type: "text", text }] };
}

/** Funkcja dotyczy: odpowiedź z wywołaniem narzędzia o zajętości kontekstu `tokens`. */
function toolUse(id: string, tokens: number, name = "Probe", input: Row = {}): StreamReply {
  return { kind: "stream", blocks: [{ type: "tool_use", id, name, input }], stop: "tool_use", startUsage: { input_tokens: tokens - 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
}

/** Kolejne odpowiedzi tury i streszczeń z dwóch kolejek; pusta kolejka daje odpowiedź domyślną. */
function scripted(turns: (StubReply | undefined)[], summaryReplies: StubReply[] = []): Script {
  return (request) => (isSummary(request) ? (summaryReplies.shift() ?? summaryReply()) : turns.shift());
}

function collecting(sink: CompactionOutcome[]): LoopEvents {
  return { compacted: (outcome) => void sink.push(outcome) };
}

function send(current: PipelineSession, text: string, sink: CompactionOutcome[] = []) {
  return current.engine.send(text, collecting(sink), new AbortController().signal);
}

function journalOf(current: PipelineSession, type: string): Row[] {
  return current.journal().filter((event) => event["type"] === type).map((event) => event["payload"] as Row);
}

function start(script: Script, options: PipelineOptions = {}): Promise<PipelineSession> {
  return startPipelineSession(script, options).then((started) => (session = started));
}

interface HoldingProxy {
  url: string;
  target: string;
  held(): number;
  release(): void;
  stop(): void;
}

/** Proxy przed zaślepką bramy: wstrzymuje żądania spełniające warunek do wywołania `release`. */
function holdingProxy(hold: (body: Row) => boolean): HoldingProxy {
  const waiting: (() => void)[] = [];
  const state = { target: "" };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.text();
      if (hold(JSON.parse(body) as Row)) await new Promise<void>((resolve) => waiting.push(resolve));
      const url = new URL(request.url);
      return fetch(state.target + url.pathname + url.search, { method: request.method, headers: request.headers, body });
    },
  });
  return {
    url: "http://127.0.0.1:" + String(server.port),
    get target() {
      return state.target;
    },
    set target(value: string) {
      state.target = value;
    },
    held: () => waiting.length,
    release: () => waiting.splice(0).forEach((resolve) => resolve()),
    stop: () => server.stop(true),
  };
}

/** Wiadomości bez znaczników `cache_control`, które plan cache rozmieszcza osobno dla każdego żądania. */
function withoutMarkers(messages: Row[]): unknown {
  return JSON.parse(JSON.stringify(messages, (key, value: unknown) => (key === "cache_control" ? undefined : value)));
}

async function settle(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !condition(); attempt++) await Bun.sleep(10);
}

test("C1 próg kompakcji to okno efektywne minus 13000, a DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_PCT go obniża", async () => {
  const base = { ...WINDOW_FROM_ENV, DANACO_CODE_CLI_CONTEXT_PRECOMPUTE_BUFFER_FRACTION: "0" };
  const cases = [
    { env: base, threshold: 167000 },
    { env: { ...base, DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_PCT: "50" }, threshold: 90000 },
  ];
  for (const { env, threshold } of cases) {
    const current = await start(scripted([replyWithUsage("r1", threshold - 2), replyWithUsage("r2", threshold - 1)]), { env });
    await send(current, "pierwsza");
    await send(current, "abcd");
    expect(summaries(current)).toHaveLength(0);
    const compacted: CompactionOutcome[] = [];
    await send(current, "abcd", compacted);
    expect(summaries(current)).toHaveLength(1);
    expect(compacted.map((outcome) => outcome.preTokens)).toEqual([threshold]);
    expect(current.gateway.requests.map(isSummary)).toEqual([false, false, true, false]);
    await current.close();
    session = undefined;
  }
  for (const file of ["src/engine/loop.ts", "src/engine/keys.ts"]) expect(readFileSync(join(REPO, file), "utf8")).not.toContain("AUTO_COMPACT_TOKENS");
});

test("C1 okno kompakcji poniżej minimum jest podnoszone do 100k z komunikatem pierwowzoru", async () => {
  const current = await start(scripted([replyWithUsage("r1", 87001)]), { env: { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "50k", DANACO_CODE_CLI_CONTEXT_PRECOMPUTE_BUFFER_FRACTION: "0" } });
  await send(current, "pierwsza");
  await send(current, "dalej");
  expect(journalOf(current, "context.window_notice")).toEqual([
    { notice: 'DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW="50k" reads as 50,000 tokens, so Danaco Code treats it as the 100k minimum. Set it to a size from 100k to 1M, such as 200k or 200000, or unset it.' },
  ]);
  expect(summaries(current)).toHaveLength(1);
});

test("C2 zajętość po odpowiedzi z tool_use ponad progiem daje streszczenie przed żądaniem z wynikiem narzędzia", async () => {
  const current = await start(scripted([toolUse("call-1", 170000), replyWithUsage("koniec", 10)]), { env: WINDOW_FROM_ENV });
  const result = await send(current, "uruchom narzędzie");
  expect(result.end).toBe("completed");
  expect(current.gateway.requests.map(isSummary)).toEqual([false, true, false]);
  const after = messagesOf(current.gateway.requests[2]!.body);
  expect(textOf(after[0]!["content"])).toContain("Summary:\n1. Primary Request and Intent: test kompakcji");
  expect(JSON.stringify(after[1])).toContain("call-1");
  expect(JSON.stringify(after[2])).toContain("tool_result");
});

test("C3 wyłączenia: AUTO_COMPACT_ENABLED=false bez streszczenia, poziom blokady kończy turę, COMPACT_ENABLED=false wyłącza engine.compact", async () => {
  const env = { ...WINDOW_FROM_ENV, DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_ENABLED: "false", DANACO_CODE_CLI_CONTEXT_BLOCKING_LIMIT_OVERRIDE: "175000" };
  const current = await start(scripted([replyWithUsage("r1", 170000), replyWithUsage("r2", 180000)]), { env });
  await send(current, "pierwsza");
  await send(current, "druga");
  expect(summaries(current)).toHaveLength(0);
  const blocked = await send(current, "trzecia");
  expect(blocked.end).toBe("blocking_limit");
  expect(blocked.notice).toBe("Prompt is too long");
  expect(current.gateway.requests).toHaveLength(2);
  expect(journalOf(current, "context.blocked")).toHaveLength(1);
  await current.close();
  const off = await start(scripted([]), { env: { DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED: "false" } });
  await send(off, "pierwsza");
  await expect(off.engine.compact({}, {}, new AbortController().signal)).rejects.toThrow("Compaction is turned off");
  expect(summaries(off)).toHaveLength(0);
});

test("C1 przy źródle okna auto nie ma kompakcji przed żądaniem; kompakcję uruchamia prompt is too long i zużywa streszczenie wstępne", async () => {
  const above = await start(scripted([replyWithUsage("r1", 170000)]));
  await send(above, "pierwsza");
  await send(above, "druga");
  expect(above.engine.context().source).toBe("auto");
  expect(above.engine.context().thresholds.compactAt).toBe(167000);
  expect(above.gateway.requests.map(isSummary)).toEqual([false, false]);
  await above.close();
  const current = await start(scripted([replyWithUsage("r1", 150000), promptTooLong(210000, 200000)]));
  await send(current, "pierwsza");
  await settle(() => summaries(current).length === 1);
  const result = await send(current, "druga");
  expect(result.end).toBe("completed");
  expect(current.gateway.requests.map(isSummary)).toEqual([false, true, false, false]);
  expect(journalOf(current, "context.compact.precomputed").map((payload) => payload["kind"])).toEqual(["started", "applied"]);
  const texts = messagesOf(current.gateway.requests.at(-1)!.body).map((message) => textOf(message["content"]));
  expect(texts.slice(1)).toEqual(["r1", "druga"]);
  expect(texts[0]).toContain("kept verbatim");
});

test("C4 żądanie streszczenia ma model, system i narzędzia tury oraz prompt pierwowzoru; odpowiedź bez <summary> nie zmienia historii", async () => {
  const current = await start(scripted([replyWithUsage("r1", 170000)], [summaryReply("Brak bloku streszczenia.")]), { env: WINDOW_FROM_ENV });
  await send(current, "pierwsza");
  await send(current, "druga");
  const [turn, summary, after] = current.gateway.requests;
  expect(isSummary(summary!)).toBe(true);
  for (const field of ["model", "system", "tools"]) expect(summary!.body[field]).toEqual(turn!.body[field]);
  expect(summary!.body["max_tokens"]).toBe(16000);
  const prompt = lastUserText(summary!.body);
  for (const part of ["1. Primary Request and Intent", "9. Optional Next Step", "<summary>", "Do NOT call any tools"]) expect(prompt).toContain(part);
  expect(withoutMarkers(messagesOf(summary!.body).slice(0, -1))).toEqual(withoutMarkers(messagesOf(after!.body).slice(0, 1)));
  expect(messagesOf(after!.body).map((message) => textOf(message["content"]))).toEqual(["pierwsza", "r1", "druga"]);
  expect(journalOf(current, "context.compact.failed")).toEqual([{ trigger: "auto", reason: "no_summary_block", message: "Failed to generate conversation summary - the model's reply has no <summary> block" }]);
  expect(journalOf(current, "cache.compact")).toEqual([]);
});

test("C4 błąd 500 albo odpowiedź bez tekstu w żądaniu wspólnym daje drugie żądanie samodzielne bez narzędzi", async () => {
  const failures: StubReply[] = [
    { kind: "error", status: 500, errorType: "api_error", message: "Internal server error" },
    { kind: "stream", blocks: [{ type: "tool_use", id: "x", name: "Probe", input: {} }], stop: "tool_use" },
  ];
  for (const failure of failures) {
    const current = await start(scripted([replyWithUsage("r1", 170000)], [failure, summaryReply()]), { env: WINDOW_FROM_ENV });
    await send(current, "pierwsza");
    await send(current, "druga");
    const [shared, standalone] = summaries(current);
    expect(shared!.body["tools"]).toBeDefined();
    expect(standalone!.body["tools"]).toBeUndefined();
    expect(withoutMarkers(messagesOf(standalone!.body))).toEqual(withoutMarkers(messagesOf(shared!.body)));
    const reason = failure.kind === "error" ? "error" : "no_text_response";
    expect(journalOf(current, "cache.compact")).toEqual([{ mode: "fallback", reason }]);
    expect(journalOf(current, "context.compacted")).toHaveLength(1);
    await current.close();
    session = undefined;
  }
});

test("C5 przy oknie ze zmiennej zostaje ostatnia grupa rund z notą, a wraca 5 ostatnio czytanych plików z bieżącą treścią", async () => {
  const files: Record<string, string> = {};
  for (let index = 1; index <= 7; index++) files[`src/f${index}.ts`] = `export const value${index} = ${index};\n`;
  files["src/f7.ts"] = "x".repeat(30000);
  const reads = Object.keys(files).map((path, index) => ({ type: "tool_use" as const, id: `read-${index + 1}`, name: "Read", input: { file_path: path } }));
  const script = scripted([{ kind: "stream", blocks: reads, stop: "tool_use" }, replyWithUsage("przeczytane", 20)]);
  const current = await start((request) => (lastUserText(request.body) === "zmień" ? replyWithUsage("zmienione", 170000) : script(request)), { env: WINDOW_FROM_ENV, project: files });
  await send(current, "czytaj");
  writeFileSync(join(current.cwd, "src/f6.ts"), "export const value6 = 'nowa treść';\n");
  await send(current, "zmień");
  await send(current, "dalej");
  const after = current.gateway.requests.at(-1)!;
  const messages = messagesOf(after.body);
  expect(messages).toHaveLength(3);
  expect(textOf(messages[0]!["content"])).toContain("The messages after this summary are the most recent messages from before compaction, kept verbatim.");
  expect(textOf(messages[0]!["content"])).toContain("\n\n<system-reminder>\n<tools-used-before-summary>Read</tools-used-before-summary>\n</system-reminder>\nSummary:\n");
  expect(textOf(messages[1]!["content"])).toBe("zmienione");
  const restored = textOf(messages[2]!["content"]);
  expect(restored.startsWith("dalej")).toBe(true);
  for (const index of [7, 6, 5, 4, 3]) expect(restored).toContain(join(current.cwd, `src/f${index}.ts`));
  for (const index of [1, 2]) expect(restored).not.toContain(join(current.cwd, `src/f${index}.ts`));
  expect(restored).toContain("export const value6 = 'nowa treść';");
  expect(restored).toContain(`Note: ${join(current.cwd, "src/f7.ts")} was read before the last conversation was summarized, but the contents are too large to include. Use Read tool if you need to access it.`);
  expect(restored).not.toContain("x".repeat(100));
});

test("C6 częściowa kompakcja from i up_to zachowuje właściwą część z preservedSegment, a błąd daje partial_failed", async () => {
  const layouts = [
    { direction: "from" as const, segment: { anchorIndex: 2, headIndex: 0, tailIndex: 1 }, request: ["pierwsza", "done 1", "SUMMARY", "czwarta"], indexes: [0, null, null, 3], prompt: "RECENT portion" },
    { direction: "up_to" as const, segment: { anchorIndex: 0, headIndex: 1, tailIndex: 4 }, request: ["SUMMARY", "druga", "done 2", "trzecia", "done 3", "czwarta"], indexes: [null, 1, 3, 5], prompt: "newer messages that build on this context will follow" },
  ];
  for (const layout of layouts) {
    const current = await start(scripted([]));
    for (const text of ["pierwsza", "druga", "trzecia"]) await send(current, text);
    const outcome = await current.engine.compact({ turn: 2, direction: layout.direction }, {}, new AbortController().signal);
    expect(outcome.boundary.compactMetadata.preservedSegment).toEqual(layout.segment);
    expect(outcome.trigger).toBe("manual");
    expect(lastUserText(summaries(current)[0]!.body)).toContain(layout.prompt);
    await send(current, "czwarta");
    const texts = messagesOf(current.gateway.requests.at(-1)!.body).map((message) => textOf(message["content"]));
    expect(texts.map((value) => (value.startsWith("This session is being continued") ? "SUMMARY" : value))).toEqual(layout.request);
    expect(current.engine.turns().map((record) => record.index)).toEqual(layout.indexes);
    await current.close();
    session = undefined;
  }
  const failing = await start(scripted([], [summaryReply("bez bloku")]));
  for (const text of ["pierwsza", "druga"]) await send(failing, text);
  await expect(failing.engine.compact({ turn: 2, direction: "from" }, {}, new AbortController().signal)).rejects.toThrow("no <summary> block");
  expect(journalOf(failing, "context.compact.partial_failed")).toEqual([{ reason: "no_summary_block", direction: "from", message: "Failed to generate conversation summary - the model's reply has no <summary> block" }]);
});

test("C7 prompt is too long w streszczeniu odcina najstarsze rundy i ponawia do 3 razy, potem Conversation too long", async () => {
  const current = await start((request) => (isSummary(request) ? promptTooLong(200010, 200000) : undefined));
  for (let turn = 1; turn <= 6; turn++) await send(current, `wiadomość numer ${turn} `.repeat(6));
  await expect(current.engine.compact({}, {}, new AbortController().signal)).rejects.toThrow("Conversation too long. Press esc twice to go up a few messages and try again.");
  const shared = summaries(current).filter((request) => request.body["tools"] !== undefined);
  expect(shared).toHaveLength(4);
  shared.forEach((request, attempt) => {
    const sent = JSON.stringify(messagesOf(request.body));
    for (let turn = 1; turn <= 3; turn++) expect(sent.includes(`wiadomość numer ${turn} `)).toBe(turn > attempt);
  });
  expect(textOf(messagesOf(shared[1]!.body)[0]!["content"])).toBe("[earlier conversation truncated for compaction retry]");
  expect(journalOf(current, "context.compact.ptl_retry").map((payload) => payload["attempt"])).toEqual([1, 2, 3]);
  expect(journalOf(current, "context.compact.failed").map((payload) => payload["reason"])).toEqual(["prompt_too_long"]);
});

test("C8 prompt is too long w żądaniu tury daje jedną kompakcję i ponowienie, drugi kończy turę z powodem prompt_too_long", async () => {
  const recovering = await start(scripted([undefined, promptTooLong(210000, 200000)]));
  await send(recovering, "pierwsza");
  const result = await send(recovering, "druga");
  expect(result.end).toBe("completed");
  expect(recovering.gateway.requests.map(isSummary)).toEqual([false, false, true, false]);
  expect(textOf(messagesOf(recovering.gateway.requests[3]!.body)[0]!["content"])).toContain("Summary:");
  await recovering.close();
  const failing = await start(scripted([undefined, promptTooLong(210000, 200000), promptTooLong(205000, 200000)]));
  await send(failing, "pierwsza");
  const ended = await send(failing, "druga");
  expect(ended.end).toBe("prompt_too_long");
  expect(failing.gateway.requests.map(isSummary)).toEqual([false, false, true, false]);
});

test("C9 streszczenie wstępne biegnie w tle bez wstrzymania send i zastępuje żądanie streszczenia po przekroczeniu progu", async () => {
  proxy = holdingProxy((body) => JSON.stringify(body["messages"] ?? "").includes("CRITICAL: Respond with TEXT ONLY"));
  const current = await start(scripted([replyWithUsage("r1", 150000), replyWithUsage("r2", 170000)]), { env: { ...WINDOW_FROM_ENV, DANACO_CODE_CLI_CODE_API_URL: proxy.url } });
  proxy.target = current.gateway.url;
  await send(current, "pierwsza");
  expect(proxy.held()).toBe(1);
  expect(journalOf(current, "context.compact.precomputed")).toEqual([{ kind: "started", tokens: 150000, messages: 1 }]);
  proxy.release();
  await settle(() => summaries(current).length === 1);
  await send(current, "druga");
  await send(current, "trzecia");
  expect(summaries(current)).toHaveLength(1);
  const texts = messagesOf(current.gateway.requests.at(-1)!.body).map((message) => textOf(message["content"]));
  expect(texts.slice(1)).toEqual(["r1", "druga", "r2", "trzecia"]);
  expect(texts[0]).toContain("kept verbatim");
  expect(journalOf(current, "context.compact.precomputed").map((payload) => payload["kind"])).toEqual(["started", "applied"]);
});

test("C9 zmiana modelu odrzuca streszczenie wstępne i daje zwykłe żądanie streszczenia", async () => {
  const current = await start(scripted([replyWithUsage("r1", 150000), replyWithUsage("r2", 170000)]), { env: WINDOW_FROM_ENV });
  await send(current, "pierwsza");
  await settle(() => summaries(current).length === 1);
  current.engine.setModel("danaco-haiku-4-5-next");
  await send(current, "druga");
  await send(current, "trzecia");
  expect(summaries(current)).toHaveLength(2);
  expect(journalOf(current, "context.compact.precomputed")).toEqual([
    { kind: "started", tokens: 150000, messages: 1 },
    { kind: "discarded", reason: "model_switch" },
  ]);
});

test("C10 trzy szybkie ponowne zapełnienia kończą turę wyłącznikiem rapid_refill_breaker bez czwartego streszczenia", async () => {
  const replies = [1, 2, 3, 4, 5].map((index) => toolUse(`call-${index}`, 170000));
  const current = await start(scripted(replies), { env: WINDOW_FROM_ENV });
  const result = await send(current, "pętla narzędzi");
  expect(result.end).toBe("rapid_refill_breaker");
  expect(result.notice).toContain("Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row.");
  expect(summaries(current)).toHaveLength(3);
  expect(journalOf(current, "context.compact.breaker")).toEqual([{ kind: "rapid_refill", consecutiveRapidRefills: 3 }]);
});

test("C10 trzy kolejne nieudane streszczenia wyłączają kompakcję automatyczną do końca pętli zapytania z komunikatem pierwowzoru, a następna wiadomość próbuje ponownie", async () => {
  const replies = [1, 2, 3, 4].map((index) => toolUse(`call-${index}`, 170000));
  const broken = [1, 2, 3, 4].map(() => summaryReply("bez bloku"));
  const views: ViewModel[] = [];
  const current = await start(scripted([...replies, replyWithUsage("koniec", 170000)], broken), { env: WINDOW_FROM_ENV, emit: (view) => views.push(view) });
  await send(current, "pętla narzędzi");
  expect(summaries(current)).toHaveLength(3);
  expect(journalOf(current, "context.compact.breaker")).toEqual([{ kind: "failures", consecutiveFailures: 3 }]);
  const notices = JSON.stringify(views);
  expect(notices).toContain("Could not compact · Failed to generate conversation summary - the model's reply has no <summary> block");
  expect(notices.split("Could not compact")).toHaveLength(2);
  await send(current, "następna");
  expect(summaries(current)).toHaveLength(4);
});

test("C11 hooki PreCompact, SessionStart i PostCompact w kolejności pierwowzoru z instrukcjami i odmową", async () => {
  const timeline: string[] = [];
  const hooks: HookScript = (target) => {
    if (target !== "Stop") timeline.push(target);
    if (target === "PreCompact") return { contexts: ["Zachowaj listę plików"], notices: ["PreCompact [lista] completed successfully"] };
    if (target === "SessionStart") return { contexts: ["Kontekst po kompakcji"] };
    return undefined;
  };
  const script = scripted([replyWithUsage("r1", 170000)]);
  const current = await start((request) => {
    if (isSummary(request)) timeline.push("summary-request");
    return script(request);
  }, { env: WINDOW_FROM_ENV, hooks });
  await send(current, "pierwsza");
  await send(current, "druga");
  expect(timeline).toEqual(["session.compact", "PreCompact", "summary-request", "SessionStart", "PostCompact"]);
  expect(lastUserText(summaries(current)[0]!.body)).toContain("Additional Instructions:\nZachowaj listę plików");
  const calls = current.hookCalls.filter((call) => ["PreCompact", "PostCompact", "SessionStart"].includes(call.target));
  expect(calls.map((call) => call.payload)).toEqual([
    { trigger: "auto", custom_instructions: null },
    { source: "compact" },
    { trigger: "auto", compact_summary: SUMMARY },
  ]);
  expect(JSON.stringify(messagesOf(current.gateway.requests.at(-1)!.body))).toContain("<system-reminder>\\nKontekst po kompakcji\\n</system-reminder>");
});

test("C11 odmowa PreCompact blokuje streszczenie, a session.compact z wiadomościami zastępuje kompakcję", async () => {
  const denying = await start(scripted([]), { hooks: (target) => (target === "PreCompact" ? { action: "deny", reason: "polityka projektu" } : undefined) });
  await send(denying, "pierwsza");
  await expect(denying.engine.compact({}, {}, new AbortController().signal)).rejects.toThrow("Compaction blocked by PreCompact hook: polityka projektu");
  expect(summaries(denying)).toHaveLength(0);
  await denying.close();
  const replacement = [{ role: "user", content: "zastąpiona historia" }];
  const order: string[] = [];
  const replacing = await start(scripted([replyWithUsage("r1", 170000)]), {
    env: WINDOW_FROM_ENV,
    hooks: (target) => {
      if (target !== "Stop") order.push(target);
      return target === "session.compact" ? { input: { messages: replacement } } : undefined;
    },
  });
  await send(replacing, "pierwsza");
  await send(replacing, "druga");
  expect(summaries(replacing)).toHaveLength(0);
  expect(order).toEqual(["session.compact", "PostCompact", "SessionStart"]);
  expect(replacing.hookCalls.find((call) => call.target === "PostCompact")?.payload).toEqual({ trigger: "auto", compact_summary: "" });
  expect(messagesOf(replacing.gateway.requests.at(-1)!.body).map((message) => textOf(message["content"]))).toEqual(["zastąpiona historia"]);
  expect(journalOf(replacing, "context.compact.replaced_by_hook")).toHaveLength(1);
});

test("C12 wynik kompakcji niesie compact_boundary z metadanymi, a dziennik zdarzenie context.compacted", async () => {
  const current = await start(scripted([replyWithUsage("r1", 170000)]), { env: WINDOW_FROM_ENV });
  await send(current, "pierwsza");
  const compacted: CompactionOutcome[] = [];
  await send(current, "druga", compacted);
  const [outcome] = compacted;
  const metadata = outcome!.boundary.compactMetadata;
  expect(outcome!.boundary.subtype).toBe("compact_boundary");
  expect(metadata.trigger).toBe("auto");
  expect(metadata.preTokens).toBe(170002);
  expect(metadata.messagesSummarized).toBe(1);
  expect(metadata.postTokens).toBe(outcome!.postTokens);
  expect(metadata.durationMs).toBeGreaterThanOrEqual(0);
  expect(outcome!.kept.map((message) => textOf(message.content))).toEqual(["r1", "druga"]);
  expect(journalOf(current, "context.compacted")).toEqual([
    { trigger: "auto", preTokens: 170002, postTokens: outcome!.postTokens, messagesSummarized: 1, summaryId: outcome!.boundary.uuid },
  ]);
  expect(systemText(summaries(current)[0]!.body)).toBe(systemText(current.gateway.requests[0]!.body));
});

test("C13 engine.compact z instrukcjami wykonuje kompakcję ręczną po turze w toku i zachowuje ostatnią grupę rund", async () => {
  const current = await start(scripted([]));
  await expect(current.engine.compact({}, {}, new AbortController().signal)).rejects.toThrow("Not enough messages to compact.");
  await send(current, "pierwsza");
  const sending = send(current, "druga");
  const compacting = current.engine.compact({ instructions: "skup się na testach" }, {}, new AbortController().signal);
  const [, outcome] = await Promise.all([sending, compacting]);
  expect(current.gateway.requests.map(isSummary)).toEqual([false, false, true]);
  expect(outcome.trigger).toBe("manual");
  expect(outcome.boundary.compactMetadata.trigger).toBe("manual");
  expect(lastUserText(summaries(current)[0]!.body)).toContain("Additional Instructions:\nskup się na testach");
  expect(current.hookCalls.find((call) => call.target === "PreCompact")?.payload).toEqual({ trigger: "manual", custom_instructions: "skup się na testach" });
  expect(outcome.kept.map((message) => textOf(message.content))).toEqual(["done 2"]);
  await send(current, "trzecia");
  const texts = messagesOf(current.gateway.requests.at(-1)!.body).map((message) => textOf(message["content"]));
  expect(texts.slice(1)).toEqual(["done 2", "trzecia"]);
  expect(texts[0]).toContain("kept verbatim");
  expect(texts[0]).not.toContain("Continue the conversation from where it left off");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
