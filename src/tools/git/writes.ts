// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zapisów w repozytorium. Odpowiada za wykaz, tworzenie i przełączanie gałęzi oraz rewizję
// z jawną listą plików albo wszystkich zmian pod polityką zapisów; nie wykonuje push, force,
// usuwania gałęzi ani obejścia haków.

import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import { DIFF_FLAGS } from "./history.ts";
import { checkBranch, checkFiles, checkMessage, ensureFooter } from "./policy.ts";
import type { GitRunner } from "./repo.ts";
import { parseEntries } from "./status.ts";

// --- Typy wyników ---
/** Gałąź lokalna z wykazu: nazwa, czy bieżąca, skrót rewizji, upstream, śledzenie i temat. */
interface BranchEntry {
  name: string;
  current: boolean;
  hash: string;
  upstream: string;
  track: string;
  subject: string;
}

/** Wynik tworzenia albo przełączenia gałęzi. */
interface BranchChange {
  action: "create" | "switch";
  name: string;
  current: string;
}

/** Wynik rewizji: hash, skrót, gałąź, temat, liczba plików, shortstat i patch. */
interface CommitResult {
  hash: string;
  short: string;
  branch: string;
  subject: string;
  file_count: number;
  stat: string;
  patch: string;
}

/** Format `for-each-ref` z polami rozdzielonymi separatorem pól. */
const BRANCH_FORMAT = ["%(HEAD)", "%(refname:short)", "%(objectname:short)", "%(upstream:short)", "%(upstream:track,nobracket)", "%(contents:subject)"].join("\x1f");

// --- Gałęzie ---
/** Wykaz gałęzi lokalnych z `for-each-ref refs/heads`. */
async function listBranches(git: GitRunner, root: string): Promise<BranchEntry[]> {
  const output = await git.run(root, ["for-each-ref", "--format=" + BRANCH_FORMAT, "refs/heads"]);
  return output.split("\n").filter((line) => line.length > 0).map((line) => {
    const [head = "", name = "", short = "", upstream = "", track = "", subject = ""] = line.split("\x1f");
    return { name, current: head === "*", hash: short, upstream, track, subject };
  });
}

/** Tworzy gałąź z rewizji początkowej (domyślnie HEAD); `switchTo` przełącza na nią od razu. */
async function createBranch(git: GitRunner, root: string, name: string, startPoint = "", switchTo = false): Promise<BranchChange> {
  const branch = await git.branchName(root, name);
  const base = startPoint ? [git.revision(startPoint, "start_point")] : [];
  await git.run(root, switchTo ? ["switch", "-c", branch, ...base] : ["branch", branch, ...base], { readonly: false });
  return { action: "create", name: branch, current: await git.currentBranch(root) };
}

/** Przełącza na istniejącą gałąź lokalną bez zgadywania gałęzi zdalnych. */
async function switchBranch(git: GitRunner, root: string, name: string): Promise<BranchChange> {
  const branch = await git.branchName(root, name);
  await git.run(root, ["switch", "--no-guess", branch], { readonly: false });
  return { action: "switch", name: branch, current: await git.currentBranch(root) };
}

// --- Rewizja ---
/** Wszystkie zmienione ścieżki (także stare nazwy przy zmianie nazwy) według `status`. */
async function changedPaths(git: GitRunner, root: string): Promise<string[]> {
  const { entries } = parseEntries(await git.run(root, ["status", "--porcelain=v1", "-b", "-z", "--untracked-files=all"]));
  return entries.flatMap((entry) => [entry.path, entry.from].filter((name) => name.length > 0));
}

/**
 * Odrzuca rewizję w trakcie rebase/cherry-pick/revert, przy odłączonym HEAD, na gałęzi
 * chronionej i przy niescalonych konfliktach.
 */
