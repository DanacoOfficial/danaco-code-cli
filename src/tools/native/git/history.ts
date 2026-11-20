// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/history (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzia historii rewizji oraz pokazania
//   pojedynczej rewizji: wykaz rewizji z filtrami (zakres, ścieżki, autor, daty, fragment
//   komunikatu, treść zmiany, śledzenie zmiany nazwy, historia elementu kodu), liczniki
//   grupowane oraz zawartość rewizji z metadanymi, komunikatem i zwięzłą różnicą.
// Zależności: procedura `join` z modułu `node:path`, narzędzia rdzenia oraz moduły
//   `common`, `diff`, `patch` i `runner` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { join } from "node:path";
import { ToolError, defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { COMMON, PATHS, REPO, finish, flag, integer, isQuiet, isVerbose, list, signed, text } from "./common.ts";
import type { Input } from "./common.ts";
import { newSide, saveDiff, singlePath, symbolRange } from "./diff.ts";
import { applyRaw, buildPatch, fileData, rawLines, renderFiles, splitPatch } from "./patch.ts";
import type { PatchFile } from "./patch.ts";
import { DIFF_FLAGS, Git } from "./runner.ts";

/** Pozycja historii: skrót pełny i krótki, autor, adres, data, temat, odwołania oraz liczba plików i liczniki zmian. */
interface LogEntry {
  hash: string;
  short: string;
  author: string;
  email: string;
  date: string;
  subject: string;
  refs: string;
  files: number;
  added: number;
  removed: number;
}

interface Meta {
  hash: string;
  short: string;
  author: string;
  email: string;
  date: string;
  subject: string;
  body: string;
  refs: string;
}

const LOG_FORMAT = "%x1e%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%D";
const SHOW_FORMAT = "%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%b%x1f%D%x1e";
const EMPTY_HISTORY = "does not have any commits yet";
const SIGNATURE = /^(signed-off-by|co-authored-by):/i;
const FILE_LINES_DEFAULT = 200;
const UNKNOWN_REVISION = /bad revision|unknown revision|bad object|ambiguous argument|expected commit type/;

/** Pliki z wierszy `--numstat`; wiersze `--raw` w tym samym wyniku nadają im stan A, D, M albo R. */
function numstatLines(body: string): PatchFile[] {
  const files: PatchFile[] = [];
  for (const line of body.split("\n")) {
    const match = /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(line);
    if (match === null) continue;
    const binary = match[1] === "-";
    files.push({ path: match[3] ?? "", from: "", status: "M", binary, header: [], hunks: [], added: binary ? 0 : Number(match[1]), removed: binary ? 0 : Number(match[2]) });
  }
  return applyRaw(files, rawLines(body));
}

/** Czyta wynik polecenia `git log` w formacie wewnętrznym na wykaz pozycji historii z licznikami plików i wierszy. */
function parseLog(output: string): LogEntry[] {
  return output.split("\x1e").slice(1).map((record) => {
    const cut = record.indexOf("\n");
    const [hash = "", short = "", author = "", email = "", date = "", subject = "", refs = ""] = (cut < 0 ? record : record.slice(0, cut)).split("\x1f");
    const files = cut < 0 ? [] : numstatLines(record.slice(cut + 1));
    return { hash, short, author, email, date, subject, refs, files: files.length, added: files.reduce((sum, file) => sum + file.added, 0), removed: files.reduce((sum, file) => sum + file.removed, 0) };
  });
}

function logLine(entry: LogEntry, input: Input, withStat: boolean): string {
  if (isQuiet(input)) return entry.short + " " + entry.subject;
  const stat = withStat ? " | pliki " + String(entry.files) + " " + signed(entry.added, entry.removed) : "";
  const refs = entry.refs === "" ? "" : " [" + entry.refs + "]";
  if (isVerbose(input)) return entry.hash + " " + entry.date + " " + entry.subject + " (" + entry.author + " <" + entry.email + ">)" + refs + stat;
  return entry.short + " " + entry.date.slice(0, 10) + " " + entry.subject + " (" + entry.author + ")" + refs + stat;
}

function groupKey(entry: LogEntry, mode: string): string {
  if (mode === "author") return entry.author;
  if (mode === "day") return entry.date.slice(0, 10);
  return /^([a-z]+)(\([^)]*\))?!?:/.exec(entry.subject)?.[1] ?? "inne";
}

