// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/cli-runner.ts
// Responsibility:   Test runner sesji Code CLI: zaślepka bramy modelu na 127.0.0.1, tymczasowy katalog domowy, roboczy i katalog sesji oraz uruchamianie punktu wejścia `cli.ts` w osobnym procesie Bun z limitem czasu, w trybie wydruku, w trybie usługi z protokołem wierszy JSON i w terminalu przez pseudoterminal.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Row = Record<string, unknown>;

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Row };

/** Typ dotyczy: odpowiedź modelu: bloki treści i powód zakończenia. */
interface Reply {
  blocks: Block[];
  stop: "end_turn" | "tool_use";
}

/** Scenariusz bramy: odpowiedź na żądanie o numerze `index` (od 1) z treścią `body`; obietnica bez rozstrzygnięcia wstrzymuje żądanie. */
type Script = (body: Row, index: number) => Reply | Promise<Reply>;

interface Gateway {
  url: string;
  /** Pole dotyczy: treści żądań agenta głównego w kolejności nadejścia, bez żądań asystentów nadzorujących. */
  bodies: Row[];
  stop(): void;
}

interface SessionSandbox {
  root: string;
  home: string;
  cwd: string;
  sessionsRoot: string;
  env: Record<string, string>;
  gateway: Gateway;
  close(): void;
}

interface CliRun {
  code: number;
  stdout: string;
  stderr: string;
}

interface ServiceRun extends CliRun {
  /** Pole dotyczy: wiersze wyjścia protokołu bez zdarzeń strumienia i zdarzeń Operatora. */
  rows: Row[];
}

interface RunOptions {
  stdin?: string;
  env?: Record<string, string>;
  cwd?: string;
  timeoutMs?: number;
}

const CLI = join(import.meta.dir, "..", "..", "..", "..", "apps", "cli", "src", "cli.ts");
const DEFAULT_TIMEOUT_MS = 60_000;
/** Stała dotyczy: znak zachęty sesji interaktywnej po przejściu przez pseudoterminal. */
const TERMINAL_PROMPT = "\n> ";
const SERVICE_FLAGS = ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "-p"];
const NOISE_ROWS: ReadonlySet<string> = new Set(["stream_event", "operator_event"]);

function textReply(text: string): Reply {
  return { blocks: [{ type: "text", text }], stop: "end_turn" };
}

function toolReply(id: string, name: string, input: Row): Reply {
  return { blocks: [{ type: "tool_use", id, name, input }], stop: "tool_use" };
}

/** Żądanie streszczenia kompakcji kończy się poleceniem odpowiedzi samym tekstem. */
function isSummaryRequest(body: Row): boolean {
  return JSON.stringify((body["messages"] as unknown[] | undefined)?.at(-1) ?? "").includes("CRITICAL: Respond with TEXT ONLY");
}

/** Domyślny scenariusz: każda odpowiedź podaje numer żądania, a streszczenie kompakcji ma blok `<summary>`. */
const numbered: Script = (body, index) => textReply(isSummaryRequest(body) ? `<summary>summary ${String(index)}</summary>` : "reply " + String(index));

function blockEvents(block: Block, index: number): Row[] {
  if (block.type === "text") {
    return [
      { type: "content_block_start", index, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } },
      { type: "content_block_stop", index },
    ];
  }
  return [
    { type: "content_block_start", index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } },
    { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } },
    { type: "content_block_stop", index },
  ];
}

function streamOf(reply: Reply, request: number): Response {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const start = { type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage };
  const rows: Row[] = [
    { type: "message_start", message: { id: "msg-" + String(request), ...start } },
    ...reply.blocks.flatMap((block, index) => blockEvents(block, index)),
    { type: "message_delta", delta: { stop_reason: reply.stop, stop_sequence: null }, usage: { output_tokens: 2 } },
    { type: "message_stop" },
  ];
  const text = rows.map((row) => "event: " + String(row["type"]) + "\ndata: " + JSON.stringify(row) + "\n\n").join("");
  return new Response(text, { headers: { "content-type": "text/event-stream", "request-id": "request-" + String(request) } });
}

