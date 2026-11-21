// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Środowisko testowe bram zasobów: przygotowanie katalogu przypadku (katalog programów, galeria,
// stan, sesje), uruchomienie portu w Bun, migawka plików oraz zamiana ścieżki katalogu i nazwy
// konta na znaczniki, wspólne dla porównania z pierwowzorem i testów.

import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { programsDirectory, programsHook, requiredReviewHook, requiredStudioHook } from "../../../src/hooks/danaco/gate/index.ts";
import type { ClientResult } from "../../../src/hooks/danaco/gate/index.ts";
import type { HookRun } from "../../../src/hooks/danaco/hook-run.ts";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { pythonJson } from "../../../src/shared/python-json.ts";

// Ta sekcja dotyczy tematu „Przypadek i wynik”.
/** Odpowiedź klienta maszyn dla argumentów po ścieżce klienta. */
interface VmAnswer {
  code: number;
  stdout: string;
  stderr: string;
}

/** Przypadek porównania: hook, tryb, zdarzenie, pliki, odpowiedzi klienta i zmienne dodatkowe. */
interface GateCase {
  name: string;
  hook: "programs" | "review" | "studio";
  mode: string;
  event: unknown;
  files?: Record<string, string>;
  vm?: Record<string, VmAnswer> | null;
  env?: Record<string, string>;
}

/** Wpis migawki: tryb pliku albo katalogu i treść pliku (tekst albo base64). */
interface SnapshotEntry {
  mode: number;
  text?: string;
  base64?: string;
}

/** Wynik przypadku po zamianie ścieżek na znaczniki. */
interface CaseResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  files: Record<string, SnapshotEntry>;
}

/** Znacznik katalogu przypadku. */
const ROOT_MARK = "<ROOT>";

/** Znacznik nazwy konta. */
const ACCOUNT_MARK = "<ACCOUNT>";

/** Katalogi objęte migawką. */
const SNAPSHOT_DIRECTORIES = ["state", "sessions", "users", "tmp", "home"];

// Ta sekcja dotyczy tematu „Przygotowanie katalogu”.
/** Zamienia znaczniki na ścieżkę katalogu i nazwę konta. */
function expand(text: string, root: string): string {
  return text.replaceAll(ROOT_MARK, root).replaceAll(ACCOUNT_MARK, userInfo().username);
}

/** Zamienia ścieżkę katalogu przypadku na znacznik. */
function contract(text: string, root: string): string {
  return text.replaceAll(root, ROOT_MARK);
}

/** Tekst zdarzenia przypadku z rozwiniętymi znacznikami. */
function eventText(gateCase: GateCase, root: string): string {
  const raw = typeof gateCase.event === "string" ? gateCase.event : JSON.stringify(gateCase.event);
  return expand(raw, root);
}

/** Tworzy katalog przypadku od nowa wraz z plikami przypadku. */
function prepareRoot(root: string, gateCase: GateCase): void {
  rmSync(root, { recursive: true, force: true });
  for (const name of [...SNAPSHOT_DIRECTORIES, "catalog", "patterns", "work", "session"]) {
    mkdirSync(join(root, name), { recursive: true });
  }
  for (const [path, content] of Object.entries(gateCase.files ?? {})) {
    const target = join(root, expand(path, root));
    mkdirSync(dirname(target), { recursive: true });
    if (content.startsWith("base64:")) writeFileSync(target, Buffer.from(content.slice(7), "base64"));
    else writeFileSync(target, expand(content, root));
  }
}