function groupCounts(entries: LogEntry[], mode: string): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(groupKey(entry, mode), (counts.get(groupKey(entry, mode)) ?? 0) + 1);
  return [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
}

function logFilters(input: Input): string[] {
  const args: string[] = [];
  for (const [field, option] of [["author", "--author="], ["since", "--since="], ["until", "--until="], ["grep", "--grep="], ["regex", "-G"], ["pickaxe", "-S"]] as const) {
    const value = text(input, field);
    if (value !== "") args.push(option + value);
  }
  return args;
}

/** Opcje `git log -L` śledzące historię wierszy elementu strukturalnego; granice pochodzą z pliku w rewizji końcowej zakresu. */
async function symbolTrace(git: Git, root: string, input: Input, paths: readonly string[], range: string): Promise<string[]> {
  const path = singlePath(paths, "symbol");
  if (flag(input, "follow") || flag(input, "stat")) throw new ToolError("invalid_argument", "Pole symbol wyklucza pola follow i stat.");
  const tip = await git.commitOf(root, range.split(/\.{2,3}/).pop() || "HEAD", "range");
  const found = symbolRange(join(root, path), await newSide(git, root, path, false, tip), text(input, "symbol"));
  return ["-s", "-L" + String(found.line) + "," + String(found.endLine) + ":" + path];
}

/**
 * Ścieżki filtru treści (`regex`, `pickaxe`) bez plików ukrytych polityką: filtr działa na treści rewizji, więc bez
 * wyłączenia tych plików wynik zdradzałby, czy podany napis występuje w pliku chronionym.
 */
async function visibleSpecs(git: Git, root: string, input: Input, revisions: readonly string[], specs: readonly string[]): Promise<string[]> {
  if (text(input, "regex") === "" && text(input, "pickaxe") === "") return [...specs];
  const done = await git.exec(root, ["log", "--format=", "--name-only", "-z", "--no-renames", "--extended-regexp", ...logFilters(input), "--end-of-options", ...revisions, "--", ...specs]);
  if (done.code !== 0) return [...specs];
  const hidden = [...new Set(done.stdout.split(/[\0\n]/).filter((path) => path !== "" && git.isHidden(root, path)))];
  if (hidden.length === 0) return [...specs];
  return [...(specs.length === 0 ? [":(top)"] : specs), ...git.excludeSpecs(hidden)];
}

/** Czyta stronę historii; repozytorium bez rewizji daje pusty wykaz. */
async function readLog(git: Git, root: string, input: Input, count: number, skip: number): Promise<LogEntry[]> {
  const paths = git.relativePaths(root, list(input, "paths"));
  const follow = flag(input, "follow");
  if (follow && (paths.length !== 1 || paths[0] === ".")) throw new ToolError("invalid_argument", "Pole follow wymaga dokładnie jednego pliku w polu paths.");
  const range = text(input, "range");
  const args = ["log", "--format=" + LOG_FORMAT, "--extended-regexp", "--max-count=" + String(count), "--skip=" + String(skip), ...logFilters(input)];
  const symbol = text(input, "symbol");
  if (symbol !== "") args.push(...(await symbolTrace(git, root, input, paths, range)));
  else if (flag(input, "stat")) args.push("--numstat");
  if (follow) args.push("--follow");
  const revisions = range === "" ? [] : [git.revision(range, "range")];
  const specs = symbol !== "" ? [] : follow ? paths : await visibleSpecs(git, root, input, revisions, git.specs(paths));
  args.push("--end-of-options", ...revisions, "--", ...specs);
  const done = await git.exec(root, args);
  if (done.code !== 0 && range !== "" && UNKNOWN_REVISION.test(done.stderr)) throw new ToolError("invalid_argument", "Pole range nie wskazuje rewizji: " + range + ".", "Rewizje podaje GitLog bez pola range.");
  if (done.code !== 0 && !done.stderr.includes(EMPTY_HISTORY)) throw new ToolError("git_failed", done.stderr.trim().slice(0, 400));
  return done.code === 0 ? parseLog(done.stdout) : [];
}

