// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/memory/pipeline/memory-load.test.ts
// Responsibility:   Test potoku wczytania pamięci (kryteria odbioru oznaczone w nazwach testów): sesja Code CLI wysyła żądania do zaślepki bramy, a test sprawdza instrukcje w prompcie systemowym, przeładowanie po zmianie pliku i katalogu, pliki zagnieżdżone w wynikach narzędzi, limity treści, segmenty, indeks pamięci automatycznej, zdarzenia dziennika, hooki oraz polecenie /memory w terminalu i w usłudze.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import { runSlash } from "../../../src/terminal/slash.ts";
import type { SlashHost } from "../../../src/terminal/slash.ts";
import { readServiceConfig } from "@danaco-code-cli/engine/service/keys.ts";
import { runService } from "@danaco-code-cli/engine/service/runner.ts";
import type { ServiceEngine } from "@danaco-code-cli/engine/service/runner.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";
import { messagesOf, startPipelineSession, systemText, textOf, writeFiles } from "../../../../../packages/engine/tests/memory/pipeline/gateway-stub.ts";
import type { PipelineOptions, PipelineSession, Script } from "../../../../../packages/engine/tests/memory/pipeline/gateway-stub.ts";

type Row = Record<string, unknown>;

let session: PipelineSession | undefined;
const temporary: string[] = [];

