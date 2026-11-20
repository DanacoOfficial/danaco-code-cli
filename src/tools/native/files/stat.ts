// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/stat (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie odczytu metadanych wielu ścieżek bez wczytywania
//   ich treści. Wyznacza istnienie, typ, rozmiar, znacznik modyfikacji, prawa dostępu, konto
//   i grupę pliku, skrót sha256, stan w repozytorium kontroli wersji oraz parametry treści
//   (liczba wierszy, kodowanie, znak końca wiersza, liczba symboli), z obsługą wzorców glob
//   oraz porównaniem znanych skrótów.
// Zależności: moduły `node:crypto`, `node:fs`, `node:fs/promises` i `node:path`, funkcje
//   definicji narzędzia i typy z sektora rdzenia narzędzi, funkcje przetwarzania tekstu
//   z programu bezpieczeństwa oraz moduły `common`, `settings` i `walk` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { lstat, readFile, readlink } from "node:fs/promises";
import { dirname, posix, relative, resolve } from "node:path";
import { authorizeRemoteRead, defineTool } from "../core/index.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { decodeText, outline, sha256 } from "../safety/index.ts";
import { SHARED_PROPERTIES, commonDirectory, finishResult, flagOf, formatSize, formatTime, invalid, isRemote, listOf, plural, textOf } from "./common.ts";
import type { Input } from "./common.ts";
import { readFilesSettings } from "./settings.ts";
import type { FilesSettings } from "./settings.ts";
import { GLOB_CHARS, blockedNames, gitRoot, hasHiddenSegment, listTree, listTreeRemote, splitPattern } from "./walk.ts";

/** Metadane jednej ścieżki; `values` niesie wartości kolumn w postaci tekstu wyniku. */
interface PathInfo {
  path: string;
  state: "ok" | "missing" | "protected" | "same";
  size: number;
  values: Record<string, string>;
  sha256?: string;
}

const COLUMN_NAMES: readonly string[] = ["exists", "type", "size", "mtime", "mode", "account", "symlink", "sha256", "lines", "encoding", "eol", "protected", "git", "symbols"];
const DEFAULT_COLUMNS: readonly string[] = ["type", "size", "mtime"];
const CONTENT_COLUMNS: readonly string[] = ["lines", "encoding", "eol", "symbols"];
const SYMBOL_KINDS: readonly string[] = ["function", "method", "class", "type"];

let accountNames: { users: Map<number, string>; groups: Map<number, string> } | null = null;

function idNames(file: string): Map<number, string> {
  const names = new Map<number, string>();
  try {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const parts = line.split(":");
      if (parts.length >= 3 && /^\d+$/.test(parts[2] ?? "")) names.set(Number(parts[2]), parts[0] ?? "");
    }
  } catch {
    return names;
  }
  return names;
}

function accountOf(stats: Stats): string {
  accountNames ??= { users: idNames("/etc/passwd"), groups: idNames("/etc/group") };
  return (accountNames.users.get(stats.uid) ?? String(stats.uid)) + ":" + (accountNames.groups.get(stats.gid) ?? String(stats.gid));
}

function typeName(stats: Stats): string {
  if (stats.isSymbolicLink()) return "link";
  if (stats.isDirectory()) return "dir";
  return stats.isFile() ? "file" : "other";
}

function eolOf(text: string): string {
  const crlf = text.split("\r\n").length - 1;
  const lf = text.split("\n").length - 1 - crlf;
  if (crlf === 0) return lf === 0 ? "none" : "LF";
  return lf === 0 ? "CRLF" : "mixed";
}

function streamHash(path: string): Promise<string> {
  return new Promise((done, fail) => {
    const hash = createHash("sha256");
    createReadStream(path).on("data", (chunk) => hash.update(chunk)).on("error", fail).on("end", () => done(hash.digest("hex")));
  });
}

/** Wartości kolumn wymagających treści pliku: skrót, liczba wierszy, kodowanie, EOL i liczba symboli. */
async function contentValues(info: PathInfo, stats: Stats, columns: readonly string[], settings: FilesSettings): Promise<void> {
  const needsText = columns.some((column) => CONTENT_COLUMNS.includes(column));
  if (!stats.isFile() || (!needsText && !columns.includes("sha256"))) return;
  if (!needsText || stats.size > settings.readMaxBytes) {
    if (columns.includes("sha256")) info.sha256 = await streamHash(info.path);
    return;
  }
  const data = await readFile(info.path);
  if (columns.includes("sha256")) info.sha256 = sha256(data);
  textColumns(info, decodeText(data), columns);
}