async function runLog(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const count = Math.min(integer(input, "max_count", git.settings.logMaxCount), git.settings.logMaxCountMax);
  const skip = integer(input, "skip", 0);
  const withStat = flag(input, "stat");
  const entries = await readLog(git, root, input, count, skip);
  const nextSkip = entries.length === count ? skip + count : null;
  const mode = text(input, "group_by");
  const groups = mode === "" ? null : groupCounts(entries, mode);
  const lines = groups === null ? entries.map((entry) => logLine(entry, input, withStat)) : ["rewizje " + String(entries.length), ...groups.map(([key, total]) => key + " " + String(total))];
  if (entries.length === 0) lines.push("brak rewizji");
  if (nextSkip !== null) lines.push("dalej: skip=" + String(nextSkip));
  return finish(input, lines.join("\n"), { root, count: entries.length, entries, groups: groups === null ? null : Object.fromEntries(groups), next_skip: nextSkip });
}

/**
 * Definicja narzędzia GitLog, które zwraca historię rewizji w wierszach „skrót data temat (autor)”
 * z filtrami zakresu, ścieżek, autora, dat, fragmentu komunikatu i treści zmiany, ze śledzeniem
 * zmian nazwy pliku oraz historią pojedynczego elementu kodu. Narzędzie jest tylko do odczytu;
 * błędy repozytorium i niepoprawne argumenty są zgłaszane jako `ToolError`.
 */
const gitLog = defineTool<Input>({
  name: "GitLog",
  description:
    "Zwraca historię rewizji w wierszach „skrót data temat (autor)” z filtrami: zakres, ścieżki, autor, daty, fragment komunikatu, treść zmiany (pickaxe, regex), śledzenie zmian nazwy pliku i historia jednego elementu kodu (symbol). Pole stat dodaje liczbę plików i wierszy każdej rewizji, group_by zwraca liczniki zamiast listy; max_count i skip stronicują wynik. Treść zmian pokazują GitShow i GitDiff.",
  sideEffects: "read",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      ...REPO,
      ...PATHS,
      range: { type: "string", description: "Rewizja lub zakres (a..b). Domyślnie HEAD." },
      author: { type: "string", description: "Filtr autora (wyrażenie regularne). Domyślnie brak." },
      since: { type: "string", description: "Rewizje od daty (2026-11-01, „2 weeks ago”). Domyślnie brak." },
      until: { type: "string", description: "Rewizje do daty. Domyślnie brak." },
      grep: { type: "string", description: "Filtr komunikatu (wyrażenie regularne). Domyślnie brak." },
      pickaxe: { type: "string", description: "Rewizje zmieniające liczbę wystąpień podanego napisu w treści plików. Domyślnie brak." },
      regex: { type: "string", description: "Rewizje, których zmienione wiersze pasują do wyrażenia regularnego. Domyślnie brak." },
      follow: { type: "boolean", description: "Śledzi historię jednego pliku przez zmiany nazwy. Domyślnie false." },
      symbol: { type: "string", description: "Nazwa albo ścieżka elementu (funkcja, klasa, klucz): historia rewizji zmieniających jego wiersze; wymaga jednego pliku w paths, wyklucza follow i stat. Domyślnie brak." },
      stat: { type: "boolean", description: "Dodaje liczbę plików i wierszy każdej rewizji. Domyślnie false." },
      group_by: { type: "string", enum: ["type", "author", "day"], description: "Liczniki zamiast listy: type (typ Conventional Commits), author albo day. Domyślnie brak." },
      max_count: { type: "integer", minimum: 1, maximum: 500, description: "Liczba rewizji. Domyślnie 30." },
      skip: { type: "integer", minimum: 0, maximum: 1000000, description: "Liczba pomijanych rewizji (strona). Domyślnie 0." },
      ...COMMON,
    },
    additionalProperties: false,
  },
  run: runLog,
});

