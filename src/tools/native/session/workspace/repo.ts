// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: stan repozytoriów korzeni przestrzeni roboczej Code CLI.
// Odpowiedzialność: moduł rozpoznaje repozytoria korzeni, odczytuje ich stan i podsumowanie zmian oraz interpretuje
// wyniki poleceń statusu i liczby zmienionych wierszy.
// Zależności: moduł korzysta z rdzenia narzędzi.

import type { ToolContext } from "../../core/index.ts";

/** Stan repozytorium jednego korzenia. */
interface RepoStatus {
  repository: boolean;
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
}

/** Zmiany jednego pliku: ścieżka oraz liczby wierszy dodanych i usuniętych. */
interface FileDelta {
  path: string;
  added: number;
  removed: number;
}

/** Podsumowanie zmian jednego korzenia względem ostatniej rewizji. */
interface RepoDiff {
  repository: boolean;
  files: FileDelta[];
  added: number;
  removed: number;
  untracked: number;
}

const GIT_ENV = { LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" };
const GIT_TIMEOUT_MS = 30_000;
const CAPTURE = 400_000;

/** Uruchamia git w korzeniu; wynik `null` oznacza kod wyjścia różny od zera. */
async function git(context: ToolContext, root: string, args: string[]): Promise<string | null> {
  const outcome = await context.spawn({ argv: ["git", "-C", root, ...args], env: GIT_ENV, timeoutMs: GIT_TIMEOUT_MS, captureChars: CAPTURE });
  return outcome.exitCode === 0 ? outcome.stdout : null;
}

/**
 * Rozstrzyga, czy katalog jest korzeniem repozytorium.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param root Katalog korzenia.
 * @returns `true`, gdy polecenie git rozpoznaje repozytorium.
 */
async function isRepository(context: ToolContext, root: string): Promise<boolean> {
  return (await git(context, root, ["rev-parse", "--git-dir"])) !== null;
}

function emptyStatus(repository: boolean): RepoStatus {
  return { repository, branch: "", upstream: "", ahead: 0, behind: 0, staged: 0, unstaged: 0, untracked: 0, conflicted: 0 };
}

function applyHeader(status: RepoStatus, line: string): void {
  const [, key = "", value = "", extra = ""] = line.split(" ");
  if (key === "branch.head") status.branch = value;
  if (key === "branch.upstream") status.upstream = value;
  if (key === "branch.ab") {
    status.ahead = Math.abs(Number(value));
    status.behind = Math.abs(Number(extra));
  }
}

function applyEntry(status: RepoStatus, line: string): void {
  if (line.startsWith("? ")) status.untracked += 1;
  else if (line.startsWith("u ")) status.conflicted += 1;
  else if (line.startsWith("1 ") || line.startsWith("2 ")) {
    if (line[2] !== ".") status.staged += 1;
    if (line[3] !== ".") status.unstaged += 1;
  }
}

/** Rozkłada wyjście `git status --porcelain=v2 --branch` na liczniki. */
function parseStatus(text: string): RepoStatus {
  const status = emptyStatus(true);
  for (const line of text.split("\n")) {
    if (line.startsWith("# ")) applyHeader(status, line);
    else applyEntry(status, line);
  }
  return status;
}

/**
 * Odczytuje stan repozytorium korzenia.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param root Katalog korzenia.
 * @returns Stan repozytorium; stan pusty, gdy katalog nie jest repozytorium.
 */
async function repoStatus(context: ToolContext, root: string): Promise<RepoStatus> {
  const text = await git(context, root, ["status", "--porcelain=v2", "--branch", "--untracked-files=normal"]);
  return text === null ? emptyStatus(false) : parseStatus(text);
}

/** Rozkłada wyjście `git diff --numstat`; plik binarny ma liczniki zerowe. */
function parseNumstat(text: string): FileDelta[] {
  return text.split("\n").flatMap((line) => {
    const [added = "", removed = "", ...path] = line.split("\t");
    if (path.length === 0) return [];
    return [{ path: path.join("\t"), added: Number(added) || 0, removed: Number(removed) || 0 }];
  });
}

/**
 * Odczytuje podsumowanie zmian korzenia względem ostatniej rewizji.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param root Katalog korzenia.
 * @returns Podsumowanie zmian wraz z liczbą wierszy dodanych, usuniętych i plików nieśledzonych.
 */
async function repoDiff(context: ToolContext, root: string): Promise<RepoDiff> {
  if (!(await isRepository(context, root))) return { repository: false, files: [], added: 0, removed: 0, untracked: 0 };
  const tracked = (await git(context, root, ["diff", "--numstat", "HEAD"])) ?? (await git(context, root, ["diff", "--numstat", "--cached"])) ?? "";
  const others = (await git(context, root, ["ls-files", "--others", "--exclude-standard"])) ?? "";
  const files = parseNumstat(tracked);
  const sum = (pick: (file: FileDelta) => number): number => files.reduce((total, file) => total + pick(file), 0);
  return { repository: true, files, added: sum((file) => file.added), removed: sum((file) => file.removed), untracked: others.split("\n").filter((line) => line !== "").length };
}

export { isRepository, repoStatus, repoDiff, parseStatus, parseNumstat };
export type { RepoStatus, RepoDiff, FileDelta };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