/** Kolumny wyliczane z treści tekstowej: kodowanie, liczba wierszy, EOL i liczba symboli; `null` oznacza treść binarną. */
function textColumns(info: PathInfo, text: string | null, columns: readonly string[]): void {
  info.values["encoding"] = text === null ? "binary" : "utf-8";
  if (text === null) return;
  info.values["lines"] = String(text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));
  info.values["eol"] = eolOf(text);
  if (columns.includes("symbols")) info.values["symbols"] = String(outline(info.path, text).filter((element) => SYMBOL_KINDS.includes(element.kind)).length);
}

/** Nazwa typu wpisu według opisu programu `stat` na celu zdalnym. */
function remoteTypeName(kind: string): string {
  if (kind === "symbolic link") return "link";
  if (kind === "directory") return "dir";
  return kind.startsWith("regular") ? "file" : "other";
}

/** Wartości kolumn wymagających treści pliku na celu zdalnym: skrót programem `sha256sum`, reszta z treści odczytanej transportem. */
async function contentValuesRemote(context: ToolContext, info: PathInfo, size: number, columns: readonly string[], settings: FilesSettings): Promise<void> {
  const needsText = columns.some((column) => CONTENT_COLUMNS.includes(column));
  if (!needsText && !columns.includes("sha256")) return;
  if (!needsText || size > settings.readMaxBytes) {
    if (!columns.includes("sha256")) return;
    const outcome = await context.spawn({ argv: ["sha256sum", "--", info.path], timeoutMs: settings.programTimeoutS * 1000 });
    if (outcome.exitCode === 0) info.sha256 = outcome.stdout.trim().split(/\s+/)[0] ?? "";
    return;
  }
  const raw = await context.transport.fs.readFile(info.path).catch(() => null);
  if (raw === null) return;
  if (columns.includes("sha256")) info.sha256 = sha256(Buffer.from(raw, "utf8"));
  textColumns(info, raw.includes("\uFFFD") ? null : raw, columns);
}

/** Metadane jednej ścieżki celu zdalnego: jedno wywołanie `stat` na celu, treść przez transport. */
async function describeRemotePath(context: ToolContext, raw: string, columns: readonly string[], settings: FilesSettings, known: Input): Promise<PathInfo> {
  const path = posix.resolve(context.cwd, raw);
  const info: PathInfo = { path, state: "ok", size: 0, values: {} };
  if (context.guard.isProtected(path, context.cwd)) return { ...info, state: "protected" };
  const probe = await context.spawn({ argv: ["stat", "-c", "%F|%s|%Y|%a|%U:%G", "--", path], env: { LC_ALL: "C" }, timeoutMs: settings.programTimeoutS * 1000 });
  if (probe.exitCode !== 0) return { ...info, state: "missing" };
  const [kind = "", size = "0", mtime = "0", mode = "0", account = "-"] = probe.stdout.trim().split("|");
  const type = remoteTypeName(kind);
  info.size = type === "file" ? Number(size) || 0 : 0;
  info.values = { exists: "yes", type, size, mtime: formatTime((Number(mtime) || 0) * 1000), mode: mode.padStart(3, "0"), account, protected: "no" };
  if (columns.includes("symlink")) {
    const link = type === "link" ? await context.spawn({ argv: ["readlink", "--", path], timeoutMs: settings.programTimeoutS * 1000 }) : null;
    info.values["symlink"] = link === null ? "-" : link.exitCode === 0 ? link.stdout.trim() : "?";
  }
  const expected = textOf(known, raw) ?? textOf(known, path);
  if (type === "file") await contentValuesRemote(context, info, Number(size) || 0, expected === undefined ? columns : [...columns, "sha256"], settings);
  if (info.sha256 !== undefined) info.values["sha256"] = info.sha256.slice(0, 12);
  if (expected !== undefined && info.sha256?.startsWith(expected.toLowerCase()) === true) info.state = "same";
  return info;
}

async function describePath(context: ToolContext, raw: string, columns: readonly string[], settings: FilesSettings, known: Input): Promise<PathInfo> {
  if (isRemote(context)) return describeRemotePath(context, raw, columns, settings, known);
  const path = resolve(context.cwd, raw);
  const info: PathInfo = { path, state: "ok", size: 0, values: {} };
  if (context.guard.isProtected(path, context.cwd)) return { ...info, state: "protected" };
  let stats: Stats;
  try {
    stats = await lstat(path);
  } catch {
    return { ...info, state: "missing" };
  }
  info.size = stats.isFile() ? stats.size : 0;
  info.values = { exists: "yes", type: typeName(stats), size: String(stats.size), mtime: formatTime(stats.mtimeMs), mode: (stats.mode & 0o7777).toString(8).padStart(3, "0"), account: accountOf(stats), protected: "no" };
  if (columns.includes("symlink")) info.values["symlink"] = stats.isSymbolicLink() ? await readlink(path).catch(() => "?") : "-";
  const expected = textOf(known, raw) ?? textOf(known, path);
  await contentValues(info, stats, expected === undefined ? columns : [...columns, "sha256"], settings);
  if (info.sha256 !== undefined) info.values["sha256"] = info.sha256.slice(0, 12);
  if (expected !== undefined && info.sha256?.startsWith(expected.toLowerCase()) === true) info.state = "same";
  return info;
}