function parseMeta(head: string): Meta {
  const [hash = "", short = "", author = "", email = "", date = "", subject = "", body = "", refs = ""] = head.split("\x1f");
  return { hash, short, author, email, date, subject, body: body.trim(), refs: refs.trim() };
}

function metaLines(meta: Meta, input: Input): string[] {
  const refs = meta.refs === "" ? "" : " [" + meta.refs + "]";
  const first = isVerbose(input) ? meta.hash + " " + meta.date + " " + meta.author + " <" + meta.email + ">" + refs : meta.short + " " + meta.date.slice(0, 10) + " " + meta.author + refs;
  if (isQuiet(input)) return [first, meta.subject];
  const body = meta.body.split("\n").filter((line) => isVerbose(input) || !SIGNATURE.test(line)).join("\n").trim();
  return body === "" ? [first, meta.subject] : [first, meta.subject, body];
}

/** Błąd polecenia `git show`: nazwa nieznana i obiekt inny niż rewizja to błąd pola `rev`, pozostałe to błąd git. */
function showFailure(rev: string, stderr: string): ToolError {
  if (UNKNOWN_REVISION.test(stderr)) return new ToolError("invalid_argument", "Pole rev nie wskazuje rewizji: " + JSON.stringify(rev) + ".");
  return new ToolError("git_failed", stderr.trim().slice(0, 400));
}

async function showRevision(git: Git, root: string, rev: string, paths: string[], input: Input, suffix: string): Promise<{ body: string; data: Record<string, unknown> }> {
  const statOnly = flag(input, "stat");
  const shape = statOnly ? ["--raw", "--numstat"] : ["-U" + String(integer(input, "context", 3))];
  const done = await git.exec(root, ["show", ...DIFF_FLAGS, "-M", "--format=" + SHOW_FORMAT, ...shape, "--end-of-options", git.revision(rev) + "^{commit}", "--", ...git.specs(paths)]);
  if (done.code !== 0) throw showFailure(rev, done.stderr);
  const output = done.stdout;
  const cut = output.indexOf("\x1e");
  const meta = parseMeta(output.slice(0, Math.max(cut, 0)));
  const all = statOnly ? numstatLines(output.slice(cut + 1)) : splitPatch(output.slice(cut + 1).replace(/^\n+/, ""));
  const files = all.filter((file) => !git.isHidden(root, file.path) && (file.from === "" || !git.isHidden(root, file.from)));
  const hidden = all.length - files.length;
  const diffPath = statOnly ? "" : saveDiff(git.context, files.map((file) => buildPatch(file, file.hunks)).join(""), suffix);
  const body = [...metaLines(meta, input), renderFiles(files, { statOnly, hidden, quiet: isQuiet(input) })].join("\n");
  return { body, data: { ...meta, files: files.map(fileData), hidden_by_policy: hidden, diff_path: diffPath } };
}

