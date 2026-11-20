// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/status (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie odczytu stanu repozytorium: gałąź,
//   śledzenie zdalne, operację w toku, znacznik gałęzi chronionej oraz zmiany w indeksie,
//   zmiany robocze, pliki nieśledzone i konflikty pogrupowane według katalogu, dla jednego
//   albo wielu repozytoriów jednym wywołaniem.
// Zależności: funkcja `defineTool` i typy kontekstu z sektora rdzenia narzędzi oraz
//   moduły `common`, `patch`, `policy` i `runner` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { COMMON, REPO, finish, flag, integer, isQuiet, list, signed, text } from "./common.ts";
import type { Input } from "./common.ts";
import { parseNumstat } from "./patch.ts";
import { isProtectedBranch } from "./policy.ts";
import { DIFF_FLAGS, Git } from "./runner.ts";

/** Pozycja stanu pliku: ścieżka, nazwa sprzed zmiany nazwy oraz znaki stanu w indeksie i w drzewie roboczym. */
interface StatusEntry {
  path: string;
  from: string;
  /** Znak stanu w indeksie (`.` bez zmiany). */
  index: string;
  /** Znak stanu w drzewie roboczym (`.` bez zmiany). */
  worktree: string;
}

/** Rozpoznany stan repozytorium: gałąź, identyfikator rewizji, śledzenie zdalne oraz wykazy zmian indeksu, zmian roboczych, plików nieśledzonych i konfliktów. */
interface ParsedStatus {
  branch: string;
  oid: string;
  upstream: string;
  ahead: number;
  behind: number;
  staged: StatusEntry[];
  unstaged: StatusEntry[];
  untracked: string[];
  conflicts: StatusEntry[];
}

/** Stan repozytorium rozszerzony o korzeń, nazwę operacji w toku oraz znacznik gałęzi chronionej. */
interface RepoStatus extends ParsedStatus {
  root: string;
  operation: string;
  protected: boolean;
}

type Stats = Map<string, string>;

function readBranchHeader(status: ParsedStatus, record: string): void {
  const [, key = "", ...rest] = record.split(" ");
  const value = rest.join(" ");
  if (key === "branch.oid") status.oid = value === "(initial)" ? "" : value;
  else if (key === "branch.head") status.branch = value === "(detached)" ? "" : value;
  else if (key === "branch.upstream") status.upstream = value;
  else if (key === "branch.ab") {
    status.ahead = Number(/\+(\d+)/.exec(value)?.[1] ?? 0);
    status.behind = Number(/-(\d+)/.exec(value)?.[1] ?? 0);
  }
}

function pushChange(status: ParsedStatus, entry: StatusEntry): void {
  if (entry.index !== ".") status.staged.push(entry);
  if (entry.worktree !== ".") status.unstaged.push(entry);
}

/** Pozycja stanu z rekordu porcelain v2; ścieżka zaczyna się po `skip` polach rozdzielonych spacją. */
function entryOf(record: string, skip: number, from = ""): StatusEntry {
  const parts = record.split(" ");
  const xy = parts[1] ?? "..";
  return { path: parts.slice(skip).join(" "), from, index: xy[0] ?? ".", worktree: xy[1] ?? "." };
}

/** Czyta wynik `git status --porcelain=v2 --branch -z`. */
function parseStatus(output: string): ParsedStatus {
  const status: ParsedStatus = { branch: "", oid: "", upstream: "", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicts: [] };
  const records = output.split("\0");
  for (let position = 0; position < records.length; position += 1) {
    const record = records[position] ?? "";
    const kind = record[0];
    if (kind === "#") readBranchHeader(status, record);
    else if (kind === "1") pushChange(status, entryOf(record, 8));
    else if (kind === "2") {
      position += 1;
      pushChange(status, entryOf(record, 9, records[position] ?? ""));
    } else if (kind === "u") status.conflicts.push(entryOf(record, 10));
    else if (kind === "?") status.untracked.push(record.slice(2));
  }
  return status;
}

