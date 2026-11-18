// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł historii. Odpowiada za historię rewizji ze stronicowaniem, zawartość pojedynczej rewizji
// oraz diff zmian roboczych, indeksowanych i między rewizjami, z pominięciem plików chronionych.

import { join } from "node:path";
import { ToolError } from "../tool.ts";
import { isProtected } from "./guard.ts";
import { EMPTY_HISTORY } from "./repo.ts";
import type { GitRunner } from "./repo.ts";

// --- Separatory i formaty ---
/** Separator pól w formacie log/show. */
const FIELD = "\x1f";
/** Separator rekordów w formacie log/show. */
const RECORD = "\x1e";
/** Format `git log`: hash, skrót, autor, e-mail, data ISO, temat, odwołania. */
const LOG_FORMAT = ["%H", "%h", "%an", "%ae", "%aI", "%s", "%D"].join(FIELD) + "%x1e";
/** Format `git show`: hash, skrót, autor, e-mail, data ISO, temat, treść. */
const SHOW_FORMAT = ["%H", "%h", "%an", "%ae", "%aI", "%s", "%b"].join(FIELD) + "%x1e";
/** Wspólne przełączniki diffu wyłączające kolory, zewnętrzne narzędzia i konwersje. */
const DIFF_FLAGS = ["--no-color", "--no-ext-diff", "--no-textconv"];

// --- Typy wyników ---
/** Pozycja historii rewizji. */
interface LogEntry {
  hash: string;
  short: string;
  author: string;
  email: string;
  date: string;
  subject: string;
  refs: string;
}

/** Wynik GitLog ze stronicowaniem: `nextSkip` wskazuje kolejną stronę albo null. */
interface LogResult {
  commits: LogEntry[];
  count: number;
  next_skip: number | null;
}

/** Statystyka jednego pliku z `--numstat`. */
interface FileStat {
  path: string;
  added: number;
  removed: number;
  binary: boolean;
}

/** Wynik GitDiff: tryb, patch, pliki, sumy i liczba plików ukrytych polityką. */
interface DiffResult {
  mode: "worktree" | "staged" | "range";
  patch: string;
  files: FileStat[];
  file_count: number;
  added: number;
  removed: number;
  empty: boolean;
  hidden_by_policy: number;
}

/** Wynik GitShow: metadane rewizji, patch, pliki i sumy. */
interface ShowResult {
  hash: string;
  short: string;
  author: string;
  email: string;
  date: string;
  subject: string;
  body: string;
  patch: string;
  files: FileStat[];
  file_count: number;
  added: number;
  removed: number;
  hidden_by_policy: number;
}

/** Parametry GitLog. */
interface LogOptions {
  range?: string;
  paths?: string[];
  author?: string;
  since?: string;
  until?: string;
  grep?: string;
  maxCount: number;
  skip: number;
}

/** Parametry GitDiff. */
interface DiffOptions {
  staged?: boolean;
  base?: string;
  target?: string;
  paths?: string[];
  stat?: boolean;
  context: number;
}

/** Parametry GitShow. */
interface ShowOptions {
  rev?: string;
  paths?: string[];
  stat?: boolean;
  context: number;
}

// --- Rozbiór rekordów ---
/** Dzieli wynik na rekordy i pola; brakujące pola uzupełnia pustym napisem. */
function records(output: string, keys: string[]): Record<string, string>[] {
  const items: Record<string, string>[] = [];
  for (const raw of output.split(RECORD)) {
    const chunk = raw.replace(/^\n+|\n+$/g, "");
    if (!chunk) continue;
    const values = chunk.split(FIELD);
    const item: Record<string, string> = {};
    keys.forEach((key, index) => {
      item[key] = values[index] ?? "";
    });
    items.push(item);
  }
  return items;
}

/** Sumuje pola `added` i `removed` listy plików. */
function totals(files: FileStat[]): { added: number; removed: number } {
  return { added: files.reduce((sum, item) => sum + item.added, 0), removed: files.reduce((sum, item) => sum + item.removed, 0) };
}

// --- Historia ---
/** Historia rewizji z filtrami; repozytorium bez rewizji daje pustą listę zamiast błędu. */
async function log(git: GitRunner, root: string, options: LogOptions): Promise<LogResult> {
  const args = ["log", "--format=" + LOG_FORMAT, "--max-count=" + (options.maxCount + 1), "--skip=" + options.skip, "--no-color"];
  const filters: [string, string | undefined][] = [["--author", options.author], ["--since", options.since], ["--until", options.until], ["--grep", options.grep]];
  for (const [flag, value] of filters) if (value) args.push(flag + "=" + value);
  if (options.range) args.push(git.revision(options.range, "range"));
  args.push("--", ...(options.paths ?? []));
  let output = "";
  try {
    output = await git.run(root, args);
  } catch (failure) {
    if (!(failure instanceof ToolError) || !failure.message.includes(EMPTY_HISTORY)) throw failure;
  }
  const commits = records(output, ["hash", "short", "author", "email", "date", "subject", "refs"]) as unknown as LogEntry[];
  const more = commits.length > options.maxCount;
  return { commits: commits.slice(0, options.maxCount), count: Math.min(commits.length, options.maxCount), next_skip: more ? options.skip + options.maxCount : null };
}