async function showFile(git: Git, root: string, rev: string, input: Input): Promise<ToolResult> {
  const commit = await git.commitOf(root, rev);
  const [path = ""] = git.relativePaths(root, [text(input, "file")]);
  if (git.isHidden(root, path)) throw new ToolError("permission", "Plik jest chroniony polityką: " + path + ".");
  const content = await git.run(root, ["cat-file", "blob", commit + ":" + path]);
  const lines = content.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const offset = Math.max(integer(input, "offset", 1), 1);
  const limit = integer(input, "limit", FILE_LINES_DEFAULT);
  if (offset > Math.max(lines.length, 1)) throw new ToolError("invalid_argument", "Pole offset=" + String(offset) + " wykracza poza plik " + path + " (wierszy: " + String(lines.length) + ").");
  const shown = lines.slice(offset - 1, offset - 1 + limit);
  const last = offset + shown.length - 1;
  const header = path + "@" + commit.slice(0, 7) + " wiersze " + String(offset) + "–" + String(last) + " z " + String(lines.length);
  return finish(input, [header, ...shown.map((line, index) => String(offset + index) + "\t" + line)].join("\n"), { root, rev: commit, path, lines: lines.length, offset, shown: shown.length, next_offset: last < lines.length ? last + 1 : null });
}

async function runShow(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const revs = list(input, "revs");
  const targets = revs.length > 0 ? revs : [text(input, "rev") || "HEAD"];
  if (text(input, "file") !== "") return showFile(git, root, targets[0] ?? "HEAD", input);
  const paths = git.relativePaths(root, list(input, "paths"));
  const sections: string[] = [];
  const revisions: Array<Record<string, unknown>> = [];
  for (const [index, rev] of targets.entries()) {
    const shown = await showRevision(git, root, rev, paths, input, targets.length > 1 ? "-" + String(index + 1) : "");
    sections.push(shown.body);
    revisions.push(shown.data);
  }
  const first = revisions[0];
  return finish(input, sections.join("\n\n"), targets.length > 1 || first === undefined ? { root, revisions } : { root, ...first });
}

/**
 * Definicja narzędzia GitShow, które zwraca zawartość rewizji: metadane, treść komunikatu i
 * zwięzłą różnicę, a na żądanie kilka rewizji jednym wywołaniem, treść pliku w rewizji z zakresem
 * wierszy albo samo zestawienie zmian. Pliki chronione polityką są pomijane. Narzędzie jest tylko
 * do odczytu; błędy repozytorium i niepoprawne argumenty są zgłaszane jako `ToolError`.
 */
const gitShow = defineTool<Input>({
  name: "GitShow",
  description:
    "Zwraca zawartość rewizji: metadane w dwóch wierszach, treść komunikatu i zwięzłą różnicę (zestawienie plików, fragmenty bez nagłówków git; pliki chronione polityką pomijane). Pole revs pokazuje kilka rewizji jednym wywołaniem, file zwraca treść pliku w rewizji z zakresem wierszy, stat samo zestawienie. Wykaz wielu rewizji daje GitLog, zmiany niezatwierdzone GitDiff.",
  sideEffects: "read",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      ...REPO,
      ...PATHS,
      rev: { type: "string", description: "Rewizja do pokazania. Domyślnie HEAD." },
      revs: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20, description: "Kilka rewizji pokazywanych jednym wywołaniem; zastępuje rev. Domyślnie brak." },
      file: { type: "string", description: "Plik, którego treść w rewizji ma być zwrócona zamiast różnicy. Domyślnie brak." },
      offset: { type: "integer", minimum: 1, description: "Numer pierwszego wiersza treści pliku (z polem file). Domyślnie 1." },
      limit: { type: "integer", minimum: 1, maximum: 5000, description: "Liczba wierszy treści pliku (z polem file). Domyślnie 200." },
      stat: { type: "boolean", description: "Tylko zestawienie zmian zamiast fragmentów. Domyślnie false." },
      context: { type: "integer", minimum: 0, maximum: 200, description: "Liczba wierszy kontekstu. Domyślnie 3." },
      ...COMMON,
    },
    additionalProperties: false,
  },
  run: runShow,
});

export { gitLog, gitShow, parseLog, numstatLines };
export type { LogEntry };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