async function checkState(git: GitRunner, root: string): Promise<string> {
  const operation = await git.operationInProgress(root);
  if (operation) throw new ToolError("permission", "operation " + operation + " is in progress: committing is unavailable (target branch is not verified)", "Finish or abort the operation outside the tool.");
  const branch = await git.headBranch(root);
  if (!branch) throw new ToolError("permission", "HEAD is detached: committing is unavailable because the target branch is unknown", "Create a working branch with GitBranch and commit on it.");
  checkBranch(branch, git.settings);
  if ((await git.run(root, ["ls-files", "--unmerged", "-z"])).replace(/\0+$/, "").length > 0)
    throw new ToolError("permission", "repository contains unmerged conflicts: a commit would record conflict markers", "Resolve the conflicts and stage the files outside the tool, then retry.");
  return branch;
}

/**
 * Po nieudanej rewizji przywraca indeks z migawki; po limicie czasu usuwa `index.lock`
 * utworzony przez to wywołanie.
 */
async function rollback(git: GitRunner, root: string, snapshot: string, headBefore: string, lockExisted: boolean, error: ToolError): Promise<void> {
  try {
    const head = (await git.run(root, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFailure: true })).trim();
    if (head !== headBefore) return;
    if (error.code === "timeout") {
      const lock = join(await git.gitDirectory(root), "index.lock");
      if (!lockExisted && existsSync(lock)) unlinkSync(lock);
    }
    await git.run(root, ["read-tree", snapshot], { readonly: false });
  } catch {
    return;
  }
}

/**
 * Tworzy rewizję. Wymaga dokładnie jednego z: `files` (jawna lista) albo `everything`. Każdy plik
 * objęty rewizją przechodzi kontrolę poświadczeń i ścieżek chronionych; błąd przywraca indeks.
 */
async function commit(git: GitRunner, root: string, message: string, files: string[] | undefined, everything: boolean): Promise<CommitResult> {
  const hasFiles = files !== undefined && files.length > 0;
  if (hasFiles === everything) throw new ToolError("invalid_argument", "provide exactly one of: files (explicit file list) or all=true");
  const branch = await checkState(git, root);
  const text = ensureFooter(checkMessage(message, git.settings));
  const selected = hasFiles ? git.relativePaths(root, files, "write", "GitCommit") : [];
  checkFiles(selected, git.settings, root);
  const headBefore = (await git.run(root, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFailure: true })).trim();
  const snapshot = (await git.run(root, ["write-tree"], { readonly: false })).trim();
  const lockExisted = existsSync(join(await git.gitDirectory(root), "index.lock"));
  let names: string[] = [];
  try {
    let scope: string[] = [];
    if (selected.length > 0) {
      await git.run(root, ["add", "--", ...selected], { readonly: false });
      scope = ["--only", "--", ...selected];
    } else {
      checkFiles(await changedPaths(git, root), git.settings, root);
      await git.run(root, ["add", "--all"], { readonly: false });
    }
    const listing = ["diff", "--cached", "--name-only", "-z", "--no-renames", ...(selected.length > 0 ? ["--", ...selected] : [])];
    names = (await git.run(root, listing, { readonly: false })).split("\0").filter((name) => name.length > 0);
    checkFiles(names, git.settings, root);
    if (names.length === 0) throw new ToolError("no_match", "no changes to commit in the selected scope");
    await git.run(root, ["commit", "--file=-", ...scope], { stdin: text, readonly: false });
  } catch (failure) {
    if (failure instanceof ToolError) await rollback(git, root, snapshot, headBefore, lockExisted, failure);
    throw failure;
  }
  const hash = (await git.run(root, ["rev-parse", "HEAD"])).trim();
  const shown = ["show", ...DIFF_FLAGS, "--no-renames", "--format="];
  const { excluded } = await git.protectedPathspecs(root, [...shown, hash]);
  const patch = await git.run(root, [...shown, "--unified=" + git.settings.contextDefault, hash, "--", ...excluded]);
  const stat = (await git.run(root, [...shown, "--shortstat", hash, "--", ...excluded])).trim();
  return { hash, short: hash.slice(0, git.settings.shortHashChars), branch, subject: text.split("\n")[0] ?? "", file_count: names.length, stat, patch };
}

export { listBranches, createBranch, switchBranch, commit, checkState, changedPaths, BRANCH_FORMAT };
export type { BranchEntry, BranchChange, CommitResult };