function statusOf(code: string): string {
  if (code === "??") return "untracked";
  return code === "!!" ? "ignored" : "modified";
}

/** Korzeń repozytorium git obejmującego ścieżkę: lokalnie przez wykaz katalogów, na celu zdalnym poleceniem git; `null`, gdy brak repozytorium. */
async function repositoryRoot(context: ToolContext, path: string, timeoutMs: number): Promise<string | null> {
  if (!isRemote(context)) return gitRoot(dirname(path));
  const outcome = await context.spawn({ argv: ["git", "-C", posix.dirname(path), "rev-parse", "--show-toplevel"], env: { LC_ALL: "C" }, timeoutMs });
  const root = outcome.stdout.trim();
  return outcome.exitCode === 0 && root !== "" ? root : null;
}

/** Stan plików w repozytorium git z jednego wywołania `git status` na repozytorium. */
async function gitStates(context: ToolContext, infos: readonly PathInfo[], timeoutMs: number): Promise<void> {
  const byRoot = new Map<string, PathInfo[]>();
  for (const info of infos) {
    const root = info.state === "ok" || info.state === "same" ? await repositoryRoot(context, info.path, timeoutMs) : null;
    if (root === null) info.values["git"] = "-";
    else byRoot.set(root, [...(byRoot.get(root) ?? []), info]);
  }
  for (const [root, members] of byRoot) {
    const outcome = await context.spawn({ argv: ["git", "-C", root, "status", "--porcelain=v1", "-z", "--ignored", "--", ...members.map((info) => info.path)], timeoutMs, env: { LC_ALL: "C" } });
    const entries = outcome.exitCode === 0 ? outcome.stdout.split("\0").filter((entry) => entry.length > 3) : [];
    for (const info of members) {
      const rel = isRemote(context) ? posix.relative(root, info.path) : relative(root, info.path);
      const hit = entries.find((entry) => {
        const target = entry.slice(3).replace(/\/$/, "");
        return target === rel || target.startsWith(rel + "/") || rel.startsWith(target + "/");
      });
      info.values["git"] = outcome.exitCode !== 0 ? "-" : hit === undefined ? "clean" : statusOf(hit.slice(0, 2));
    }
  }
}

/** Rozwija wzorce glob w `paths` do ścieżek; ścieżka bez symboli wieloznacznych przechodzi bez zmian. */
async function expandPaths(context: ToolContext, raw: readonly string[], settings: FilesSettings): Promise<{ paths: string[]; truncated: boolean }> {
  const paths: string[] = [];
  let truncated = false;
  for (const item of raw) {
    if (!GLOB_CHARS.test(item)) {
      paths.push(item);
      continue;
    }
    const split = splitPattern(item, context.cwd);
    const glob = new Bun.Glob(split.pattern);
    const remote = isRemote(context);
    const listOptions = { root: split.root, includeHidden: hasHiddenSegment(split.pattern), maxDepth: 0, blockedNames: blockedNames(["vcs", "deps"]), excluded: () => false, maxEntries: settings.searchMaxEntries };
    const listing = await (remote ? listTreeRemote(context, listOptions) : listTree(context, listOptions));
    const matched = listing.candidates.filter((candidate) => glob.match(candidate.rel)).map((candidate) => (remote ? posix.resolve(split.root, candidate.rel) : resolve(split.root, candidate.rel))).sort();
    paths.push(...matched);
    truncated ||= listing.truncated;
  }
  const unique = [...new Set(paths)];
  return { paths: unique.slice(0, settings.statMaxPaths), truncated: truncated || unique.length > settings.statMaxPaths };
}

function rowOf(info: PathInfo, label: string, columns: readonly string[]): string {
  if (info.state === "missing" || info.state === "protected") return label + "\t" + (columns.includes("exists") && info.state === "missing" ? "no" : info.state);
  return [label, ...(info.state === "same" ? ["="] : []), ...columns.map((column) => info.values[column] ?? "-")].join("\t");
}

function columnsOf(input: Input): string[] {
  const columns = listOf(input, "columns");
  const unknown = columns.filter((column) => !COLUMN_NAMES.includes(column));
  if (unknown.length > 0) throw invalid("Nieznane kolumny: " + unknown.join(", ") + ".", "Dozwolone: " + COLUMN_NAMES.join(", ") + ".");
  const chosen = columns.length === 0 ? [...DEFAULT_COLUMNS] : columns;
  return flagOf(input, "hash", false) && !chosen.includes("sha256") ? [...chosen, "sha256"] : chosen;
}