/** Tekst historii: skrót, data, autor, temat i odwołania; ogon wskazuje kolejną stronę. */
function renderLog(data: LogResult): string {
  if (data.commits.length === 0) return "No commits.";
  const lines = data.commits.map((item) => item.short + " " + item.date.slice(0, 16).replace("T", " ") + " " + item.author + ": " + item.subject + (item.refs ? " (" + item.refs + ")" : ""));
  if (data.next_skip !== null) lines.push("…next from skip=" + data.next_skip);
  return lines.join("\n");
}

// --- Numstat i diff ---
/** Statystyki plików z `--numstat`, bez plików chronionych; `-` oznacza plik binarny. */
async function numstat(git: GitRunner, root: string, prefix: string[], suffix: string[]): Promise<FileStat[]> {
  const files: FileStat[] = [];
  for (const line of (await git.run(root, [...prefix, "--numstat", "--no-renames", ...suffix])).split("\n")) {
    const parts = line.split("\t");
    if (parts.length !== 3 || isProtected(join(root, parts[2]!), root, git.settings)) continue;
    const added = parts[0] === "-" ? 0 : Number(parts[0]);
    const removed = parts[1] === "-" ? 0 : Number(parts[1]);
    files.push({ path: parts[2]!, added, removed, binary: parts[0] === "-" });
  }
  return files;
}

/**
 * Diff zmian roboczych, indeksowanych albo między rewizjami. `target` wymaga `base`, `staged` nie
 * łączy się z `target`; pliki chronione są wykluczone pathspec-iem i policzone.
 */
async function diff(git: GitRunner, root: string, options: DiffOptions): Promise<DiffResult> {
  if (options.target && !options.base) throw new ToolError("invalid_argument", "field target requires field base");
  const revisions: string[] = [];
  for (const [name, value] of [["base", options.base], ["target", options.target]] as [string, string | undefined][])
    if (value) revisions.push(await git.commitOf(root, value, name));
  if (options.staged && options.target) throw new ToolError("invalid_argument", "field staged cannot be combined with field target");
  const prefix = ["diff", ...DIFF_FLAGS, ...(options.staged ? ["--cached"] : []), ...revisions];
  const paths = options.paths ?? [];
  const { excluded, hidden } = await git.protectedPathspecs(root, prefix, paths);
  const suffix = ["--", ...paths, ...excluded];
  const files = await numstat(git, root, prefix, suffix);
  const patch = await git.run(root, [...prefix, "--no-renames", options.stat ? "--stat" : "--unified=" + options.context, ...suffix]);
  const mode = options.staged ? "staged" : revisions.length > 0 ? "range" : "worktree";
  return { mode, patch, files, file_count: files.length, ...totals(files), empty: files.length === 0, hidden_by_policy: hidden };
}

/** Zawartość rewizji: metadane, patch (albo stat) i statystyki plików bez plików chronionych. */
async function show(git: GitRunner, root: string, options: ShowOptions): Promise<ShowResult> {
  const revision = await git.commitOf(root, options.rev || "HEAD");
  const flag = options.stat ? "--stat" : "--unified=" + options.context;
  const paths = options.paths ?? [];
  const { excluded, hidden } = await git.protectedPathspecs(root, ["show", ...DIFF_FLAGS, "--format=", revision], paths);
  const suffix = ["--", ...paths, ...excluded];
  const output = await git.run(root, ["show", ...DIFF_FLAGS, "--no-renames", "--format=" + SHOW_FORMAT, flag, revision, ...suffix]);
  const split = output.indexOf(RECORD);
  const meta = split === -1 ? output : output.slice(0, split);
  const patch = split === -1 ? "" : output.slice(split + 1);
  const values = meta.split(FIELD);
  const keys = ["hash", "short", "author", "email", "date", "subject", "body"];
  const fields: Record<string, string> = {};
  keys.forEach((key, index) => {
    fields[key] = values[index] ?? "";
  });
  const files = await numstat(git, root, ["show", "--no-color", "--format=", revision], suffix);
  return {
    hash: fields["hash"]!, short: fields["short"]!, author: fields["author"]!, email: fields["email"]!, date: fields["date"]!,
    subject: fields["subject"]!, body: fields["body"]!.trim(), patch: patch.replace(/^\n+/, ""), files, file_count: files.length,
    ...totals(files), hidden_by_policy: hidden,
  };
}

export { log, renderLog, diff, show, numstat, FIELD, RECORD, LOG_FORMAT, SHOW_FORMAT, DIFF_FLAGS };
export type { LogEntry, LogResult, FileStat, DiffResult, ShowResult, LogOptions, DiffOptions, ShowOptions };