/** Asystenci nadzorujący pytają tę samą bramę; ich żądania nie wchodzą do numeracji. */
function fromAssistant(body: Row): boolean {
  return JSON.stringify(body["system"] ?? "").includes("# Asystent ");
}

function startGateway(script: Script = numbered): Gateway {
  const bodies: Row[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as Row;
      if (fromAssistant(body)) return streamOf(textReply("assistant"), 0);
      bodies.push(body);
      const index = bodies.length;
      return streamOf(await script(body, index), index);
    },
  });
  return { url: "http://127.0.0.1:" + String(server.port), bodies, stop: () => server.stop(true) };
}

/**
 * Katalogi tymczasowe i środowisko bez hooków Danaco, z kontem testowym wskazującym zaślepkę bramy; wyciąg
 * pamięci po turze jest wyłączony, bo dokłada żądania liczone przez testy sesji.
 */
function openSandbox(script: Script = numbered): SessionSandbox {
  const root = mkdtempSync(join(tmpdir(), "danaco-session-"));
  const home = join(root, "home");
  const cwd = join(root, "work");
  const sessionsRoot = join(root, "sessions");
  for (const directory of [home, cwd]) mkdirSync(directory, { recursive: true });
  const gateway = startGateway(script);
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: home,
    DANACO_CODE_CLI_CODE_CONFIG_DIR: join(home, ".danaco"),
    DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco",
    TMPDIR: root,
    DANACO_CODE_CLI_HOOK: "off",
    DANACO_CODE_CLI_ACCESS_KEY: "test-key",
    DANACO_CODE_CLI_CODE_API_URL: gateway.url,
    DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: sessionsRoot,
    DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED: "false",
  };
  const close = (): void => {
    gateway.stop();
    rmSync(root, { recursive: true, force: true });
  };
  return { root, home, cwd, sessionsRoot, env, gateway, close };
}

