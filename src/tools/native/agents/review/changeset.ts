// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: changeset (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wyznacza zbiór zmian worktree agenta względem drzewa głównego,
//   rozstrzyga sposób przeniesienia każdego pliku z uwzględnieniem scalenia trójstronnego,
//   polityki konfliktów i zakresu zapisu, oraz liczy różnice wierszy, nie zapisując niczego.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, klasa błędu i typ kontekstu
//   rdzenia narzędzi natywnych, funkcje modułu bezpieczeństwa, operacje git z modułu `gitops`
//   oraz odczyt ustawień z modułu `services`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import { decodeText, diffStat, sha256 } from "../../safety/index.ts";
import { git, hashPaths, isRegularFile, outputBytes, revision, splitZero, treeBlobs } from "./gitops.ts";
import { agentsSetting } from "./services.ts";

/** Typ dotyczy: polityka rozstrzygania konfliktów scalania: zatrzymanie, pominięcie pliku albo przyjęcie wersji worktree. */
type ConflictPolicy = "stop" | "skip" | "theirs";

/** Typ dotyczy: żądanie wyznaczenia zbioru zmian: katalogi worktree i drzewa głównego, zakres zapisu, filtr plików i polityka konfliktów. */
interface MergeRequest {
  worktree: string;
  main: string;
  /** Ścieżki zakresu zapisu względem korzenia repozytorium; pusta lista wyłącza kontrolę zakresu. */
  scope: readonly string[];
  committedOnly: boolean;
  filter: readonly string[];
  onConflict: ConflictPolicy;
}

/** Typ dotyczy: pozycja zbioru zmian opisująca jeden plik: ścieżkę, rodzaj zmiany, sposób rozstrzygnięcia, treść docelową i liczby zmienionych wierszy. */
interface FileEntry {
  path: string;
  action: "add" | "modify" | "delete";
  resolution: "take" | "merge" | "conflict" | "skip";
  note: string;
  inScope: boolean;
  /** Wersja worktree zastępuje rozbieżną wersję drzewa głównego. */
  overwrite: boolean;
  content: Uint8Array | null;
  mode: number | null;
  added: number;
  removed: number;
}

/** Typ dotyczy: zbiór zmian worktree względem drzewa głównego: rewizja wspólna, rewizja worktree, pozycje plików oraz liczniki stanu. */
interface ChangeSet {
  base: string;
  worktreeHead: string;
  entries: FileEntry[];
  identical: number;
  uncommitted: number;
  digest: string;
}

interface BlobIds {
  base: string | null;
  ours: string | null;
  theirs: string | null;
}

const FILES_MAX_DEFAULT = 500;
const STAT_CHARS_MAX = 400_000;

/**
 * Ocenia, czy ścieżka leży pod którymkolwiek z podanych przedrostków katalogów.
 *
 * @param path Badana ścieżka pliku.
 * @param prefixes Przedrostki katalogów; przedrostek pusty obejmuje każdą ścieżkę.
 * @returns Wartość prawda, gdy ścieżka leży pod którymś z przedrostków; w przeciwnym razie wartość fałsz.
 */
function underPrefix(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => prefix === "" || path === prefix || path.startsWith(prefix + "/"));
}

/** Pliki różniące worktree od rewizji wspólnej: śledzone z różnicy oraz nieśledzone, gdy przenoszony jest stan roboczy. */
async function changedNames(context: ToolContext, request: MergeRequest, base: string): Promise<string[]> {
  const range = request.committedOnly ? [base, "HEAD"] : [base];
  const tokens = splitZero((await git(context, request.worktree, ["diff", "--name-status", "-z", "--no-renames", ...range])).stdout);
  const names = tokens.filter((_token, index) => index % 2 === 1);
  if (!request.committedOnly) names.push(...splitZero((await git(context, request.worktree, ["ls-files", "-z", "--others", "--exclude-standard"])).stdout));
  const unique = [...new Set(names)].sort();
  return request.filter.length === 0 ? unique : unique.filter((path) => underPrefix(path, request.filter));
}

