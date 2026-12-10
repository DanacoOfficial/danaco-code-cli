// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/runners/tools.ts
// Responsibility:   Dziewięć narzędzi self_hosted_runner_*: opis puli, programy wykonawcze, metadane sekretów, sesje, ponowny przydział, uruchomienie lokalnego programu wykonawczego, odczyt stanu, metryk i dziennika.
// Dependencies:     moduły tool, tools/conversation/common; biblioteka standardowa (node:fs, node:path).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { conversationResult, textField } from "../conversation/common.ts";

const PREFIX = "self_hosted_runner_";
const DEFAULT_TAIL_BYTES = 8192;
const MAX_TAIL_BYTES = 200_000;
const SECRET_FIELDS = /^(value|secret|token|password|private_key|key_material|credential)$/i;

/** Interfejs puli programów wykonawczych w bramie. */
interface PoolApi {
  getPool(poolId: string, signal: AbortSignal): Promise<unknown>;
  listRunners(poolId: string, signal: AbortSignal): Promise<unknown>;
  listSecrets(poolId: string, signal: AbortSignal): Promise<unknown>;
  listSessions(poolId: string, status: string | undefined, signal: AbortSignal): Promise<unknown>;
  requeue(runnerId: string, sessionId: string, signal: AbortSignal): Promise<unknown>;
}

/** Porty hosta narzędzi programów wykonawczych. */
interface RunnerPorts {
  /** Brama; brak oznacza błąd `unavailable` w narzędziach pul. */
  pools?(): PoolApi;
  /** Wiersz poleceń programu Danaco Code CLI bez argumentów (np. [bun, cli.ts] albo [danaco-code]). */
  launch(): readonly string[];
  /** Katalog stanu lokalnego programu wykonawczego. */
  stateDirectory(): string;
  /** Pobiera adres; do testów. */
  fetch?(url: string, signal: AbortSignal): Promise<{ status: number; text: string }>;
  /** Uruchamia proces odłączony od sesji; do testów. */
  spawn?(command: readonly string[], options: { env: Record<string, string>; logPath: string; cwd: string }): { pid: number };
}

/** Rekord ostatnio uruchomionego programu lokalnego. */
interface LocalRunnerState {
  pid: number;
  health_port?: number;
  log_path: string;
  base_dir: string;
  started_at: number;
}

function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, SECRET_FIELDS.test(key) ? "[ukryte]" : redactSecrets(item)]));
}

async function permit(context: ToolContext, tool: string, input: Record<string, unknown>, target: string, sideEffects: "write" | "read" = "write"): Promise<void> {
  const decision = await context.permission({ tool, sideEffects, input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? tool + " was denied.");
}

async function gateway<T>(ports: RunnerPorts, call: (api: PoolApi) => Promise<T>): Promise<T> {
  if (ports.pools === undefined) throw new ToolError("unavailable", "The host has no gateway connection for runner pools.", "Log in with danaco-code login or set DANACO_CODE_CLI_ACCESS_KEY.");
  try {
    return await call(ports.pools());
  } catch (failure) {
    if (failure instanceof ToolError) throw failure;
    const message = failure instanceof Error ? failure.message : String(failure);
    throw new ToolError(failure instanceof Error && failure.name === "CloudUnavailableError" ? "unavailable" : "gateway_error", message);
  }
}

function statePath(ports: RunnerPorts): string {
  return join(ports.stateDirectory(), "local-runner.json");
}

function readState(ports: RunnerPorts): LocalRunnerState | undefined {
  const path = statePath(ports);
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as LocalRunnerState;
  } catch {
    return undefined;
  }
}

function absolute(value: string, field: string): string {
  if (!isAbsolute(value)) throw new ToolError("invalid_argument", field + " must be an absolute path.");
  return value;
}

function portField(input: Record<string, unknown>, field: string, allowZero = false): number | undefined {
  const raw = input[field];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < (allowZero ? 0 : 1) || raw > 65535) throw new ToolError("invalid_argument", field + " must be an integer port number.");
  return raw;
}

function json(title: string, entries: { key: string; value: string }[], data: unknown): ToolResult {
  const text = JSON.stringify(data, null, 2);
  return conversationResult(title, entries, text, data);
}

const POOL_SCHEMA = { type: "object", properties: { pool_id: { type: "string", description: "Identyfikator puli programów wykonawczych." } }, required: ["pool_id"], additionalProperties: false } as const;