/** Zmienne środowiska przypadku wspólne dla pierwowzoru i portu. */
function caseEnvironment(gateCase: GateCase, root: string): Record<string, string> {
  const env: Record<string, string> = {
    DANACO_HOOKS_STATE: join(root, "state"),
    DANACO_CATALOG: join(root, "catalog"),
    DANACO_PATTERNS: join(root, "patterns"),
    DANACO_SESSIONS_ROOT: join(root, "sessions"),
    DANACO_SESSIONS_USERS: join(root, "users"),
    DANACO_VM_CLIENT: gateCase.vm === null ? join(root, "missing-client") : join(root, "vm-client"),
    DANACO_SESSION: join(root, "session"),
    TMPDIR: join(root, "tmp"),
    HOME: join(root, "home"),
  };
  for (const [name, value] of Object.entries(gateCase.env ?? {})) env[name] = expand(value, root);
  return env;
}

// Ta sekcja dotyczy tematu „Uruchomienie portu”.
/** Uruchamia port hooka przypadku i zwraca wynik uruchomienia. */
function runPort(gateCase: GateCase, root: string): HookRun {
  const env = caseEnvironment(gateCase, root);
  const answers = gateCase.vm ?? {};
  const runner = (command: string[]): ClientResult | null => {
    if (gateCase.vm === null) return null;
    const answer = answers[command.slice(1).join(" ")];
    if (answer === undefined) return { returncode: 3, stdout: "", stderr: "" };
    return { returncode: answer.code, stdout: expand(answer.stdout, root), stderr: expand(answer.stderr, root) };
  };
  const base = {
    messages: danacoMessages(),
    env,
    configurationDirectory: join(root, "home", ".claude"),
    catalogDirectory: programsDirectory(env["DANACO_CATALOG"], undefined, join(root, "home")),
  };
  const event = eventText(gateCase, root);
  if (gateCase.hook === "programs") return programsHook(gateCase.mode, event, base);
  const studio = {
    account: () => userInfo().username,
    temporaryDirectory: env["TMPDIR"],
    sessionDirectory: env["DANACO_SESSION"],
    workingDirectory: join(root, "work"),
    monotonic: () => performance.now() / 1000,
    runner,
  };
  if (gateCase.hook === "review") {
    return requiredReviewHook(gateCase.mode, event, { ...base, patternsDirectory: env["DANACO_PATTERNS"] ?? "" });
  }
  return requiredStudioHook(gateCase.mode, event, {
    ...base,
    ...studio,
    nodename: hostname(),
    systemTemporaryDirectory: env["TMPDIR"] ?? "",
  });
}

// Ta sekcja dotyczy tematu „Migawka i wynik”.
/** Migawka plików i katalogów stanu przypadku z trybami i treścią. */
function snapshot(root: string): Record<string, SnapshotEntry> {
  const result: Record<string, SnapshotEntry> = {};
  const walk = (path: string): void => {
    const stat = lstatSync(path);
    const relative = contract(path, root).replace(/\/\.zapis-[^/]*$/, "/.zapis-*");
    if (stat.isDirectory()) {
      result[relative] = { mode: stat.mode & 0o7777 };
      for (const name of readdirSync(path).sort()) walk(join(path, name));
      return;
    }
    const bytes = readFileSync(path);
    const text = bytes.toString("utf8");
    result[relative] = Buffer.from(text, "utf8").equals(bytes)
      ? { mode: stat.mode & 0o7777, text: contract(text, root) }
      : { mode: stat.mode & 0o7777, base64: bytes.toString("base64") };
  };
  for (const name of SNAPSHOT_DIRECTORIES) walk(join(root, name));
  return result;
}

/** Wynik portu w postaci porównywalnej z wynikiem pierwowzoru. */
function portResult(gateCase: GateCase, root: string): CaseResult {
  const run = runPort(gateCase, root);
  return {
    stdout: run.output === undefined ? "" : contract(pythonJson(run.output, false, false), root),
    stderr: run.stderr === undefined ? "" : contract(run.stderr + "\n", root),
    exitCode: run.exitCode,
    files: snapshot(root),
  };
}

export { ROOT_MARK, ACCOUNT_MARK, expand, contract, eventText, prepareRoot, caseEnvironment, runPort, snapshot, portResult };
export type { GateCase, VmAnswer, SnapshotEntry, CaseResult };