afterEach(async () => {
  await session?.close();
  session = undefined;
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function open(options: PipelineOptions, script: Script = () => undefined): Promise<PipelineSession> {
  session = await startPipelineSession(script, options);
  return session;
}

async function send(current: PipelineSession, text: string): Promise<void> {
  await current.engine.send(text, {}, new AbortController().signal);
}

function system(current: PipelineSession, index: number): string {
  const request = current.gateway.requests[index];
  if (request === undefined) throw new Error(`no request ${index}`);
  return systemText(request.body);
}

function hooksOf(current: PipelineSession, target: string): Row[] {
  return current.hookCalls.filter((call) => call.target === target).map((call) => call.payload);
}

function journalOf(current: PipelineSession, type: string): Row[] {
  return current.journal().filter((event) => event["type"] === type).map((event) => event["payload"] as Row);
}

/** Każdy fragment występuje w tekście, a kolejne stoją dalej niż poprzednie. */
function inOrder(text: string, parts: readonly string[]): boolean {
  const positions = parts.map((part) => text.indexOf(part));
  return positions.every((position, index) => position >= 0 && (index === 0 || position > (positions[index - 1] ?? -1)));
}

function memoryViews(views: ViewModel[]): string {
  return views.filter((view) => view.meta?.source === "memory").map((view) => JSON.stringify(view)).join("\n");
}

function slashHost(current: PipelineSession): SlashHost {
  const permissions = {
    mode: () => "default",
    setMode: () => ({ ok: false, error: { code: "unavailable", message: "not used" } }),
    leavePlan: () => "default",
    addDirectory: (path: string) => ({ ok: true, value: { path, given: path, source: "session", asGiven: false } }),
  };
  return { engine: current.engine, registry: createBuiltinRegistry(), version: "1.1.0", cwd: current.cwd, permissions: permissions as unknown as NonNullable<SlashHost["permissions"]> };
}

/** Sesja usługi nad tą samą sesją Code CLI; zamknięcie sesji należy do testu. */
async function runServiceLines(current: PipelineSession, lines: readonly string[]): Promise<Row[]> {
  const rows: Row[] = [];
  const engine = current.engine;
  const serviceEngine: ServiceEngine = {
    model: engine.model,
    session: engine.session,
    toolNames: engine.toolNames,
    send: (text, events, signal, options) => engine.send(text, events, signal, options),
    instructions: engine.instructions,
  };
  async function* input(): AsyncIterable<string> {
    for (const line of lines) yield JSON.stringify({ type: "user", message: { role: "user", content: line }, parent_tool_use_id: null }) + "\n";
  }
  let counter = 0;
  await runService({
    input: input(),
    write: (text) => {
      for (const line of text.split("\n").filter(Boolean)) rows.push(JSON.parse(line) as Row);
    },
    logError: () => {},
    config: readServiceConfig({}),
    clock: systemClock,
    version: "1.1.0",
    apiKeySource: "none",
    cwd: current.cwd,
    permissionMode: "default",
    includePartialMessages: false,
    replayUserMessages: false,
    maxTurns: 3,
    limits: () => ({ contextWindow: 200000, maxOutputTokens: 8192 }),
    newUuid: () => "u" + String(++counter),
    createEngine: async () => serviceEngine,
    commands: createBuiltinRegistry(),
  });
  return rows;
}

test("A1 load: User z HOME sesji, Project, AGENTS.md, rules i Local w kolejności Managed, User, katalogi od korzenia do cwd", async () => {
  const current = await open({
    home: { ".danaco/DANACO.md": "Reguła użytkownika." },
    project: {
      "../DANACO.md": "Reguła katalogu nadrzędnego.",
      "DANACO.md": "Reguła projektu.\n\n@docs/extra.md",
      "docs/extra.md": "Treść importu.",
      "AGENTS.md": "Reguła AGENTS.",
      ".danaco/rules/a.md": "Reguła bezwarunkowa.",
      ".danaco/rules/c.md": '---\npaths: ["pkg/src/**"]\n---\nReguła warunkowa.',
      "DANACO.local.md": "Reguła lokalna.",
    },
  });
  await send(current, "pierwsza wiadomość");
  const text = system(current, 0);
  const expected = ["Reguła użytkownika.", "Reguła katalogu nadrzędnego.", "Reguła projektu.", "Treść importu.", "Reguła AGENTS.", "Reguła bezwarunkowa.", "Reguła lokalna."];
  expect(inOrder(text, expected)).toBe(true);
  expect(text).toContain(`# ${join(current.home, ".danaco", "DANACO.md")}`);
  if (homedir() !== current.home) expect(text).not.toContain(`# ${join(homedir(), ".danaco", "DANACO.md")}`);
  expect(text).not.toContain("Reguła warunkowa.");
  const included = hooksOf(current, "InstructionsLoaded").find((payload) => payload["file_path"] === join(current.cwd, "docs", "extra.md"));
  expect(included).toEqual({ file_path: join(current.cwd, "docs", "extra.md"), memory_type: "Project", load_reason: "include", parent_file_path: join(current.cwd, "DANACO.md") });
});

test("A2 load: DANACO.md i rules warstwy polityki oraz pole danacoMd jako <managed-settings> typu Managed bez wykluczeń", async () => {
  const policy = mkdtempSync(join(tmpdir(), "danaco-memory-policy-"));
  temporary.push(policy);
  writeFiles(policy, {
    "managed-settings.json": JSON.stringify({ danacoMd: "Reguła polityki z pliku ustawień." }),
    "DANACO.md": "Plik zarządzany.",
    ".danaco/rules/r.md": "Reguła zarządzana.",
  });
  const current = await open({
    env: { DANACO_CODE_CLI_PERMISSION_MANAGED_SETTINGS_PATH: join(policy, "managed-settings.json"), DANACO_CODE_CLI_MEMORY_EXCLUDES: `${policy}/**` },
    home: { ".danaco/DANACO.md": "Reguła użytkownika." },
  });
  await send(current, "wiadomość");
  const text = system(current, 0);
  expect(inOrder(text, ["Plik zarządzany.", "# <managed-settings>", "Reguła polityki z pliku ustawień.", "Reguła zarządzana.", "Reguła użytkownika."])).toBe(true);
  expect(current.engine.instructions.files().filter((file) => file.type === "Managed").map((file) => file.path)).toEqual([join(policy, "DANACO.md"), "<managed-settings>", join(policy, ".danaco", "rules", "r.md")]);
  expect(hooksOf(current, "InstructionsLoaded").map((payload) => payload["file_path"])).not.toContain("<managed-settings>");
});

test("A3 load: zmiana DANACO.md między turami daje nowy prompt systemowy i InstructionsLoaded z load_reason file_changed", async () => {
  const current = await open({ project: { "DANACO.md": "Wersja pierwsza." } });
  await send(current, "pierwsza");
  writeFileSync(join(current.cwd, "DANACO.md"), "Wersja druga, dłuższa od pierwszej.");
  writeFileSync(join(current.cwd, "AGENTS.md"), "Plik utworzony między turami.");
  await send(current, "druga");
  await send(current, "trzecia");
  expect(system(current, 0)).toContain("Wersja pierwsza.");
  expect(system(current, 1)).toContain("Wersja druga, dłuższa od pierwszej.");
  expect(system(current, 1)).toContain("Plik utworzony między turami.");
  const changed = hooksOf(current, "InstructionsLoaded").filter((payload) => payload["load_reason"] === "file_changed");
  expect(changed.map((payload) => payload["file_path"])).toEqual([join(current.cwd, "DANACO.md"), join(current.cwd, "AGENTS.md")]);
  expect(journalOf(current, "memory.instructions_loaded").filter((payload) => payload["loadReason"] === "file_changed")).toHaveLength(2);
  expect(system(current, 2)).toBe(system(current, 1));
});

test("A4 load: efekty setCwd i addDir przeładowują łańcuch z cwd_changed i directory_added oraz hookami CwdChanged i DirectoryAdded", async () => {
  const current = await open({
    project: { "DANACO.md": "Reguła korzenia.", "sub/DANACO.md": "Reguła podkatalogu.", "../extra/DANACO.md": "Reguła katalogu dodatkowego." },
  });
  const host = slashHost(current);
  await send(current, "pierwsza");
  expect(await runSlash(host, "/cd sub")).toEqual({ kind: "text", text: `Katalog roboczy zmieniony na sub.\nInstruction files follow ${join(current.cwd, "sub")}.` });
  await send(current, "druga");
  expect(system(current, 0)).not.toContain("Reguła podkatalogu.");
  expect(inOrder(system(current, 1), ["Reguła korzenia.", "Reguła podkatalogu."])).toBe(true);
  expect(hooksOf(current, "CwdChanged")).toEqual([{ old_cwd: current.cwd, new_cwd: join(current.cwd, "sub") }]);
  const extra = join(current.root, "extra");
  await runSlash(host, `/add-dir ${extra}`);
  await send(current, "trzecia");
  expect(system(current, 2)).toContain("Reguła katalogu dodatkowego.");
  expect(hooksOf(current, "DirectoryAdded")).toEqual([{ directory: extra, source: "slash_command" }]);
  const reasons = journalOf(current, "memory.instructions_loaded").map((payload) => payload["loadReason"]);
  expect(reasons).toContain("cwd_changed");
  expect(reasons).toContain("directory_added");
});

test("A4 load: efekt setCwd w usłudze przeładowuje instrukcje przed następną turą", async () => {
  const current = await open({ project: { "DANACO.md": "Reguła korzenia.", "sub/DANACO.md": "Reguła podkatalogu usługi." } });
  await runServiceLines(current, ["/cd sub", "wiadomość po zmianie katalogu"]);
  expect(current.gateway.requests).toHaveLength(1);
  expect(system(current, 0)).toContain("Reguła podkatalogu usługi.");
  expect(hooksOf(current, "CwdChanged")).toEqual([{ old_cwd: current.cwd, new_cwd: join(current.cwd, "sub") }]);
});

test("A5 load: narzędzie na ścieżce w podkatalogu dołącza zagnieżdżony DANACO.md i regułę warunkową raz, z nested_traversal i path_glob_match", async () => {
  let cwd = "";
  const read = (id: string, file: string) => ({ kind: "stream" as const, blocks: [{ type: "tool_use" as const, id, name: "Read", input: { file_path: join(cwd, file) } }], stop: "tool_use" });
  const script: Script = (request) => {
    if (request.index === 1) return read("t1", "pkg/src/x.ts");
    if (request.index === 2) return read("t2", "pkg/src/y.ts");
    if (request.index === 3) return read("t3", "big/z.ts");
    return undefined;
  };
  const current = await open(
    {
      env: { DANACO_CODE_CLI_MODEL_UNKNOWN_WINDOW_TOKENS: "200000" },
      project: {
        "DANACO.md": "Reguła korzenia.",
        "pkg/DANACO.md": "Reguła pakietu.",
        "pkg/src/x.ts": "export const x = 1;\n",
        "pkg/src/y.ts": "export const y = 2;\n",
        ".danaco/rules/src.md": '---\npaths: ["pkg/src/**"]\n---\nReguła źródeł pakietu.',
        "big/DANACO.md": "linia reguły\n".repeat(4000),
        "big/z.ts": "export const z = 3;\n",
      },
    },
    script,
  );
  cwd = current.cwd;
  await send(current, "przeczytaj pliki");
  expect(system(current, 0)).not.toContain("Reguła pakietu.");
  const resultText = (index: number): string => textOf(messagesOf(current.gateway.requests[index]?.body ?? {}).at(-1)?.["content"]);
  expect(resultText(1)).toContain(`<system-reminder>\nContents of ${join(cwd, "pkg", "DANACO.md")}:\n\nReguła pakietu.\n</system-reminder>`);
  expect(resultText(1)).toContain(`Contents of ${join(cwd, ".danaco", "rules", "src.md")}:\n\nReguła źródeł pakietu.`);
  expect(resultText(2)).not.toContain("Contents of ");
  const nested = hooksOf(current, "InstructionsLoaded").filter((payload) => payload["trigger_file_path"] !== undefined);
  expect(nested.map((payload) => [payload["file_path"], payload["load_reason"]])).toEqual([
    [join(cwd, "pkg", "DANACO.md"), "nested_traversal"],
    [join(cwd, ".danaco", "rules", "src.md"), "path_glob_match"],
    [join(cwd, "big", "DANACO.md"), "nested_traversal"],
  ]);
  expect(nested[1]?.["globs"]).toEqual(["pkg/src"]);
  expect(resultText(3)).toContain(`> Only the start of this file is shown. For the rest, call Read on ${join(cwd, "big", "DANACO.md")} with offset=3078 and a limit.`);
  expect(resultText(3).length).toBeLessThan(41000);
});

test("A6 load: limit pliku max(40000, okno x 0,05 x znaki na token) i sumy max(120000, limit) daje komunikat Operatora i zdarzenie dziennika", async () => {
  const views: ViewModel[] = [];
  const policy = mkdtempSync(join(tmpdir(), "danaco-memory-policy-"));
  temporary.push(policy);
  writeFiles(policy, { "managed-settings.json": JSON.stringify({ danacoMd: "p".repeat(45000) }) });
  const small = await open({
    env: { DANACO_CODE_CLI_MODEL_UNKNOWN_WINDOW_TOKENS: "200000", DANACO_CODE_CLI_PERMISSION_MANAGED_SETTINGS_PATH: join(policy, "managed-settings.json") },
    project: { "DANACO.md": "x".repeat(45000) },
    emit: (view) => views.push(view),
  });
  writeFileSync(join(small.memoryDir, "MEMORY.md"), "m".repeat(45000));
  await send(small, "wiadomość");
  expect(journalOf(small, "memory.instructions_limit")).toEqual([
    { limitChars: 40000, totalLimitChars: 120000, totalChars: 45000, filesOverLimit: [join(small.cwd, "DANACO.md")], totalOverLimit: false },
  ]);
  expect(memoryViews(views)).toContain(`is over the 40000-char limit (45000 chars)`);
  await small.close();
  session = undefined;
  const large = await open({
    env: { DANACO_CODE_CLI_ENGINE_MODEL: "danaco-opus-4-8" },
    project: { "DANACO.md": "y".repeat(200001), "AGENTS.md": "z".repeat(45000) },
  });
  await send(large, "wiadomość");
  expect(journalOf(large, "memory.instructions_limit")).toEqual([
    { limitChars: 150000, totalLimitChars: 150000, totalChars: 245001, filesOverLimit: [join(large.cwd, "DANACO.md")], totalOverLimit: false },
  ]);
});

test("A7 load: memory.instructions_loaded w dzienniku i hook InstructionsLoaded z polami pierwowzoru dla każdego pliku", async () => {
  const current = await open({
    home: { ".danaco/DANACO.md": "Reguła użytkownika." },
    project: { "DANACO.md": "Reguła projektu.\n\n@notes.md", "notes.md": "Notatki importowane." },
  });
  await send(current, "wiadomość");
  const user = join(current.home, ".danaco", "DANACO.md");
  const project = join(current.cwd, "DANACO.md");
  const notes = join(current.cwd, "notes.md");
  expect(hooksOf(current, "InstructionsLoaded")).toEqual([
    { file_path: user, memory_type: "User", load_reason: "session_start" },
    { file_path: project, memory_type: "Project", load_reason: "session_start" },
    { file_path: notes, memory_type: "Project", load_reason: "include", parent_file_path: project },
  ]);
  const events = journalOf(current, "memory.instructions_loaded");
  expect(events.map((payload) => [payload["filePath"], payload["memoryType"], payload["loadReason"], payload["parentFilePath"]])).toEqual([
    [user, "User", "session_start", undefined],
    [project, "Project", "session_start", undefined],
    [notes, "Project", "include", project],
  ]);
  expect(events.every((payload) => typeof payload["contentHash"] === "string")).toBe(true);
  const initial = journalOf(current, "memory.instructions_initial_load")[0];
  expect(initial?.["fileCount"]).toBe(3);
  expect(initial?.["byType"]).toEqual({ User: 1, Project: 2, Local: 0, Managed: 0, AutoMem: 0 });
});

test("A8 load: instructions.segments() dzieli pliki na T0, T1, T2, a prompt systemowy niesie je w tej kolejności w osobnych blokach", async () => {
  const current = await open({
    home: { ".danaco/DANACO.md": "Segment użytkownika." },
    project: { "DANACO.md": "Segment projektu.", "DANACO.local.md": "Segment lokalny." },
  });
  writeFileSync(join(current.memoryDir, "MEMORY.md"), "- [Temat](temat.md) — wpis pamięci automatycznej\n");
  await send(current, "wiadomość");
  const segments = current.engine.instructions.segments();
  expect(segments.T0?.files).toEqual([join(current.home, ".danaco", "DANACO.md")]);
  expect(segments.T1?.files).toEqual([join(current.cwd, "DANACO.md"), join(current.cwd, "DANACO.local.md")]);
  expect(segments.T2?.files).toEqual([join(current.memoryDir, "MEMORY.md")]);
  expect(segments.T0?.hash).toMatch(/^[0-9a-f]{64}$/);
  const text = system(current, 0);
  expect(inOrder(text, [segments.T0?.text ?? "-", segments.T1?.text ?? "-", segments.T2?.text ?? "-"])).toBe(true);
  const blocks = (current.gateway.requests[0]!.body["system"] as Row[]).map((block) => String(block["text"]));
  expect(blocks.slice(-3)).toEqual([`Project instructions:\n\n${segments.T0?.text}`, segments.T1?.text ?? "-", segments.T2?.text ?? "-"]);
  expect(blocks.slice(-3).join("\n\n")).toBe(`Project instructions:\n\n${current.engine.instructions.text()}`);
});

test("A9 load: MEMORY.md z DANACO_CODE_CLI_MEMORY_DIR jako AutoMem T2 obcięty do 200 wierszy i 25000 bajtów; AUTO_ENABLED=false wyłącza", async () => {
  const index = Array.from({ length: 250 }, (_, line) => `- [Wpis ${line + 1}](wpis-${line + 1}.md) — opis`).join("\n");
  const current = await open({});
  writeFileSync(join(current.memoryDir, "MEMORY.md"), index);
  await send(current, "wiadomość");
  const text = system(current, 0);
  expect(text).toContain("- [Wpis 200](wpis-200.md)");
  expect(text).not.toContain("- [Wpis 202](wpis-202.md)");
  expect(text).toContain('> WARNING: MEMORY.md is 250 lines (limit: 200). Only part of it was loaded: 50 of 250 lines were cut off, starting at line 201 ("- [Wpis 201](wpis-201.md) — opis").');
  await current.close();
  session = undefined;
  const off = await open({ env: { DANACO_CODE_CLI_MEMORY_AUTO_ENABLED: "false" } });
  writeFileSync(join(off.memoryDir, "MEMORY.md"), index);
  await send(off, "wiadomość");
  expect(system(off, 0)).not.toContain("Wpis 1");
  await off.close();
  session = undefined;
  const fallback = await open({ env: { DANACO_CODE_CLI_MEMORY_DIR: "" } });
  const key = fallback.cwd.replace(/[^A-Za-z0-9]/g, "-");
  writeFiles(join(fallback.home, ".danaco", "data", "projects", key, "memory"), { "MEMORY.md": "- [Domyślny](d.md) — katalog domyślny" });
  await send(fallback, "wiadomość");
  expect(system(fallback, 0)).toContain("katalog domyślny");
});

test("A10 load: /memory w terminalu i usłudze wymienia wczytane pliki instrukcji", async () => {
  const current = await open({ home: { ".danaco/DANACO.md": "Reguła użytkownika." }, project: { "DANACO.md": "Reguła projektu." } });
  const paths = [join(current.home, ".danaco", "DANACO.md"), join(current.cwd, "DANACO.md")];
  const listed = paths.map((path) => `- ${path}`).join("\n") + "\nPamięć automatyczna: on;";
  const terminal = await runSlash(slashHost(current), "/memory");
  expect(terminal?.kind === "text" ? terminal.text : "").toStartWith(listed);
  const rows = await runServiceLines(current, ["/memory"]);
  const output = rows.find((row) => row["subtype"] === "local_command_output");
  expect(output?.["content"]).toBe(paths.map((path) => `- ${path}`).join("\n"));
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