function poolTool(name: string, title: string, summary: string, run: (api: PoolApi, poolId: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>, extra: Record<string, unknown> = {}, redact = false): (ports: RunnerPorts) => ToolDefinition {
  return (ports) => ({
    name: PREFIX + name,
    title,
    description:
      summary + "\n\n# Instrukcje\n- pool_id wskazuje pulę; odpowiedź bramy jest zwracana jako JSON.\n- Brak połączenia z bramą albo punktu bramy daje błąd unavailable.\n\nNIE zmienia stanu puli.\n\nPrzykład: pool_id „pool-eu-1”.",
    inputSchema: { type: "object", properties: { ...POOL_SCHEMA.properties, ...extra }, required: ["pool_id"], additionalProperties: false },
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(input, context) {
      const poolId = textField(input, "pool_id", { required: true, max: 200 });
      const body = await gateway(ports, (api) => run(api, poolId, input, context.signal));
      return json(PREFIX + name, [{ key: "pula", value: poolId }], redact ? redactSecrets(body) : body);
    },
  });
}

function createHealthTool(ports: RunnerPorts, kind: "health" | "metrics"): ToolDefinition {
  const path = kind === "health" ? "/healthz" : "/metrics";
  return {
    name: PREFIX + "read_" + kind,
    title: kind === "health" ? "Stan programu wykonawczego" : "Metryki programu wykonawczego",
    description:
      (kind === "health" ? "Odczytuje stan zdrowia lokalnego programu wykonawczego (JSON: status, czas pracy, aktywne sesje, pojemność)." : "Odczytuje metryki lokalnego programu wykonawczego w formacie Prometheus (sesje, odpytania, błędy).") + "\n\n" +
      "# Instrukcje\n- health_port to port serwera stanu (flaga --health-port programu wykonawczego); bez niego używany jest port ostatniego programu uruchomionego przez self_hosted_runner_spawn_local.\n- Serwer stanu nasłuchuje wyłącznie na 127.0.0.1.\n\nNIE zmienia stanu.\n\nPrzykład: health_port 8787.",
    inputSchema: { type: "object", properties: { health_port: { type: "number", description: "Port serwera stanu (1–65535)." } }, additionalProperties: false },
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context) {
      const port = portField(input, "health_port") ?? readState(ports)?.health_port;
      if (port === undefined) throw new ToolError("invalid_argument", "health_port is required: no local runner with a health port is known.");
      const url = "http://127.0.0.1:" + String(port) + path;
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(5000)]);
      let reply: { status: number; text: string };
      try {
        if (ports.fetch !== undefined) reply = await ports.fetch(url, signal);
        else {
          const response = await fetch(url, { signal });
          reply = { status: response.status, text: await response.text() };
        }
      } catch (failure) {
        throw new ToolError("unreachable", "No runner answers on " + url + ": " + (failure instanceof Error ? failure.message : String(failure)));
      }
      if (reply.status !== 200) throw new ToolError("http_error", url + " answered " + String(reply.status) + ".");
      return conversationResult(PREFIX + "read_" + kind, [{ key: "adres", value: url }], reply.text, kind === "health" ? JSON.parse(reply.text) : { text: reply.text });
    },
  };
}