/**
 * Realizuje wywołanie narzędzia metadanych: rozwija wzorce ścieżek, opisuje każdą ścieżkę wybranymi
 * kolumnami, opcjonalnie ustala stan w repozytorium kontroli wersji i składa wynik tekstowy oraz
 * strukturalny.
 *
 * @param input Wartości wejściowe wywołania narzędzia (ścieżki, kolumny, znane skróty, parametry wspólne).
 * @param context Kontekst wywołania narzędzia dostarczający kontrolę dostępu, katalog roboczy,
 *   zmienne środowiskowe oraz uruchamianie procesów pomocniczych.
 * @returns Obietnica rozwiązywana wynikiem narzędzia z tekstem i danymi strukturalnymi metadanych.
 */
async function run(input: Input, context: ToolContext): Promise<ToolResult> {
  await authorizeRemoteRead(context, input);
  const settings = readFilesSettings(context.env);
  const columns = columnsOf(input);
  const expanded = await expandPaths(context, listOf(input, "paths"), settings);
  if (expanded.paths.length === 0) return finishResult(input, "brak ścieżek pasujących do wzorców", { paths: [] });
  const known = (typeof input["known"] === "object" && input["known"] !== null ? input["known"] : {}) as Input;
  const infos = await Promise.all(expanded.paths.map((path) => describePath(context, path, columns, settings, known)));
  if (columns.includes("git")) await gitStates(context, infos, settings.programTimeoutS * 1000);
  const data = { paths: infos.map((info) => ({ path: info.path, state: info.state, ...info.values, ...(info.sha256 === undefined ? {} : { sha256: info.sha256 }) })) };
  const first = infos[0] as PathInfo;
  if (infos.length === 1) return finishResult(input, rowOf(first, first.path, columns), data);
  const prefix = commonDirectory(infos.map((info) => info.path));
  const missing = infos.filter((info) => info.state === "missing").length;
  const guarded = infos.filter((info) => info.state === "protected").length;
  const size = infos.reduce((sum, info) => sum + info.size, 0);
  const head = (prefix === "" ? "" : prefix + " · ") + plural(infos.length, "ścieżka", "ścieżki", "ścieżek") + ", " + formatSize(size) + (missing > 0 ? ", brak: " + String(missing) : "") + (guarded > 0 ? ", chronione: " + String(guarded) : "") + (expanded.truncated ? ", ucięto do limitu " + String(settings.statMaxPaths) : "") + " · " + columns.join(" ");
  return finishResult(input, [head, ...infos.map((info) => rowOf(info, info.path.slice(prefix.length), columns))].join("\n"), data);
}

/** Definicja narzędzia `Stat` udostępniającego metadane wielu ścieżek bez wczytywania ich treści. */
const stat: ToolDefinition = defineTool<Input>({
  name: "Stat",
  title: "Metadane ścieżek",
  description:
    "Zwraca metadane wielu ścieżek bez czytania treści: istnienie, typ, rozmiar, czas zmiany, sha256, stan git. Wiersz wyniku: ścieżka, tabulator, wartości kolumn rozdzielone tabulatorem; dla wielu ścieżek pierwszy wiersz podaje wspólny katalog, liczbę ścieżek, sumę rozmiarów, liczbę brakujących i chronionych oraz nazwy kolumn.\n" +
    "- paths przyjmuje także wzorce glob (src/**/*.ts); ścieżka nieistniejąca ma w wierszu missing, chroniona ma protected i żadnych metadanych.\n" +
    "- Kolumna git podaje stan pliku (clean, modified, untracked, ignored), symbols liczbę funkcji, metod, klas i typów — ocena pliku przed odczytem.\n" +
    "- known porównuje skróty: plik zgodny ma w wierszu znak =. Treść pliku zwraca Read.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  inputSchema: {
    type: "object",
    properties: {
      paths: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1, maxItems: 200, description: "Ścieżki albo wzorce glob do sprawdzenia; najwyżej 200. Domyślnie brak (wymagany)." },
      columns: { type: "array", items: { type: "string", enum: [...COLUMN_NAMES] }, maxItems: 14, description: "Kolumny: exists, type, size, mtime, mode, account, symlink, sha256, lines, encoding, eol, protected, git, symbols. Domyślnie type, size, mtime." },
      hash: { type: "boolean", description: "Dodaje sha256 plików (12 znaków w tekście, pełny w danych strukturalnych). Domyślnie false." },
      known: { type: "object", description: "Znane sha256 {ścieżka: początek sha256}; plik zgodny ma w wierszu =. Domyślnie brak." },
      ...SHARED_PROPERTIES,
    },
    required: ["paths"],
    additionalProperties: false,
  },
  run,
});

export { stat };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