async function spawned(command: readonly string[], sandbox: SessionSandbox, options: RunOptions): Promise<CliRun> {
  const child = Bun.spawn([...command], {
    cwd: options.cwd ?? sandbox.cwd,
    env: { ...sandbox.env, ...options.env },
    stdin: options.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { code, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
}

/** Uruchamia punkt wejścia Code CLI z argumentami; proces przekraczający limit czasu jest zabijany. */
function runCli(sandbox: SessionSandbox, args: readonly string[], options: RunOptions = {}): Promise<CliRun> {
  return spawned([process.execPath, CLI, ...args], sandbox, options);
}

function parsedRows(stdout: string): Row[] {
  const rows: Row[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    const row = JSON.parse(line) as Row;
    const kind = String(row["type"] === "system" ? row["subtype"] : row["type"]);
    if (!NOISE_ROWS.has(kind)) rows.push(row);
  }
  return rows;
}

/** Tryb usługi: wiersze `input` trafiają na wejście jako JSON, wynik zawiera odczytane wiersze wyjścia. */
async function runService(sandbox: SessionSandbox, args: readonly string[], input: readonly Row[], options: RunOptions = {}): Promise<ServiceRun> {
  const stdin = input.map((row) => JSON.stringify(row) + "\n").join("");
  const run = await runCli(sandbox, [...SERVICE_FLAGS, ...args], { ...options, stdin });
  return { ...run, rows: parsedRows(run.stdout) };
}

/** Funkcja dotyczy: wiersz wejścia usługi z wiadomością Operatora. */
function userRow(text: string, uuid?: string): Row {
  return { type: "user", ...(uuid === undefined ? {} : { uuid }), message: { role: "user", content: text }, parent_tool_use_id: null };
}

function quoted(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function promptsIn(output: string): number {
  return output.split(TERMINAL_PROMPT).length - 1;
}

/**
 * Sesja interaktywna wymaga terminala, dlatego proces biegnie pod `script` z pakietu util-linux, który
 * daje mu pseudoterminal. Kolejny wiersz `lines` trafia na wejście dopiero po kolejnym znaku zachęty,
 * bo przełączenie terminala w tryb surowy odrzuca wejście wpisane przed nim; po ostatnim wierszu
 * wejście jest zamykane.
 */
async function runTerminal(sandbox: SessionSandbox, args: readonly string[], lines: readonly string[], options: RunOptions = {}): Promise<CliRun> {
  const command = [process.execPath, CLI, ...args].map(quoted).join(" ");
  const child = Bun.spawn(["script", "-qec", command, "/dev/null"], {
    cwd: options.cwd ?? sandbox.cwd,
    env: { ...sandbox.env, ...options.env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const decoder = new TextDecoder();
  const reader = child.stdout.getReader();
  let stdout = "";
  let sent = 0;
  let closed = false;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      stdout += decoder.decode(chunk.value, { stream: true });
      for (; sent < lines.length && sent < promptsIn(stdout); sent++) child.stdin.write((lines[sent] ?? "") + "\n");
      if (sent === lines.length && !closed) {
        closed = true;
        await child.stdin.end();
      }
    }
    const [stderr, code] = await Promise.all([new Response(child.stderr).text(), child.exited]);
    return { code, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
}

/** Funkcja dotyczy: tekst ekranu terminala bez sekwencji sterujących i znaków powrotu karetki. */
function screen(text: string): string {
  return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replaceAll("\r", "");
}

/** Funkcja dotyczy: identyfikatory sesji: nazwy podkatalogów katalogu sesji, także dowiązań do katalogów. */
function sessionIds(sandbox: SessionSandbox): string[] {
  if (!existsSync(sandbox.sessionsRoot)) return [];
  return readdirSync(sandbox.sessionsRoot)
    .filter((name) => statSync(join(sandbox.sessionsRoot, name)).isDirectory())
    .sort();
}

function sessionDir(sandbox: SessionSandbox, id: string): string {
  return join(sandbox.sessionsRoot, id);
}

function transcriptFile(sandbox: SessionSandbox, id: string): string {
  return join(sessionDir(sandbox, id), "transcript.jsonl");
}

/** Wiersze pliku JSONL; pusty wynik, gdy pliku nie ma. */
function readJsonl(path: string): Row[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Row);
}

/** Funkcja dotyczy: rodzaj pochodzenia wpisu `user` transkryptu (`human`, `task-notification`, `auto-continuation`). */
function originKind(row: Row): unknown {
  return (row["origin"] as Row | undefined)?.["kind"];
}

/** Funkcja dotyczy: prawa dostępu pliku bez bitów typu, na przykład `0o600`. */
function fileMode(path: string): number {
  return statSync(path).mode & 0o777;
}

/** Funkcja dotyczy: teksty kolejnych wiadomości żądania modelu; bloki narzędzi jako `tool_use:<nazwa>` i typ pozostałych bloków. */
function messageTexts(body: Row): string[] {
  const messages = (body["messages"] ?? []) as Array<{ role: string; content: string | Row[] }>;
  return messages.map((message) => {
    if (typeof message.content === "string") return message.role + ": " + message.content;
    const parts = message.content.map((block) => {
      if (block["type"] === "text") return String(block["text"]);
      if (block["type"] === "tool_use") return "tool_use:" + String(block["name"]);
      return String(block["type"]);
    });
    return message.role + ": " + parts.join(" | ");
  });
}

export {
  CLI,
  fileMode,
  messageTexts,
  numbered,
  openSandbox,
  originKind,
  readJsonl,
  runCli,
  runService,
  runTerminal,
  screen,
  sessionDir,
  sessionIds,
  startGateway,
  textReply,
  toolReply,
  transcriptFile,
  userRow,
};
export type { Block, CliRun, Gateway, Reply, Row, RunOptions, Script, ServiceRun, SessionSandbox };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
