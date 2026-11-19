// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { closeSync, cpSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, renameSync, rmSync, rmdirSync, symlinkSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { SpawnOutcome, ToolContext } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { SSH } from "./access.ts";
import { commandWords, limitPrelude } from "./limits.ts";
import type { RunLimits } from "./limits.ts";
import type { ProgramsSettings } from "./settings.ts";
import { quote } from "./text.ts";

const CAPTURE_CHARS = 20_000;
const HEAD_CHARS = 2000;
const SETUP_TIMEOUT_MS = 60_000;
const CLEANUP_TIMEOUT_MS = 300_000;
const REMOTE_MARGIN_S = 120;
const BATCH_FILES = 5;
const REMOTE_KILL_AFTER_S = 10;
const SETUP_FAILED = 125;

/** Katalogi jednego uruchomienia: roboczy z `input` i `output` oraz katalog wyników po stronie sesji. */
interface Stage {
  name: string;
  workDir: string;
  inputDir: string;
  outputDir: string;
  resultsDir: string;
  remote: boolean;
}

interface ResultFile {
  name: string;
  size: number;
}

const ACCOUNTS = new Map<string, string>();

function onNexus(context: ToolContext, settings: ProgramsSettings, script: string, timeoutMs: number): Promise<SpawnOutcome> {
  return context.spawn({ argv: [...SSH, settings.nexus, "bash -lc " + quote(script)], timeoutMs, captureChars: CAPTURE_CHARS });
}

/** Konto na serwerze programów; katalog wymiany zadań zdalnych należy do tego konta. */
async function nexusAccount(context: ToolContext, settings: ProgramsSettings): Promise<string> {
  const known = ACCOUNTS.get(settings.nexus);
  if (known !== undefined) return known;
  const outcome = await context.spawn({ argv: [...SSH, settings.nexus, "id -un"], timeoutMs: 30_000 });
  const account = outcome.exitCode === 0 ? outcome.stdout.trim() : "";
  if (account === "") throw new ToolError("nexus_unreachable", "Nie można połączyć się z " + settings.nexus + ".", "Sprawdź klucz techniczny konta i konfigurację ssh.");
  ACCOUNTS.set(settings.nexus, account);
  return account;
}

async function stageRemote(context: ToolContext, settings: ProgramsSettings, stage: Stage, files: readonly string[], timeoutMs: number): Promise<void> {
  const made = await onNexus(context, settings, "umask 077 && mkdir -p " + quote(stage.inputDir) + " " + quote(stage.outputDir), SETUP_TIMEOUT_MS);
  if (made.exitCode !== 0) throw new ToolError("stage_failed", "Nie można założyć katalogu zadania na " + settings.nexus + ": " + made.stderr.trim().slice(-500));
  const batches = files.length > BATCH_FILES ? files.map((file) => [file]) : files.length > 0 ? [[...files]] : [];
  for (const [index, batch] of batches.entries()) {
    context.emit("wysyłanie plików " + String(index + 1) + "/" + String(batches.length));
    const sent = await context.spawn({ argv: ["rsync", "-a", "-e", SSH.join(" "), ...batch, settings.nexus + ":" + stage.inputDir + "/"], timeoutMs });
    if (sent.exitCode !== 0) throw new ToolError("stage_failed", "Wysyłanie plików na " + settings.nexus + " nie powiodło się: " + sent.stderr.trim().slice(-800));
  }
}

function makeResults(resultsDir: string): void {
  try {
    mkdirSync(resultsDir, { recursive: true });
  } catch (error) {
    throw new ToolError("results_dir", "Nie można założyć katalogu wyników " + resultsDir + ": " + (error instanceof Error ? error.message : String(error)) + ".", "Podaj inny results_dir.");
  }
}

/** Zakłada katalog roboczy: lokalnie w obszarze sesji z dowiązaniami do plików wejściowych, zdalnie w katalogu wymiany. */
async function prepareStage(context: ToolContext, settings: ProgramsSettings, name: string, files: readonly string[], resultsDir: string, timeoutMs: number): Promise<Stage> {
  const root = settings.remote ? join(settings.exchange, await nexusAccount(context, settings), hostname()) : join(context.session.area("programs"), "run");
  const workDir = join(root, name);
  const stage: Stage = { name, workDir, inputDir: join(workDir, "input"), outputDir: join(workDir, "output"), resultsDir, remote: settings.remote };
  makeResults(resultsDir);
  if (settings.remote) {
    await stageRemote(context, settings, stage, files, timeoutMs);
    return stage;
  }
  mkdirSync(stage.inputDir, { recursive: true, mode: 0o700 });
  mkdirSync(stage.outputDir, { recursive: true, mode: 0o700 });
  for (const file of files) symlinkSync(file, join(stage.inputDir, basename(file)));
  return stage;
}

/**
 * Skrypt strony zdalnej: polecenie działa w osobnej grupie procesów pod `timeout`, a podproces czytający wejście połączenia
 * kończy tę grupę, gdy połączenie zostanie zamknięte (zatrzymanie zadania); bez tego polecenie działałoby dalej na serwerze.
 */
function remoteScript(prefix: string, limits: RunLimits, command: string, timeoutS: number): string {
  return [
    prefix + "exec 3<&0 || exit " + String(SETUP_FAILED),
    "timeout -k " + String(REMOTE_KILL_AFTER_S) + " " + String(timeoutS) + " " + commandWords(limits, command) + " </dev/null & main=$!",
    '( while read -r _ <&3; do :; done; kill -TERM -- "-$main" ) 2>/dev/null & watch=$!',
    'wait "$main"; code=$?',
    'kill "$watch" 2>/dev/null',
    'exit "$code"',
  ].join("\n");
}

