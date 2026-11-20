// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { SpawnOutcome, ToolContext } from "../../core/index.ts";
import { sha256 } from "../../safety/index.ts";

const GIT_ENV = { LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };
const CAPTURE_CHARS = 4_000_000;
const TIMEOUT_MS = 120_000;
const REVISION_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_./~^@{}-]*$/;

interface GitOptions {
  /** Kody wyjścia uznawane za poprawne poza zerem. */
  tolerate?: (code: number) => boolean;
  stdin?: string;
}

/** Uruchamia git w katalogu repozytorium przez `context.spawn`; kod niezerowy poza tolerowanym jest błędem `git_failed`. */
async function git(context: ToolContext, directory: string, args: readonly string[], options: GitOptions = {}): Promise<SpawnOutcome> {
  const request = { argv: ["git", "-C", directory, ...args], env: GIT_ENV, timeoutMs: TIMEOUT_MS, captureChars: CAPTURE_CHARS };
  const outcome = await context.spawn(options.stdin === undefined ? request : { ...request, stdin: options.stdin });
  const code = outcome.exitCode ?? -1;
  if (code !== 0 && options.tolerate?.(code) !== true) {
    const reason = outcome.stopped ? "zatrzymano" : outcome.timedOut ? "przekroczono limit czasu" : (outcome.stderr.trim().split("\n")[0] ?? "kod " + String(code));
    throw new ToolError("git_failed", "git " + (args[0] ?? "") + ": " + reason + ".");
  }
  return outcome;
}

function splitZero(text: string): string[] {
  return text.split("\0").filter((item) => item !== "");
}

/** Pełne wyjście procesu jako bajty z pliku w katalogu sesji (bez utraty treści binarnej). */
function outputBytes(outcome: SpawnOutcome): Uint8Array {
  return new Uint8Array(readFileSync(outcome.stdoutPath));
}

async function topLevel(context: ToolContext, directory: string): Promise<string> {
  if (!existsSync(directory)) throw new ToolError("not_found", "Brak katalogu: " + directory + ".");
  const outcome = await git(context, directory, ["rev-parse", "--show-toplevel"], { tolerate: () => true });
  if (outcome.exitCode !== 0) throw new ToolError("not_repository", "Katalog nie należy do repozytorium git: " + directory + ".");
  return outcome.stdout.trim();
}

async function revision(context: ToolContext, directory: string, name: string): Promise<string> {
  return (await git(context, directory, ["rev-parse", "--verify", name + "^{commit}"])).stdout.trim();
}

/** Odrzuca nazwę rewizji, która mogłaby zostać odczytana jako opcja albo zawiera znaki spoza nazw git. */
function checkedRevision(value: string): string {
  if (!REVISION_PATTERN.test(value)) throw new ToolError("invalid_argument", "Niepoprawna nazwa rewizji: " + value + ".");
  return value;
}

function isRegularFile(path: string): boolean {
  return existsSync(path) && lstatSync(path).isFile();
}

/** Identyfikatory obiektów git dla plików drzewa roboczego; plik nieistniejący albo niezwykły ma wartość `null`. */
async function hashPaths(context: ToolContext, root: string, paths: readonly string[]): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>(paths.map((path) => [path, null]));
  const present = paths.filter((path) => isRegularFile(join(root, path)));
  if (present.length === 0) return result;
  const outcome = await git(context, root, ["hash-object", "--stdin-paths"], { stdin: present.join("\n") + "\n" });
  const hashes = outcome.stdout.trim().split("\n");
  present.forEach((path, index) => result.set(path, hashes[index] ?? null));
  return result;
}

/** Identyfikatory obiektów wszystkich plików rewizji. */
async function treeBlobs(context: ToolContext, directory: string, commit: string): Promise<Map<string, string>> {
  const outcome = await git(context, directory, ["ls-tree", "-r", "-z", commit]);
  const blobs = new Map<string, string>();
  for (const entry of splitZero(outcome.stdout)) {
    const tab = entry.indexOf("\t");
    const [, kind, hash] = entry.slice(0, tab).split(" ");
    if (kind === "blob" && hash !== undefined) blobs.set(entry.slice(tab + 1), hash);
  }
  return blobs;
}

/** Odcisk stanu drzewa roboczego: rewizja oraz treść plików zmienionych, usuniętych i nieśledzonych. */
async function treeFingerprint(context: ToolContext, root: string): Promise<string> {
  const head = (await git(context, root, ["rev-parse", "HEAD"], { tolerate: () => true })).stdout.trim();
  const listed = await git(context, root, ["ls-files", "-z", "--modified", "--deleted", "--others", "--exclude-standard"]);
  const paths = [...new Set(splitZero(listed.stdout))].sort();
  const hashes = await hashPaths(context, root, paths);
  return sha256(head + "\n" + paths.map((path) => path + " " + (hashes.get(path) ?? "-")).join("\n"));
}

export { git, splitZero, outputBytes, topLevel, revision, checkedRevision, isRegularFile, hashPaths, treeBlobs, treeFingerprint };
