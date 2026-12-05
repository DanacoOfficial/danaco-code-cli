// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/output-style.test.ts
// Responsibility:   Test stylu odpowiedzi w sesji: wybór nazwy bez względu na wielkość liter, czytelne komunikaty przy starcie i przy zmianie, wykaz stylów, ostrzeżenia z plików stylów oraz egzekwowanie stylu wobec modelu: sekcja w konfiguracji systemowej, przypomnienie w każdej turze, odwołanie stylu poprzedniego po zmianie oraz przekazanie stylu narzędziom i agentom w tle.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import type { EngineHooks } from "@danaco-code-cli/engine/hooks/engine-hooks.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";
import { runnerEnvironment } from "@danaco-code-cli/engine/tools/agents/runner.ts";

type Row = Record<string, unknown>;

let dir = "";
let bodies: Row[] = [];
let server: ReturnType<typeof Bun.serve> | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-style-"));
  bodies = [];
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as Row;
      // Asystenci nadzorujący pytają ten sam serwer równolegle z agentem i nie należą do tur rozmowy.
      if (JSON.stringify(body["system"] ?? "").includes("# Asystent ")) return answer(0);
      bodies.push(body);
      return answer(bodies.length);
    },
  });
});

afterEach(() => {
  server?.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

/** Funkcja buduje odpowiedź tekstową modelu w postaci strumienia zdarzeń. */
function answer(request: number): Response {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const rows: Row[] = [
    { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "odpowiedź " + String(request) } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } },
    { type: "message_stop" },
  ];
  const text = rows.map((row) => "event: " + String(row["type"]) + "\ndata: " + JSON.stringify(row) + "\n\n").join("");
  return new Response(text, { headers: { "content-type": "text/event-stream", "request-id": "request-" + String(request) } });
}

function quietHooks(variables: Record<string, string> = {}): EngineHooks {
  const hooks = {
    async delivered() {
      return [];
    },
    registry: {},
    bind: () => {},
    run: async () => ({ notices: [], contexts: [], action: "allow" }),
    prompt: async (text: string) => ({ blocked: false, content: text }),
    wrapExecute: (execute: unknown) => execute,
    permissionRequest: async () => undefined,
    variables: () => variables,
    attachTranscript: () => {},
  };
  return hooks as unknown as EngineHooks;
}

function environment(extra: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: dir,
    DANACO_CODE_CLI_CODE_CONFIG_DIR: join(dir, ".danaco"),
    DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco",
    DANACO_CODE_CLI_ACCESS_KEY: "test-key",
    DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:" + String(server?.port ?? 1),
    DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: join(dir, "sessions"),
    DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED: "false",
    ...extra,
  };
}

async function open(extra: Record<string, string> = {}, views: ViewModel[] = []) {
  return createEngine({
    env: environment(extra),
    cwd: dir,
    permission: async () => ({ behavior: "allow" }),
    hooks: quietHooks(),
    emit: (view) => void views.push(view),
  });
}

/** Funkcja zwraca teksty widoków wyemitowanych przez sesję z podanym źródłem. */
function noticesFrom(views: ViewModel[], source: string): string[] {
  return views
    .filter((view) => view.meta?.source === source && view.root.kind === "markdown")
    .map((view) => (view.root.kind === "markdown" ? view.root.props.text : ""));
}

/** Funkcja zwraca treść ostatniej wiadomości użytkownika w żądaniu jako jeden tekst. */
function lastUserText(body: Row): string {
  const messages = body["messages"] as { role: string; content: string | Row[] }[];
  const last = [...messages].reverse().find((message) => message.role === "user");
  const content = last?.content ?? "";
  return typeof content === "string" ? content : content.map((block) => String(block["text"] ?? "")).join("\n");
}

/** Funkcja zwraca prompt systemowy żądania jako jeden tekst. */
function systemText(body: Row): string {
  return JSON.stringify(body["system"] ?? "");
}

async function send(engine: Awaited<ReturnType<typeof open>>, text: string): Promise<void> {
  const result = await engine.send(text, {}, new AbortController().signal);
  expect(result.end).toBe("completed");
}