function createSpawnTool(ports: RunnerPorts): ToolDefinition {
  return {
    name: PREFIX + "spawn_local",
    title: "Uruchomienie lokalnego programu wykonawczego",
    description:
      "Uruchamia w tle lokalny program wykonawczy (danaco-code runner), który odbiera sesje z bramy i prowadzi je w katalogu bazowym.\n\n" +
      "# Instrukcje\n" +
      "- secret_file_path to plik z kluczem dostępu; narzędzie przekazuje programowi tylko ścieżkę (DANACO_CODE_CLI_ACCESS_KEY_FILE) i nigdy nie czyta zawartości.\n" +
      "- capacity to liczba równoległych sesji (1–64, domyślnie 1); base_dir to katalog roboczy sesji (domyślnie katalog stanu); health_port włącza serwer stanu na 127.0.0.1; log_path to plik dziennika (domyślnie runner.log w base_dir).\n" +
      "- Wynik zawiera pid, adres serwera stanu i ścieżkę dziennika; stan odczytują self_hosted_runner_read_health, read_metrics i tail_log.\n\n" +
      "NIE należy uruchamiać drugiego programu na tym samym health_port; NIE należy podawać pliku z kluczem spoza zaufanej lokalizacji.\n\n" +
      "Przykład: secret_file_path „/etc/danaco/runner.key”, capacity 2, health_port 8787.",
    inputSchema: {
      type: "object",
      properties: {
        secret_file_path: { type: "string", description: "Bezwzględna ścieżka pliku z kluczem dostępu." },
        capacity: { type: "number", description: "Liczba równoległych sesji (1–64)." },
        base_dir: { type: "string", description: "Katalog bazowy sesji." },
        health_port: { type: "number", description: "Port serwera stanu (127.0.0.1)." },
        log_path: { type: "string", description: "Plik dziennika." },
      },
      required: ["secret_file_path"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      const secret = absolute(textField(input, "secret_file_path", { required: true, max: 500 }), "secret_file_path");
      if (!existsSync(secret) || !statSync(secret).isFile() || statSync(secret).size === 0) throw new ToolError("invalid_argument", "secret_file_path must be a non-empty file: " + secret + ".");
      const capacity = typeof input["capacity"] === "number" ? input["capacity"] : 1;
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 64) throw new ToolError("invalid_argument", "capacity must be an integer from 1 to 64.");
      const baseDir = absolute(textField(input, "base_dir", { max: 500 }) || join(ports.stateDirectory(), "work"), "base_dir");
      const healthPort = portField(input, "health_port");
      const logPath = absolute(textField(input, "log_path", { max: 500 }) || join(baseDir, "runner.log"), "log_path");
      const previous = readState(ports);
      if (previous !== undefined && previous.health_port !== undefined && previous.health_port === healthPort && isAlive(previous.pid)) throw new ToolError("exists", "Runner " + String(previous.pid) + " already uses health_port " + String(healthPort) + ".");
      await permit(context, PREFIX + "spawn_local", input, baseDir);
      mkdirSync(baseDir, { recursive: true });
      mkdirSync(dirname(logPath), { recursive: true });
      const command = [...ports.launch(), "runner", "--max-sessions", String(capacity), "--work-dir", baseDir, ...(healthPort === undefined ? [] : ["--health-port", String(healthPort)])];
      const env: Record<string, string> = { ...(Object.fromEntries(Object.entries(context.env).filter((entry): entry is [string, string] => typeof entry[1] === "string")) as Record<string, string>), DANACO_CODE_CLI_ACCESS_KEY_FILE: secret };
      delete env["DANACO_CODE_CLI_ACCESS_KEY"];
      const started = (ports.spawn ?? spawnDetached)(command, { env, logPath, cwd: baseDir });
      const state: LocalRunnerState = { pid: started.pid, ...(healthPort === undefined ? {} : { health_port: healthPort }), log_path: logPath, base_dir: baseDir, started_at: context.clock.now() };
      mkdirSync(ports.stateDirectory(), { recursive: true });
      writeFileSync(statePath(ports), JSON.stringify(state, null, 2) + "\n");
      const data = { ...state, health_url: healthPort === undefined ? undefined : "http://127.0.0.1:" + String(healthPort) + "/healthz", command: command.join(" ") };
      return json(PREFIX + "spawn_local", [{ key: "pid", value: String(started.pid) }, { key: "dziennik", value: logPath }], data);
    },
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function spawnDetached(command: readonly string[], options: { env: Record<string, string>; logPath: string; cwd: string }): { pid: number } {
  const log = openSync(options.logPath, "a");
  try {
    const child = Bun.spawn([...command], { cwd: options.cwd, env: options.env, stdin: "ignore", stdout: log, stderr: log, detached: true });
    child.unref();
    return { pid: child.pid };
  } finally {
    closeSync(log);
  }
}

function createTailTool(): ToolDefinition {
  return {
    name: PREFIX + "tail_log",
    title: "Koniec dziennika programu wykonawczego",
    description:
      "Czyta ostatnie bajty dziennika lokalnego programu wykonawczego.\n\n" +
      "# Instrukcje\n- log_path to bezwzględna ścieżka dziennika (wynik self_hosted_runner_spawn_local); bytes to liczba ostatnich bajtów (domyślnie 8192, najwyżej 200000).\n- Pierwszy, ucięty wiersz jest pomijany.\n\nNIE zmienia stanu.\n\nPrzykład: log_path „/var/lib/danaco/runner/runner.log”, bytes 4000.",
    inputSchema: { type: "object", properties: { log_path: { type: "string", description: "Bezwzględna ścieżka dziennika." }, bytes: { type: "number", description: "Liczba ostatnich bajtów." } }, required: ["log_path"], additionalProperties: false },
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input) {
      const path = absolute(textField(input, "log_path", { required: true, max: 500 }), "log_path");
      if (!existsSync(path) || !statSync(path).isFile()) throw new ToolError("not_found", "Log not found: " + path + ".");
      const wanted = typeof input["bytes"] === "number" ? Math.trunc(input["bytes"]) : DEFAULT_TAIL_BYTES;
      if (wanted < 1 || wanted > MAX_TAIL_BYTES) throw new ToolError("invalid_argument", "bytes must be from 1 to " + String(MAX_TAIL_BYTES) + ".");
      const size = statSync(path).size;
      const length = Math.min(size, wanted);
      const read = size > length ? length + 1 : length;
      const buffer = Buffer.alloc(read);
      const descriptor = openSync(path, "r");
      try {
        readSync(descriptor, buffer, 0, read, size - read);
      } finally {
        closeSync(descriptor);
      }
      let text = buffer.toString("utf8");
      // Dodatkowy bajt przed oknem rozstrzyga, czy pierwszy wiersz jest cały.
      if (size > length) text = text[0] === "\n" ? text.slice(1) : text.slice(text.indexOf("\n") + 1);
      return conversationResult(PREFIX + "tail_log", [{ key: "plik", value: path }, { key: "bajty", value: String(length) }], text === "" ? "Dziennik jest pusty." : text, { path, bytes: length, size });
    },
  };
}

/** Narzędzia programów wykonawczych. */
function runnerTools(ports: RunnerPorts): ToolDefinition[] {
  return [
    poolTool("get_pool", "Pula programów wykonawczych", "Pobiera opis puli programów wykonawczych (nazwę, środowisko, pojemność, stan).", (api, pool, _input, signal) => api.getPool(pool, signal))(ports),
    poolTool("list_runners", "Programy wykonawcze puli", "Wypisuje programy wykonawcze puli wraz ze stanem i obciążeniem.", (api, pool, _input, signal) => api.listRunners(pool, signal))(ports),
    poolTool("list_secrets", "Sekrety puli", "Wypisuje metadane sekretów puli (nazwy, daty); wartości sekretów nigdy nie są zwracane.", (api, pool, _input, signal) => api.listSecrets(pool, signal), {}, true)(ports),
    poolTool("list_sessions", "Sesje puli", "Wypisuje sesje puli, opcjonalnie z jednym stanem (status_filter).", (api, pool, input, signal) => api.listSessions(pool, textField(input, "status_filter", { max: 50 }) || undefined, signal), { status_filter: { type: "string", description: "Stan sesji, np. running, queued, failed." } })(ports),
    createHealthTool(ports, "health"),
    createHealthTool(ports, "metrics"),
    {
      name: PREFIX + "requeue_session",
      title: "Ponowny przydział sesji",
      description:
        "Zleca bramie ponowny przydział sesji wskazanemu programowi wykonawczemu.\n\n# Instrukcje\n- session_id i runner_id są wymagane; brama zwraca nowy stan sesji.\n- Sesja trwająca u innego programu zostaje przerwana, więc użycie wymaga zgody.\n\nNIE należy używać dla sesji, która kończy się poprawnie.\n\nPrzykład: session_id „sess-42”, runner_id „runner-7”.",
      inputSchema: { type: "object", properties: { session_id: { type: "string", description: "Identyfikator sesji." }, runner_id: { type: "string", description: "Identyfikator programu wykonawczego." } }, required: ["session_id", "runner_id"], additionalProperties: false },
      sideEffects: "write",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      async run(input, context) {
        const sessionId = textField(input, "session_id", { required: true, max: 200 });
        const runnerId = textField(input, "runner_id", { required: true, max: 200 });
        await permit(context, PREFIX + "requeue_session", input, sessionId);
        const body = await gateway(ports, (api) => api.requeue(runnerId, sessionId, context.signal));
        return json(PREFIX + "requeue_session", [{ key: "sesja", value: sessionId }, { key: "program", value: runnerId }], body ?? { requeued: true });
      },
    },
    createSpawnTool(ports),
    createTailTool(),
  ];
}

export { redactSecrets, runnerTools };
export type { LocalRunnerState, PoolApi, RunnerPorts };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
