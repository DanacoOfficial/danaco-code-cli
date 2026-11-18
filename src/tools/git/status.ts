// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł stanu repozytorium. Odpowiada za odczyt `git status --porcelain=v1 -b -z`, rozbiór
// wiersza gałęzi i wpisów zmian oraz tekst zapasowy ze zgrupowanymi zmianami.

import type { GitRunner } from "./repo.ts";

// --- Typy stanu ---
/** Wpis zmiany w indeksie albo w drzewie roboczym; `from` to stara nazwa przy zmianie nazwy. */
interface ChangeEntry {
  path: string;
  status: string;
  from?: string;
}

/** Opis gałęzi z wiersza `## …`: nazwa, upstream, przód i tył, odłączony HEAD, brak rewizji. */
interface BranchInfo {
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
  detached: boolean;
  initial: boolean;
}

/** Surowy wpis porcelain: kod dwuznakowy, ścieżka i stara nazwa. */
interface RawEntry {
  code: string;
  path: string;
  from: string;
}

/** Pełny stan repozytorium zwracany przez GitStatus. */
interface RepoState extends BranchInfo {
  repo: string;
  staged: ChangeEntry[];
  unstaged: ChangeEntry[];
  untracked: string[];
  conflicts: string[];
  changes: number;
  clean: boolean;
}

/** Nazwy rodzajów zmian według litery porcelain. */
const KIND_NAMES: Record<string, string> = { M: "modified", A: "added", D: "deleted", R: "renamed", C: "copied", T: "typechange", U: "unmerged" };
/** Kody porcelain oznaczające niescalone konflikty. */
const UNMERGED = ["DD", "AU", "UD", "UA", "DU", "AA", "UU"];
/** Wzorzec wiersza gałęzi: nazwa, opcjonalny upstream po `...` i śledzenie w nawiasach. */
const BRANCH_LINE = /^(.+?)(?:\.\.\.(\S+))?(?: \[([^\]]*)\])?$/;

// --- Rozbiór wyniku porcelain ---
/** Rozbiera wiersz `## …`: brak rewizji, odłączony HEAD, upstream oraz liczby ahead i behind. */
function parseBranch(line: string): BranchInfo {
  const text = line.startsWith("## ") ? line.slice(3) : line;
  const info: BranchInfo = { branch: "", upstream: "", ahead: 0, behind: 0, detached: false, initial: false };
  if (text.startsWith("No commits yet on ")) return { ...info, branch: text.slice("No commits yet on ".length), initial: true };
  if (text.startsWith("HEAD (no branch)")) return { ...info, branch: "HEAD", detached: true };
  const match = BRANCH_LINE.exec(text);
  if (match === null) return { ...info, branch: text };
  info.branch = match[1] ?? "";
  info.upstream = match[2] ?? "";
  for (const hit of (match[3] ?? "").matchAll(/(ahead|behind) (\d+)/g)) {
    if (hit[1] === "ahead") info.ahead = Number(hit[2]);
    else info.behind = Number(hit[2]);
  }
  return info;
}

/**
 * Rozdziela wynik `status --porcelain=v1 -b -z` na opis gałęzi i wpisy; wpisy krótsze niż
 * cztery znaki pomija.
 */
function parseEntries(output: string): { info: BranchInfo; entries: RawEntry[] } {
  const parts = output.split("\0");
  const info = parts[0] !== undefined && parts[0].startsWith("## ") ? parseBranch(parts[0]) : parseBranch("");
  const entries: RawEntry[] = [];
  let index = 1;
  while (index < parts.length) {
    const item = parts[index] ?? "";
    index += 1;
    if (item.length < 4) continue;
    const entry: RawEntry = { code: item.slice(0, 2), path: item.slice(3), from: "" };
    if (entry.code.includes("R") || entry.code.includes("C")) {
      entry.from = index < parts.length ? (parts[index] ?? "") : "";
      index += 1;
    }
    entries.push(entry);
  }
  return { info, entries };
}

/** Nazwa rodzaju zmiany dla litery porcelain; nieznana litera wraca bez zmian. */
function kindName(letter: string): string {
  return KIND_NAMES[letter] ?? letter;
}

// --- Odczyt stanu ---
/**
 * Czyta stan repozytorium i grupuje wpisy na indeksowane, nieindeksowane, nieśledzone
 * i konflikty.
 */
async function readStatus(git: GitRunner, root: string, untracked = "normal"): Promise<RepoState> {
  const output = await git.run(root, ["status", "--porcelain=v1", "-b", "-z", "--untracked-files=" + untracked]);
  const { info, entries } = parseEntries(output);
  const staged: ChangeEntry[] = [];
  const unstaged: ChangeEntry[] = [];
  const untrackedPaths: string[] = [];
  const conflicts: string[] = [];
  for (const entry of entries) {
    if (entry.code === "??") untrackedPaths.push(entry.path);
    else if (UNMERGED.includes(entry.code)) conflicts.push(entry.path);
    else {
      if (entry.code[0] !== " ") staged.push(entry.from ? { path: entry.path, status: kindName(entry.code[0]!), from: entry.from } : { path: entry.path, status: kindName(entry.code[0]!) });
      if (entry.code[1] !== " ") unstaged.push({ path: entry.path, status: kindName(entry.code[1]!) });
    }
  }
  const changes = staged.length + unstaged.length + untrackedPaths.length + conflicts.length;
  return { ...info, repo: root, staged, unstaged, untracked: untrackedPaths, conflicts, changes, clean: changes === 0 };
}

// --- Tekst zapasowy ---
/** Nagłówek stanu: gałąź, odłączony HEAD, brak rewizji, upstream z przodem i tyłem. */
function renderHead(state: RepoState): string {
  let head = state.detached ? "detached HEAD" : "branch " + state.branch;
  if (state.initial) head += " (no commits yet)";
  if (state.upstream) head += " → " + state.upstream + " (ahead " + state.ahead + ", behind " + state.behind + ")";
  return head;
}

/** Tekst stanu: nagłówek, grupy z liczbą i najwyżej `limit` pozycjami oraz „no changes”. */
function renderStatus(state: RepoState, limit: number): string {
  const lines = [renderHead(state)];
  const group = (title: string, items: string[]): void => {
    if (items.length === 0) return;
    const more = items.length > limit ? " … (+" + (items.length - limit) + ")" : "";
    lines.push(title + " (" + items.length + "): " + items.slice(0, limit).join(", ") + more);
  };
  group("staged", state.staged.map((item) => item.status + " " + item.path));
  group("unstaged", state.unstaged.map((item) => item.status + " " + item.path));
  group("untracked", state.untracked);
  group("conflicts", state.conflicts);
  if (state.clean) lines.push("no changes");
  return lines.join("\n");
}

export { parseBranch, parseEntries, readStatus, renderStatus, renderHead, KIND_NAMES, UNMERGED };
export type { BranchInfo, ChangeEntry, RawEntry, RepoState };