test("an unknown style selected at start falls back to the default style with a readable notice", async () => {
  const views: ViewModel[] = [];
  const engine = await open({ DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED: "nonexistent" }, views);
  try {
    const notices = noticesFrom(views, "output-style");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("Nieznany styl odpowiedzi „nonexistent”");
    expect(notices[0]).toContain("Dostępne style:");
    expect(notices[0]).toContain("Concise");
    expect(notices[0]).toContain("Obowiązuje styl domyślny (default).");
    expect(engine.outputStyles().find((entry) => entry.active)?.name).toBe("default");
  } finally {
    await engine.close("test finished");
  }
});

test("a known style selected at start emits no notice and is marked active in the listing", async () => {
  const views: ViewModel[] = [];
  const engine = await open({ DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED: "concise" }, views);
  try {
    expect(noticesFrom(views, "output-style")).toEqual([]);
    expect(engine.outputStyles().find((entry) => entry.active)?.name).toBe("Concise");
  } finally {
    await engine.close("test finished");
  }
});

test("changing the style resolves names without regard to case and keeps the current style for an unknown name", async () => {
  const engine = await open();
  try {
    expect(engine.setOutputStyle("EXPLANATORY")).toBe("Ustawiono styl odpowiedzi: Explanatory. Obowiązuje od następnej wiadomości w tej sesji.");
    const unknown = engine.setOutputStyle("Concize");
    expect(unknown).toContain("Nieznany styl odpowiedzi „Concize”.");
    expect(unknown).toContain("Czy chodziło o: Concise?");
    expect(unknown).toEndWith("Styl odpowiedzi pozostaje bez zmian: Explanatory.");
    expect(engine.outputStyles().find((entry) => entry.active)?.name).toBe("Explanatory");
    expect(engine.setOutputStyle("explanatory")).toBe("Styl odpowiedzi „Explanatory” już obowiązuje.");
    expect(engine.setOutputStyle("default")).toBe("Ustawiono styl odpowiedzi: default. Obowiązuje od następnej wiadomości w tej sesji.");
  } finally {
    await engine.close("test finished");
  }
});

test("the listing contains the built-in styles and the styles of the account and project layers with their sources", async () => {
  mkdirSync(join(dir, ".danaco", "output-styles"), { recursive: true });
  mkdirSync(join(dir, "output-styles"), { recursive: true });
  writeFileSync(join(dir, ".danaco", "output-styles", "Mine.md"), ["---", "description: Styl konta", "---", "Odpowiadaj rymami."].join("\n"));
  writeFileSync(join(dir, "output-styles", "Team.md"), ["---", "description: Styl projektu", "---", "Odpowiadaj punktami."].join("\n"));
  const engine = await open();
  try {
    const entries = engine.outputStyles();
    expect(entries.map((entry) => entry.name)).toEqual(["default", "Proactive", "Concise", "Formal", "Explanatory", "Learning", "Mine", "Team"]);
    expect(entries.find((entry) => entry.name === "Mine")).toMatchObject({ source: "user", description: "Styl konta" });
    expect(entries.find((entry) => entry.name === "Team")).toMatchObject({ source: "project", description: "Styl projektu" });
  } finally {
    await engine.close("test finished");
  }
});

test("style files that cannot be registered are reported once at start", async () => {
  mkdirSync(join(dir, "output-styles"), { recursive: true });
  writeFileSync(join(dir, "output-styles", "empty.md"), ["---", "description: pusty", "---"].join("\n"));
  writeFileSync(join(dir, "output-styles", "big.md"), "x".repeat(400));
  const views: ViewModel[] = [];
  const engine = await open({ DANACO_CODE_CLI_OUTPUT_STYLE_MAX_FILE_BYTES: "200" }, views);
  try {
    const notices = noticesFrom(views, "output-style");
    expect(notices).toHaveLength(2);
    expect(notices.join("\n")).toContain("big.md");
    expect(notices.join("\n")).toContain("empty.md");
    expect(engine.outputStyles().map((entry) => entry.name)).not.toContain("empty");
  } finally {
    await engine.close("test finished");
  }
});