/** Wykonuje polecenie w katalogu `output`; proces należy do zadania, więc zatrzymanie zadania kończy całą grupę, także po stronie zdalnej. */
function execute(context: ToolContext, settings: ProgramsSettings, stage: Stage, command: string, timeoutS: number, limits: RunLimits, onLine: (stream: "stdout" | "stderr", line: string) => void): Promise<SpawnOutcome> {
  const prefix = "cd " + quote(stage.outputDir) + " && export INPUT_DIR=" + quote(stage.inputDir) + " OUTPUT_DIR=" + quote(stage.outputDir) + " && " + limitPrelude(limits);
  if (stage.remote) {
    const argv = [...SSH, settings.nexus, "bash -lc " + quote(remoteScript(prefix, limits, command, timeoutS))];
    return context.spawn({ argv, timeoutMs: (timeoutS + REMOTE_MARGIN_S) * 1000, captureChars: CAPTURE_CHARS, onLine, onStart: () => undefined });
  }
  return context.spawn({ argv: ["bash", settings.login ? "-lc" : "-c", prefix + "exec " + commandWords(limits, command)], timeoutMs: timeoutS * 1000, captureChars: CAPTURE_CHARS, onLine });
}

/** Usuwa pusty katalog wyników założony domyślnie oraz pusty katalog nadrzędny; zwraca prawdę po usunięciu. */
function dropEmptyResults(resultsDir: string): boolean {
  try {
    rmdirSync(resultsDir);
  } catch {
    return false;
  }
  try {
    rmdirSync(dirname(resultsDir));
  } catch {
    return true;
  }
  return true;
}

/** Poprzednia zawartość katalogu wyników trafia do kosza sesji; zwraca identyfikator operacji do cofnięcia. */
function trashPrevious(context: ToolContext, resultsDir: string): string {
  const existing = readdirSync(resultsDir);
  if (existing.length === 0) return "";
  const transaction = openSafety(context).changes.begin({ tool: context.call.tool, summary: "poprzednia zawartość katalogu wyników " + resultsDir });
  for (const name of existing) transaction.remove(join(resultsDir, name));
  return transaction.commit()?.id ?? "";
}

function moveLocal(stage: Stage, keepWork: boolean): void {
  for (const name of readdirSync(stage.outputDir)) {
    const source = join(stage.outputDir, name);
    const target = join(stage.resultsDir, name);
    if (!keepWork) {
      try {
        renameSync(source, target);
        continue;
      } catch {
        cpSync(source, target, { recursive: true, force: true, verbatimSymlinks: true, preserveTimestamps: true });
        continue;
      }
    }
    cpSync(source, target, { recursive: true, force: true, verbatimSymlinks: true, preserveTimestamps: true });
  }
}

/** Przenosi zawartość `output` do katalogu wyników; zwraca opis błędu albo pusty napis. */
async function fetchResults(context: ToolContext, settings: ProgramsSettings, stage: Stage, keepWork: boolean, timeoutMs: number): Promise<string> {
  try {
    if (!stage.remote) {
      moveLocal(stage, keepWork);
      return "";
    }
    const fetched = await context.spawn({ argv: ["rsync", "-a", "-e", SSH.join(" "), settings.nexus + ":" + stage.outputDir + "/", stage.resultsDir + "/"], timeoutMs: Math.max(600_000, timeoutMs) });
    return fetched.exitCode === 0 ? "" : fetched.stderr.trim().slice(-500) || "kod wyjścia " + String(fetched.exitCode);
  } catch (error) {
    return (error instanceof Error ? error.message : String(error)).slice(-500);
  }
}

async function removeWork(context: ToolContext, settings: ProgramsSettings, stage: Stage): Promise<void> {
  if (stage.remote) await onNexus(context, settings, "/usr/bin/rm -rf -- " + quote(stage.workDir), CLEANUP_TIMEOUT_MS);
  else rmSync(stage.workDir, { recursive: true, force: true });
}

/** Pliki katalogu wyników ze ścieżką względną i rozmiarem, w kolejności nazw. */
function listFiles(root: string, prefix = ""): ResultFile[] {
  const files: ResultFile[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(join(root, prefix)).sort();
  } catch {
    return files;
  }
  for (const name of names) {
    const relative = prefix === "" ? name : prefix + "/" + name;
    const info = lstatSync(join(root, relative));
    if (info.isDirectory()) files.push(...listFiles(root, relative));
    else files.push({ name: relative, size: info.size });
  }
  return files;
}

/** Tekst strumienia: całość z pamięci albo początek i koniec, gdy wyjście przekroczyło część trzymaną w pamięci. */
function streamText(captured: string, chars: number, path: string): string {
  if (chars <= captured.length) return captured;
  try {
    const size = lstatSync(path).size;
    const length = Math.min(size, CAPTURE_CHARS);
    const buffer = Buffer.alloc(length);
    const descriptor = openSync(path, "r");
    readSync(descriptor, buffer, 0, length, size - length);
    closeSync(descriptor);
    const text = buffer.toString("utf8");
    return captured.slice(0, HEAD_CHARS) + "\n[…]\n" + text.slice(text.indexOf("\n") + 1);
  } catch {
    return captured;
  }
}

export { prepareStage, execute, dropEmptyResults, trashPrevious, fetchResults, removeWork, listFiles, streamText };
export type { Stage, ResultFile };