async function showBlob(context: ToolContext, directory: string, commit: string, path: string): Promise<{ bytes: Uint8Array; file: string }> {
  const outcome = await git(context, directory, ["show", commit + ":" + path]);
  return { bytes: outputBytes(outcome), file: outcome.stdoutPath };
}

function lineStats(before: Uint8Array | null, after: Uint8Array | null): { added: number; removed: number } {
  const left = before === null ? "" : decodeText(before);
  const right = after === null ? "" : decodeText(after);
  if (left === null || right === null || left.length + right.length > STAT_CHARS_MAX) return { added: 0, removed: 0 };
  const stat = diffStat(left, right);
  return { added: stat.added, removed: stat.removed };
}

function fileMode(path: string): number | null {
  return existsSync(path) ? statSync(path).mode & 0o777 : null;
}

function irregular(path: string): boolean {
  return existsSync(path) && !lstatSync(path).isFile();
}

interface Sides {
  ours: Uint8Array | null;
  theirs: Uint8Array | null;
  theirsFile: string;
}

async function loadSides(context: ToolContext, request: MergeRequest, set: { worktreeHead: string }, path: string, ids: BlobIds): Promise<Sides> {
  const ours = ids.ours === null ? null : new Uint8Array(readFileSync(join(request.main, path)));
  if (ids.theirs === null) return { ours, theirs: null, theirsFile: "" };
  if (!request.committedOnly) return { ours, theirs: new Uint8Array(readFileSync(join(request.worktree, path))), theirsFile: join(request.worktree, path) };
  const shown = await showBlob(context, request.worktree, set.worktreeHead, path);
  return { ours, theirs: shown.bytes, theirsFile: shown.file };
}

/** Scalenie trójstronne jednego pliku tekstowego programem `git merge-file`; liczba dodatnia oznacza kolidujące fragmenty. */
async function threeWay(context: ToolContext, request: MergeRequest, base: string, path: string, sides: Sides): Promise<{ merged: Uint8Array | null; conflicts: number }> {
  const baseBlob = await showBlob(context, request.main, base, path);
  const outcome = await git(context, request.main, ["merge-file", "-p", join(request.main, path), baseBlob.file, sides.theirsFile], { tolerate: (code) => code > 0 && code < 128 });
  return outcome.exitCode === 0 ? { merged: outputBytes(outcome), conflicts: 0 } : { merged: null, conflicts: outcome.exitCode ?? 1 };
}

async function divergence(context: ToolContext, request: MergeRequest, base: string, path: string, ids: BlobIds, sides: Sides): Promise<{ merged: Uint8Array | null; reason: string }> {
  if (ids.theirs === null) return { merged: null, reason: "usunięty w worktree, zmieniony w drzewie głównym" };
  if (ids.ours === null) return { merged: null, reason: "usunięty w drzewie głównym, zmieniony w worktree" };
  if (ids.base === null) return { merged: null, reason: "dodany po obu stronach z różną treścią" };
  if (decodeText(sides.ours as Uint8Array) === null || decodeText(sides.theirs as Uint8Array) === null) return { merged: null, reason: "plik binarny zmieniony po obu stronach" };
  const outcome = await threeWay(context, request, base, path, sides);
  return { merged: outcome.merged, reason: outcome.merged === null ? "kolidujące fragmenty: " + String(outcome.conflicts) : "" };
}

function entryOf(request: MergeRequest, path: string, ids: BlobIds, sides: Sides, patch: Pick<FileEntry, "resolution" | "note" | "overwrite" | "content">): FileEntry {
  const action = ids.theirs === null ? "delete" : ids.ours === null ? "add" : "modify";
  const written = patch.resolution === "take" || patch.resolution === "merge";
  const stats = written ? lineStats(sides.ours, patch.content) : { added: 0, removed: 0 };
  const mode = request.committedOnly || patch.content === null ? null : fileMode(join(request.worktree, path));
  return { path, action, inScope: request.scope.length === 0 || underPrefix(path, request.scope), mode, ...stats, ...patch };
}