test("the selected style enters the system prompt and a reminder opens every turn", async () => {
  const engine = await open({ DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED: "Concise" });
  try {
    await send(engine, "pierwsze pytanie");
    await send(engine, "drugie pytanie");
    const turns = bodies.filter((body) => lastUserText(body).includes("pytanie"));
    expect(turns).toHaveLength(2);
    for (const body of turns) {
      expect(systemText(body)).toContain("# Styl odpowiedzi: Concise");
      expect(systemText(body)).toContain("pierwszeństwo ma styl");
      expect(lastUserText(body)).toContain("<system-reminder>\nObowiązuje styl odpowiedzi „Concise”.");
    }
    expect(lastUserText(turns[1] ?? {})).not.toContain("Zmieniono styl");
  } finally {
    await engine.close("test finished");
  }
});

test("the default style sends neither a style section nor a reminder", async () => {
  const engine = await open();
  try {
    await send(engine, "zwykłe pytanie");
    const body = bodies.find((entry) => lastUserText(entry).includes("zwykłe pytanie")) ?? {};
    expect(systemText(body)).not.toContain("# Styl odpowiedzi");
    expect(lastUserText(body)).not.toContain("system-reminder");
  } finally {
    await engine.close("test finished");
  }
});

test("a style changed during the session applies from the next message and revokes the previous guidance", async () => {
  const engine = await open({ DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED: "Concise" });
  try {
    await send(engine, "pytanie pierwsze");
    engine.setOutputStyle("formal");
    await send(engine, "pytanie drugie");
    engine.setOutputStyle("default");
    await send(engine, "pytanie trzecie");
    const [first, second, third] = ["pierwsze", "drugie", "trzecie"].map((word) => bodies.find((body) => lastUserText(body).includes("pytanie " + word)) ?? {});
    expect(systemText(first ?? {})).toContain("# Styl odpowiedzi: Concise");
    expect(systemText(second ?? {})).toContain("# Styl odpowiedzi: Formal");
    expect(systemText(second ?? {})).not.toContain("# Styl odpowiedzi: Concise");
    expect(lastUserText(second ?? {})).toContain("Zmieniono styl odpowiedzi z „Concise” na „Formal”");
    expect(lastUserText(second ?? {})).toContain("wcześniejsze wytyczne stylu „Concise” przestają obowiązywać");
    expect(systemText(third ?? {})).not.toContain("# Styl odpowiedzi");
    expect(lastUserText(third ?? {})).toContain("Styl odpowiedzi „Formal” został wyłączony");
  } finally {
    await engine.close("test finished");
  }
});

test("a custom style from a file is enforced like a built-in one and replaces the coding instructions by default", async () => {
  mkdirSync(join(dir, "output-styles"), { recursive: true });
  writeFileSync(join(dir, "output-styles", "Rymy.md"), ["---", "description: Rymowanki", "---", "Odpowiadaj wyłącznie rymami."].join("\n"));
  const engine = await open({ DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED: "rymy" });
  try {
    await send(engine, "pytanie o rymy");
    const body = bodies.find((entry) => lastUserText(entry).includes("pytanie o rymy")) ?? {};
    expect(systemText(body)).toContain("# Styl odpowiedzi: Rymy");
    expect(systemText(body)).toContain("Odpowiadaj wyłącznie rymami.");
    expect(lastUserText(body)).toContain("Obowiązuje styl odpowiedzi „Rymy”. Stosuj wytyczne tego stylu");
  } finally {
    await engine.close("test finished");
  }
});

test("the reminder can be switched off while the style section stays in the system prompt", async () => {
  const engine = await open({ DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED: "Formal", DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER: "false" });
  try {
    await send(engine, "pytanie bez przypomnienia");
    const body = bodies.find((entry) => lastUserText(entry).includes("pytanie bez przypomnienia")) ?? {};
    expect(systemText(body)).toContain("# Styl odpowiedzi: Formal");
    expect(lastUserText(body)).not.toContain("system-reminder");
  } finally {
    await engine.close("test finished");
  }
});

test("the environment of background agents carries the style variables and still drops unrelated ones", () => {
  const env = runnerEnvironment({
    SECRET: "x",
    DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED: "Concise",
    DANACO_CODE_CLI_OUTPUT_STYLE_DIRECTORY: "styles",
    DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER: "false",
  });
  expect(env["DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED"]).toBe("Concise");
  expect(env["DANACO_CODE_CLI_OUTPUT_STYLE_DIRECTORY"]).toBe("styles");
  expect(env["DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER"]).toBe("false");
  expect(env["SECRET"]).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