/** Wszystkie zmienione ścieżki repozytorium (także nieśledzone i nazwy sprzed zmiany nazwy). */
async function changedPaths(git: Git, root: string, specs: readonly string[] = []): Promise<{ status: ParsedStatus; paths: string[] }> {
  const output = await git.run(root, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--", ...specs]);
  const status = parseStatus(output);
  const names = new Set<string>();
  for (const entry of [...status.staged, ...status.unstaged, ...status.conflicts]) {
    names.add(entry.path);
    if (entry.from !== "") names.add(entry.from);
  }
  for (const path of status.untracked) names.add(path);
  return { status, paths: [...names] };
}

function groupByDirectory(items: Array<{ path: string; label: string }>, limit: number): string[] {
  const groups = new Map<string, string[]>();
  for (const item of items.slice(0, limit)) {
    const cut = item.path.replace(/\/$/, "").lastIndexOf("/");
    const directory = cut < 0 ? "./" : item.path.slice(0, cut + 1);
    groups.set(directory, [...(groups.get(directory) ?? []), item.label + item.path.slice(cut + 1)]);
  }
  const lines = [...groups].map(([directory, names]) => "  " + directory + ": " + names.join(", "));
  return items.length > limit ? [...lines, "  … +" + String(items.length - limit)] : lines;
}

function entryItem(entry: StatusEntry, sign: string, stats: Stats): { path: string; label: string } {
  const stat = stats.get(entry.path);
  const origin = entry.from === "" ? "" : entry.from + "→";
  return { path: entry.path + (stat === undefined ? "" : " " + stat), label: sign + " " + origin };
}

function headline(status: RepoStatus): string {
  const marks = [status.branch === "" ? "(HEAD odłączony " + status.oid.slice(0, 7) + ")" : status.branch];
  if (status.upstream !== "") marks.push("↑" + String(status.ahead) + " ↓" + String(status.behind));
  if (status.protected) marks.push("[chroniona]");
  if (status.operation !== "") marks.push("[" + status.operation + " w toku]");
  const counts = "indeks " + String(status.staged.length) + " | robocze " + String(status.unstaged.length) + " | nieśledzone " + String(status.untracked.length) + " | konflikty " + String(status.conflicts.length);
  return marks.join(" ") + " | " + counts;
}

function renderStatus(status: RepoStatus, limit: number, staged: Stats, unstaged: Stats, quiet: boolean): string {
  const lines = [headline(status)];
  if (quiet) return lines[0] ?? "";
  const section = (title: string, items: Array<{ path: string; label: string }>): void => {
    if (items.length > 0) lines.push(title, ...groupByDirectory(items, limit));
  };
  section("konflikty", status.conflicts.map((entry) => entryItem(entry, entry.index + entry.worktree, new Map())));
  section("indeks", status.staged.map((entry) => entryItem(entry, entry.index, staged)));
  section("robocze", status.unstaged.map((entry) => entryItem(entry, entry.worktree, unstaged)));
  section("nieśledzone", status.untracked.map((path) => ({ path, label: "" })));
  return lines.join("\n");
}

async function numstat(git: Git, root: string, cached: boolean): Promise<Stats> {
  const output = await git.run(root, ["diff", ...DIFF_FLAGS, "--numstat", "-z", ...(cached ? ["--cached"] : [])], { allowFailure: true });
  return new Map(parseNumstat(output).map((file) => [file.path, file.binary ? "bin" : signed(file.added, file.removed)]));
}

interface Reading {
  status: RepoStatus;
  staged: Stats;
  unstaged: Stats;
}

/** Odczytuje stan jednego repozytorium; liczby wierszy (`withStat`) są czytane równolegle ze stanem. */
async function repoStatus(git: Git, repo: unknown, untracked: string, withStat: boolean): Promise<Reading> {
  const root = await git.resolve(repo);
  const [output, staged, unstaged] = await Promise.all([
    git.run(root, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=" + untracked]),
    withStat ? numstat(git, root, true) : new Map<string, string>(),
    withStat ? numstat(git, root, false) : new Map<string, string>(),
  ]);
  const parsed = parseStatus(output);
  return { status: { ...parsed, root, operation: await git.operation(root), protected: isProtectedBranch(parsed.branch, git.settings) }, staged, unstaged };
}

async function runStatus(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const repos = list(input, "repos");
  const targets: unknown[] = repos.length > 0 ? repos : [input["repo"]];
  const limit = integer(input, "limit", git.settings.statusLimit);
  const untracked = text(input, "untracked") || "normal";
  const readings = await Promise.all(targets.map((target) => repoStatus(git, target, untracked, flag(input, "stat"))));
  const data = readings.map((reading) => reading.status);
  const sections = readings.map((reading) => {
    const body = renderStatus(reading.status, limit, reading.staged, reading.unstaged, isQuiet(input));
    return targets.length > 1 ? reading.status.root + "\n" + body : body;
  });
  const first = data[0];
  const payload: Record<string, unknown> = targets.length > 1 || first === undefined ? { repos: data } : { ...first };
  return finish(input, sections.join("\n\n"), payload);
}

/**
 * Definicja narzędzia GitStatus, które zwraca stan repozytorium git: gałąź, śledzenie zdalne,
 * operację w toku, znacznik gałęzi chronionej oraz zmiany w indeksie, zmiany robocze, pliki
 * nieśledzone i konflikty pogrupowane według katalogu; na żądanie obejmuje kilka repozytoriów
 * i drzew roboczych. Narzędzie jest tylko do odczytu; błędy repozytorium są zgłaszane jako `ToolError`.
 */
const gitStatus = defineTool<Input>({
  name: "GitStatus",
  description:
    "Zwraca stan repozytorium git: gałąź, śledzenie zdalne, operację w toku, znacznik gałęzi chronionej oraz zmiany w indeksie, zmiany robocze, pliki nieśledzone i konflikty pogrupowane według katalogu. Pole repos podaje stan kilku repozytoriów i drzew roboczych jednym wywołaniem, stat dodaje liczby wierszy. Treść zmian pokazuje GitDiff, historię GitLog.",
  sideEffects: "read",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      ...REPO,
      repos: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20, description: "Katalogi kilku repozytoriów albo drzew roboczych; zastępuje repo. Domyślnie brak." },
      untracked: { type: "string", enum: ["normal", "all", "no"], description: "Pliki nieśledzone: normal, all (rozwija katalogi) albo no. Domyślnie normal." },
      limit: { type: "integer", minimum: 1, maximum: 5000, description: "Najwyżej tyle plików na grupę w tekście wyniku. Domyślnie 200." },
      stat: { type: "boolean", description: "Dodaje liczbę dodanych i usuniętych wierszy każdego pliku. Domyślnie false." },
      ...COMMON,
    },
    additionalProperties: false,
  },
  run: runStatus,
});

export { gitStatus, parseStatus, changedPaths };
export type { StatusEntry, ParsedStatus, RepoStatus };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