/** Wyznacza sposób przeniesienia jednego pliku; `null` oznacza treść już zgodną z drzewem głównym. */
async function classify(context: ToolContext, request: MergeRequest, set: { base: string; worktreeHead: string }, path: string, ids: BlobIds): Promise<FileEntry | null> {
  const empty: Sides = { ours: null, theirs: null, theirsFile: "" };
  if (irregular(join(request.main, path)) || (!request.committedOnly && irregular(join(request.worktree, path))))
    return entryOf(request, path, ids, empty, { resolution: "skip", note: "nie jest zwykłym plikiem", overwrite: false, content: null });
  if (ids.ours === ids.theirs) return null;
  const sides = await loadSides(context, request, set, path, ids);
  if (ids.ours === ids.base) return entryOf(request, path, ids, sides, { resolution: "take", note: "", overwrite: false, content: sides.theirs });
  const outcome = await divergence(context, request, set.base, path, ids, sides);
  if (outcome.merged !== null) return entryOf(request, path, ids, sides, { resolution: "merge", note: "scalenie trójstronne", overwrite: false, content: outcome.merged });
  if (request.onConflict === "theirs") return entryOf(request, path, ids, sides, { resolution: "take", note: "nadpisuje zmianę drzewa głównego (" + outcome.reason + ")", overwrite: true, content: sides.theirs });
  return entryOf(request, path, ids, sides, { resolution: request.onConflict === "skip" ? "skip" : "conflict", note: outcome.reason, overwrite: false, content: null });
}

function digestOf(base: string, worktreeHead: string, entries: readonly FileEntry[]): string {
  return sha256(JSON.stringify([base, worktreeHead, entries.map((entry) => [entry.path, entry.action, entry.resolution, entry.content === null ? "" : sha256(entry.content)])]));
}

/**
 * Wyznacza zbiór zmian worktree względem drzewa głównego, rozstrzygając sposób przeniesienia
 * każdego pliku; operacja niczego nie zapisuje w repozytorium.
 *
 * @param context Kontekst wywołania, przez który uruchamiane są polecenia git.
 * @param request Żądanie wyznaczenia zbioru zmian.
 * @returns Zbiór zmian z rozstrzygnięciem każdego pliku i licznikami stanu.
 * @throws ToolError, gdy worktree i drzewo główne nie mają wspólnej rewizji albo liczba plików przekracza limit Operatora.
 */
async function computeChangeSet(context: ToolContext, request: MergeRequest): Promise<ChangeSet> {
  const mainHead = await revision(context, request.main, "HEAD");
  const worktreeHead = await revision(context, request.worktree, "HEAD");
  const found = await git(context, request.main, ["merge-base", mainHead, worktreeHead], { tolerate: () => true });
  if (found.exitCode !== 0) throw new ToolError("unrelated", "Worktree i drzewo główne nie mają wspólnej rewizji.", "Scalanie wymaga worktree tego samego repozytorium.");
  const base = found.stdout.trim();
  const named = await changedNames(context, request, base);
  const paths = named;
  const limit = Math.max(1, agentsSetting(context, "MERGE_MAX_FILES", FILES_MAX_DEFAULT));
  if (paths.length > limit) throw new ToolError("too_many_files", "Zmiana obejmuje " + String(paths.length) + " plików, limit Operatora " + String(limit) + ".", "Przenieś zmiany częściami parametrem files.");
  const baseBlobs = await treeBlobs(context, request.main, base);
  const ours = await hashPaths(context, request.main, paths);
  const theirs = request.committedOnly ? await treeBlobs(context, request.worktree, worktreeHead) : await hashPaths(context, request.worktree, paths);
  const entries: FileEntry[] = [];
  for (const path of paths) {
    const regularOurs = isRegularFile(join(request.main, path)) ? (ours.get(path) ?? null) : null;
    const entry = await classify(context, request, { base, worktreeHead }, path, { base: baseBlobs.get(path) ?? null, ours: regularOurs, theirs: theirs.get(path) ?? null });
    if (entry !== null) entries.push(entry);
  }
  const dirty = request.committedOnly ? [] : splitZero((await git(context, request.worktree, ["status", "--porcelain", "-z"])).stdout);
  return { base, worktreeHead, entries, identical: paths.length - entries.length, uncommitted: dirty.length, digest: digestOf(base, worktreeHead, entries) };
}

export { computeChangeSet, underPrefix };
export type { MergeRequest, FileEntry, ChangeSet, ConflictPolicy };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
