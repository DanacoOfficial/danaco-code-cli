// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/stage (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie selektywnej pracy z indeksem i zmianami
//   roboczymi: wykaz fragmentów z identyfikatorami, dodawanie i zdejmowanie całych ścieżek
//   oraz pojedynczych fragmentów, odkładanie zmian do schowka i ich ponowne zastosowanie
//   oraz odrzucanie zmian roboczych w dwóch krokach z punktem kontrolnym przed wykonaniem.
// Zależności: procedura `join` z modułu `node:path`, narzędzia rdzenia i warstwy
//   bezpieczeństwa oraz moduły `branch`, `checkpoint`, `commit`, `common`, `patch`,
//   `policy`, `runner` i `status` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { join } from "node:path";
import { ToolError, defineCommandTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { COMMON, PATHS, PLAN, REPO, capped, finish, flag, isVerbose, list, signed, text } from "./common.ts";
import type { Input } from "./common.ts";
import { createCheckpoint } from "./checkpoint.ts";
import { checkFiles } from "./commit.ts";
import { TRASH_PREFIX } from "./branch.ts";
import { buildPatch, fileData, fileLabel, hunkHash, hunkId, parseNumstat, partialHunk, renderFiles, splitPatch, totals } from "./patch.ts";
import type { Hunk, PatchFile } from "./patch.ts";
import { checkBranch } from "./policy.ts";
import { DIFF_FLAGS, Git } from "./runner.ts";
import { changedPaths } from "./status.ts";

interface Selection {
  file: PatchFile;
  hunks: Hunk[];
}

interface RestorePlan {
  root: string;
  patch: string;
  files: string[];
}

const TOOL = "GitStage";
const HUNK_ID = /^(.+)#(\d+)(?::([0-9a-f]{6}))?(?:@(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*))?$/;
const STASH_REF = "^(stash@\\{[0-9]+\\}|[0-9a-f]{7,64})$";
const STASH_FORMAT = "%gd%x1f%h%x1f%cI%x1f%gs%x1f%H";
const STASH_TRASH = TRASH_PREFIX + "stash-";
const ROWS_MAX = 5000;

const HUNKS = {
  hunks: { type: "array" as const, items: { type: "string" as const, minLength: 3 }, maxItems: 200, description: "Fragmenty zmian w postaci plik#numer albo plik#numer:odcisk z polecenia list; dopisek @3-5,8 zawęża fragment do wierszy zmian o tych pozycjach (numery z list verbosity=verbose). Domyślnie brak." },
};

/** Zmiany plików z fragmentami: indeks względem HEAD (`cached`) albo drzewo robocze względem indeksu. */
async function fileHunks(git: Git, root: string, cached: boolean, paths: readonly string[], binary = false): Promise<PatchFile[]> {
  const args = ["diff", ...DIFF_FLAGS, "--no-renames", "-U3", ...(binary ? ["--binary"] : []), ...(cached ? ["--cached"] : []), "--", ...git.specs(paths)];
  return splitPatch(await git.run(root, args));
}

interface Wanted {
  path: string;
  number: number;
  hash: string;
  /** Pozycje wierszy fragmentu albo `null` dla całego fragmentu. */
  rows: number[] | null;
}

function parseRows(ranges: string): number[] {
  const rows: number[] = [];
  for (const range of ranges.split(",")) {
    const [first = 0, last = first] = range.split("-").map(Number);
    if (first < 1 || last < first || last - first >= ROWS_MAX) throw new ToolError("invalid_argument", "Niepoprawny zakres wierszy fragmentu: " + range + ".");
    for (let row = first; row <= last; row += 1) rows.push(row);
  }
  return rows;
}

function parseHunkId(id: string): Wanted {
  const match = HUNK_ID.exec(id);
  if (match === null) throw new ToolError("invalid_argument", "Niepoprawny identyfikator fragmentu: " + id + ".", "Postać: plik#numer, plik#numer:odcisk (odcisk dokładnie z wykazu) albo plik#numer@3-5; wykaz: GitStage action=list.");
  return { path: match[1] ?? "", number: Number(match[2]), hash: match[3] ?? "", rows: match[4] === undefined ? null : parseRows(match[4]) };
}

/** Odszukuje fragment po identyfikatorze; odcisk niezgodny z bieżącą treścią oznacza nieaktualny wykaz. */
function locateHunk(files: readonly PatchFile[], item: Wanted): { file: PatchFile; hunk: Hunk } {
  const file = files.find((candidate) => candidate.path === item.path);
  const hunk = file?.hunks[item.number - 1];
  const label = item.path + "#" + String(item.number);
  if (file === undefined || hunk === undefined) throw new ToolError("not_found", "Nie ma fragmentu " + label + ".", "Odśwież wykaz: GitStage action=list.");
  if (item.hash !== "" && item.hash !== hunkHash(hunk)) throw new ToolError("stale_hunk", "Fragment " + label + " zmienił się od wykazu.", "Odśwież wykaz: GitStage action=list.");
  return { file, hunk };
}

function mergeRows(known: Set<number> | null | undefined, rows: readonly number[] | null): Set<number> | null {
  if (rows === null || known === null) return null;
  return new Set([...(known ?? []), ...rows]);
}

/** Zawęża fragment do wybranych wierszy zmian; wybór bez wiersza zmiany i plik nowy albo usuwany są odrzucane. */
function narrowHunk(file: PatchFile, hunk: Hunk, rows: ReadonlySet<number>, reverse: boolean): Hunk {
  if (file.status !== "M") throw new ToolError("invalid_argument", "Wybór wierszy dotyczy plików zmienionych; plik nowy albo usuwany wskaż całym fragmentem: " + file.path + ".");
  if (![...rows].some((row) => /^[+-]/.test(hunk.lines[row - 1] ?? ""))) throw new ToolError("no_match", "Zakres wierszy nie obejmuje żadnego wiersza zmiany we fragmencie pliku " + file.path + ".", "Numery wierszy: GitStage action=list verbosity=verbose.");
  return partialHunk(hunk, rows, reverse);
}

/** Wybiera fragmenty po identyfikatorach, także zawężone do wierszy; `reverse` oznacza łatkę nakładaną odwrotnie (zdjęcie z indeksu, odrzucenie zmian). */
async function selectHunks(git: Git, root: string, cached: boolean, ids: readonly string[], reverse = cached): Promise<Selection[]> {
  const wanted = ids.map(parseHunkId);
  const paths = [...new Set(wanted.map((item) => item.path))];
  const files = await fileHunks(git, root, cached, git.relativePaths(root, paths, "write"));
  const chosen = new Map<PatchFile, Map<Hunk, Set<number> | null>>();
  for (const item of wanted) {
    const { file, hunk } = locateHunk(files, item);
    const perFile = chosen.get(file) ?? new Map<Hunk, Set<number> | null>();
    perFile.set(hunk, mergeRows(perFile.get(hunk), item.rows));
    chosen.set(file, perFile);
  }
  return [...chosen].map(([file, hunks]) => {
    const ordered = [...hunks].sort((left, right) => left[0].oldStart - right[0].oldStart);
    return { file, hunks: ordered.map(([hunk, rows]) => (rows === null ? hunk : narrowHunk(file, hunk, rows, reverse))) };
  });
}

function patchOf(selections: readonly Selection[]): string {
  return selections.map((selection) => buildPatch(selection.file, selection.hunks)).join("");
}

async function applyPatch(git: Git, root: string, patch: string, flags: string[]): Promise<void> {
  const done = await git.exec(root, ["apply", "--whitespace=nowarn", ...flags, "-"], { mode: "plumbing", stdin: patch });
  if (done.code !== 0) throw new ToolError("git_failed", "Nie udało się zastosować fragmentów: " + done.stderr.trim().slice(0, 300), "Odśwież wykaz: GitStage action=list.");
}

async function indexSummary(git: Git, root: string): Promise<{ note: string; files: number; added: number; removed: number }> {
  const files = parseNumstat(await git.run(root, ["diff", ...DIFF_FLAGS, "--cached", "--numstat", "-z"], { allowFailure: true }));
  const sum = totals(files);
  return { note: "indeks: pliki " + String(files.length) + " " + signed(sum.added, sum.removed), files: files.length, added: sum.added, removed: sum.removed };
}

/** Otwiera repozytorium do zmiany indeksu albo plików; gałąź chroniona jest odrzucana. */
async function openForWrite(input: Input, context: ToolContext): Promise<{ git: Git; root: string }> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"], "write");
  checkBranch(await git.headBranch(root), git.settings);
  return { git, root };
}

function requireSelection(input: Input): { paths: string[]; hunks: string[] } {
  const paths = list(input, "paths");
  const hunks = list(input, "hunks");
  if (paths.length === 0 && hunks.length === 0) throw new ToolError("invalid_argument", "Wymagane jest pole paths albo hunks.");
  return { paths, hunks };
}

function hunkLines(file: PatchFile, verbose: boolean): string[] {
  return file.hunks.flatMap((hunk, index) => {
    const head = "  " + hunkId(file, index) + " " + hunk.header + " " + signed(hunk.added, hunk.removed);
    return verbose ? [head, ...hunk.lines.map((line, row) => String(row + 1) + "\t" + line)] : [head];
  });
}

async function runList(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const cached = flag(input, "staged");
  const paths = git.relativePaths(root, list(input, "paths"));
  const all = await fileHunks(git, root, cached, paths);
  const files = all.filter((file) => !git.isHidden(root, file.path));
  const untracked = cached ? [] : (await changedPaths(git, root, git.specs(paths))).status.untracked.filter((path) => !git.isHidden(root, path));
  const sum = totals(files);
  const lines = [(cached ? "indeks" : "robocze") + ": pliki " + String(files.length) + " " + signed(sum.added, sum.removed) + (all.length > files.length ? " | ukryte polityką " + String(all.length - files.length) : "")];
  for (const file of files) lines.push(fileLabel(file), ...hunkLines(file, isVerbose(input)));
  if (untracked.length > 0) lines.push("nieśledzone (dodanie przez paths): " + capped(untracked, 20).join(", "));
  const data = { root, staged: cached, files: files.map((file) => ({ ...fileData(file), hunk_ids: file.hunks.map((_hunk, index) => hunkId(file, index)) })), untracked };
  return finish(input, lines.join("\n"), data);
}

async function runAdd(input: Input, context: ToolContext): Promise<ToolResult> {
  const { git, root } = await openForWrite(input, context);
  const { paths, hunks } = requireSelection(input);
  const relative = git.relativePaths(root, paths, "write");
  if (relative.length > 0) {
    const changed = (await changedPaths(git, root, git.specs(relative))).paths;
    if (changed.length === 0 && hunks.length === 0) throw new ToolError("no_match", "Brak zmian we wskazanych ścieżkach.");
    checkFiles(git, root, changed);
    await git.run(root, ["add", "--", ...git.specs(relative)], { mode: "write" });
  }
  const selections = hunks.length > 0 ? await selectHunks(git, root, false, hunks) : [];
  checkFiles(git, root, selections.map((selection) => selection.file.path));
  if (selections.length > 0) await applyPatch(git, root, patchOf(selections), ["--cached"]);
  const count = selections.reduce((sum, selection) => sum + selection.hunks.length, 0);
  const summary = await indexSummary(git, root);
  context.audit({ event: "stage_add", paths: relative.length, hunks: count });
  return finish(input, "dodano do indeksu: ścieżki " + String(relative.length) + ", fragmenty " + String(count) + " | " + summary.note, { root, action: "add", paths: relative, hunks: count, index: summary });
}

async function runUnstage(input: Input, context: ToolContext): Promise<ToolResult> {
  const { git, root } = await openForWrite(input, context);
  const { paths, hunks } = requireSelection(input);
  const relative = git.relativePaths(root, paths, "write");
  if (relative.length > 0) {
    const args = (await git.head(root)) === "" ? ["rm", "--cached", "-r", "-q", "--"] : ["restore", "--staged", "--"];
    await git.run(root, [...args, ...git.specs(relative)], { mode: "plumbing" });
  }
  const selections = hunks.length > 0 ? await selectHunks(git, root, true, hunks) : [];
  if (selections.length > 0) await applyPatch(git, root, patchOf(selections), ["--cached", "-R"]);
  const count = selections.reduce((sum, selection) => sum + selection.hunks.length, 0);
  const summary = await indexSummary(git, root);
  context.audit({ event: "stage_unstage", paths: relative.length, hunks: count });
  return finish(input, "zdjęto z indeksu: ścieżki " + String(relative.length) + ", fragmenty " + String(count) + " | " + summary.note, { root, action: "unstage", paths: relative, hunks: count, index: summary });
}

async function runStashPush(input: Input, context: ToolContext): Promise<ToolResult> {
  const { git, root } = await openForWrite(input, context);
  const relative = git.relativePaths(root, list(input, "paths"), "write");
  const specs = git.specs(relative);
  const withUntracked = flag(input, "include_untracked", true);
  const { status, paths } = await changedPaths(git, root, specs);
  const candidates = withUntracked ? paths : paths.filter((path) => !status.untracked.includes(path));
  const skipped = candidates.filter((path) => git.isHidden(root, path));
  const count = candidates.length - skipped.length;
  if (count === 0) throw new ToolError("no_match", "Brak zmian do odłożenia.");
  const message = text(input, "message") || "schowek sesji";
  const scope = [...(specs.length > 0 ? specs : [":(top)"]), ...git.excludeSpecs(skipped)];
  await git.run(root, ["stash", "push", ...(withUntracked ? ["--include-untracked"] : []), "-m", message, "--", ...scope], { mode: "write" });
  const short = (await git.run(root, ["rev-parse", "--short", "--verify", "--quiet", "refs/stash"], { allowFailure: true })).trim();
  context.audit({ event: "stash_push", files: count });
  const note = skipped.length > 0 ? " | pominięte polityką " + String(skipped.length) : "";
  return finish(input, "stash@{0} " + short + " " + message + " | pliki " + String(count) + note + " | powrót: GitStage action=stash_apply", { root, action: "stash_push", stash: "stash@{0}", hash: short, files: count, skipped });
}

interface StashEntry {
  stash: string;
  hash: string;
  date: string;
  label: string;
  full: string;
}

interface DropPlan {
  root: string;
  hash: string;
  label: string;
}

async function stashEntries(git: Git, root: string): Promise<StashEntry[]> {
  const output = await git.run(root, ["stash", "list", "--format=" + STASH_FORMAT]);
  return output.split("\n").filter((line) => line !== "").map((line) => {
    const [stash = "", hash = "", date = "", label = "", full = ""] = line.split("\x1f");
    return { stash, hash, date, label, full };
  });
}

async function runStashList(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const entries = (await stashEntries(git, root)).map(({ stash, hash, date, label }) => ({ stash, hash, date, label }));
  const lines = entries.map((entry) => entry.stash + " " + entry.hash + " " + entry.date.slice(0, 16) + " " + entry.label);
  return finish(input, entries.length === 0 ? "schowek pusty" : lines.join("\n"), { root, count: entries.length, entries });
}

/** Pełny skrót i opis wpisu schowka wskazanego pozycją albo skrótem rewizji. */
async function stashCommit(git: Git, root: string, stash: string): Promise<{ hash: string; label: string }> {
  const hash = (await git.run(root, ["rev-parse", "--verify", "--quiet", stash + "^{commit}"], { allowFailure: true })).trim();
  if (hash === "") throw new ToolError("not_found", "Nie ma wpisu schowka " + stash + ".", "Wykaz: GitStage action=stash_list.");
  return { hash, label: (await git.run(root, ["log", "-1", "--format=%s", hash, "--"])).trim() };
}

/** Usuwa ze schowka wpis o wskazanej rewizji i zostawia jej kopię w koszu odwołań; `null`, gdy wpisu nie ma w schowku. */
async function dropStash(git: Git, root: string, hash: string): Promise<string | null> {
  const entry = (await stashEntries(git, root)).find((item) => item.full === hash);
  if (entry === undefined) return null;
  const backup = STASH_TRASH + hash.slice(0, 12);
  await git.run(root, ["update-ref", backup, hash], { mode: "plumbing" });
  await git.run(root, ["stash", "drop", "--quiet", entry.stash], { mode: "plumbing" });
  return backup;
}

async function runStashApply(input: Input, context: ToolContext): Promise<ToolResult> {
  const { git, root } = await openForWrite(input, context);
  const stash = text(input, "stash") || "stash@{0}";
  const { hash, label } = await stashCommit(git, root, stash);
  await git.run(root, ["stash", "apply", hash], { mode: "write" });
  const backup = flag(input, "drop") ? await dropStash(git, root, hash) : null;
  context.audit({ event: "stash_apply", stash, dropped: backup !== null });
  const note = backup === null ? "wpis schowka pozostaje" : "wpis usunięty ze schowka, kopia: " + backup;
  return finish(input, "zastosowano " + stash + ": " + label + " | " + note, { root, action: "stash_apply", stash, label, dropped: backup !== null, backup: backup ?? "" });
}

async function previewStashDrop(input: Input, context: ToolContext): Promise<ToolResult> {
  const { git, root } = await openForWrite(input, context);
  const stash = text(input, "stash") || "stash@{0}";
  const { hash, label } = await stashCommit(git, root, stash);
  const entry = (await stashEntries(git, root)).find((item) => item.full === hash);
  if (entry === undefined) throw new ToolError("not_found", "Rewizja " + stash + " nie jest wpisem schowka.", "Wykaz: GitStage action=stash_list.");
  const summary = "usunięcie wpisu schowka " + entry.stash + " " + entry.hash + ": " + label;
  const payload: DropPlan = { root, hash, label };
  const plan = openSafety(context).plans.create({ tool: TOOL, kind: "stash_drop", summary, files: [], payload });
  return finish(input, plan.id + " " + summary + " (kopia rewizji trafi do kosza odwołań)\nwykonanie: GitStage action=stash_drop plan_id=" + plan.id, { root, plan_id: plan.id, stash: entry.stash, hash, label });
}

async function runStashDrop(input: Input, context: ToolContext): Promise<ToolResult> {
  if (text(input, "plan_id") === "") return previewStashDrop(input, context);
  const plan = openSafety(context).plans.redeem<DropPlan>(text(input, "plan_id"), TOOL).payload;
  const git = new Git(context);
  const root = await git.resolve(plan.root, "write");
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: plan.label });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na usunięcie wpisu schowka.");
  const backup = await dropStash(git, root, plan.hash);
  if (backup === null) throw new ToolError("plan_stale", "Wpisu nie ma już w schowku; plan utracił ważność.", "Wykaz: GitStage action=stash_list.");
  context.audit({ event: "stash_drop", hash: plan.hash });
  const body = "usunięto wpis schowka: " + plan.label + " | kopia: " + backup + " | powrót: GitStage action=stash_apply stash=" + plan.hash.slice(0, 12);
  return finish(input, body, { root, action: "stash_drop", hash: plan.hash, label: plan.label, backup });
}

async function previewRestore(input: Input, context: ToolContext): Promise<ToolResult> {
  const { git, root } = await openForWrite(input, context);
  const { paths, hunks } = requireSelection(input);
  const relative = git.relativePaths(root, paths, "write");
  const whole: Selection[] = relative.length > 0 ? (await fileHunks(git, root, false, relative, true)).map((file) => ({ file, hunks: file.hunks })) : [];
  const partial = hunks.length > 0 ? (await selectHunks(git, root, false, hunks, true)).filter((selection) => !whole.some((item) => item.file.path === selection.file.path)) : [];
  const selections = [...whole, ...partial].filter((selection) => !git.isHidden(root, selection.file.path));
  if (selections.length === 0) throw new ToolError("no_match", "Brak zmian roboczych do odrzucenia we wskazanym zakresie.");
  const shown = selections.map((selection) => ({ ...selection.file, hunks: selection.hunks, added: selection.hunks.reduce((sum, hunk) => sum + hunk.added, 0), removed: selection.hunks.reduce((sum, hunk) => sum + hunk.removed, 0) }));
  const names = shown.map((file) => file.path);
  const sum = totals(shown);
  const summary = "odrzucenie zmian roboczych: pliki " + String(names.length) + " " + signed(sum.added, sum.removed);
  const payload: RestorePlan = { root, patch: patchOf(selections), files: names };
  const plan = openSafety(context).plans.create({ tool: TOOL, kind: "stage_restore", summary, files: names.map((name) => join(root, name)), payload });
  const lines = [plan.id + " " + summary + " (zmiany poniżej zostaną utracone z plików; przed wykonaniem powstaje punkt kontrolny)", "wykonanie: GitStage action=restore plan_id=" + plan.id, renderFiles(shown)];
  return finish(input, lines.join("\n"), { root, plan_id: plan.id, files: shown.map(fileData), added: sum.added, removed: sum.removed });
}

async function applyRestore(input: Input, context: ToolContext): Promise<ToolResult> {
  const plan = openSafety(context).plans.redeem<RestorePlan>(text(input, "plan_id"), TOOL).payload;
  const git = new Git(context);
  const root = await git.resolve(plan.root, "write");
  checkBranch(await git.headBranch(root), git.settings);
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: plan.files.join(", ") });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na odrzucenie zmian roboczych.");
  const checkpoint = await createCheckpoint(git, root, "przed odrzuceniem zmian roboczych");
  const observation = openSafety(context).changes.observe(plan.files.map((file) => join(root, file)), { tool: TOOL, summary: "odrzucenie zmian roboczych: pliki " + String(plan.files.length) });
  await applyPatch(git, root, plan.patch, ["-R"]);
  const operation = observation.finish();
  context.audit({ event: "stage_restore", files: plan.files.length, checkpoint: checkpoint.id });
  const body = "odrzucono zmiany robocze: pliki " + String(plan.files.length) + " | punkt kontrolny " + checkpoint.id + " | cofnięcie: " + (operation === null ? "" : "Undo (" + operation.id + ") albo ") + "GitCheckpoint action=restore checkpoint_id=" + checkpoint.id;
  return finish(input, body, { root, action: "restore", files: plan.files, checkpoint: checkpoint.id });
}

async function runRestore(input: Input, context: ToolContext): Promise<ToolResult> {
  return text(input, "plan_id") !== "" ? applyRestore(input, context) : previewRestore(input, context);
}

const STASH = { type: "string" as const, pattern: STASH_REF, description: "Wpis schowka w postaci stash@{N} albo skrót rewizji wpisu (także z kosza odwołań). Domyślnie stash@{0}." };

/**
 * Definicja narzędzia GitStage, które umożliwia selektywną pracę z indeksem i zmianami roboczymi:
 * wypisuje fragmenty zmian z identyfikatorami, dodaje do indeksu i zdejmuje z indeksu całe ścieżki
 * albo pojedyncze fragmenty, odkłada zmiany do schowka i stosuje je ponownie oraz odrzuca zmiany
 * robocze w dwóch krokach z punktem kontrolnym przed wykonaniem. Narzędzie odmawia na gałęziach
 * chronionych i dla plików z poświadczeniami, zgłaszając `ToolError`; efektem ubocznym jest zmiana
 * indeksu, schowka lub plików drzewa roboczego.
 */
const gitStage = defineCommandTool({
  name: TOOL,
  description:
    "Selektywna praca z indeksem i zmianami roboczymi: wykaz fragmentów zmian z identyfikatorami, dodanie do indeksu i zdjęcie z indeksu całych ścieżek albo pojedynczych fragmentów, odłożenie zmian do schowka (stash) i ich ponowne zastosowanie oraz odrzucenie zmian roboczych w dwóch krokach z punktem kontrolnym przed wykonaniem. Odmawia na gałęziach chronionych i dla plików z poświadczeniami. Rewizję tworzy GitCommit, punkt powrotu GitCheckpoint.",
  sideEffects: "write",
  defaultCommand: "list",
  shared: { ...REPO, ...COMMON },
  commands: {
    list: {
      description: "wykaz zmian z identyfikatorami fragmentów",
      sideEffects: "read",
      properties: { ...PATHS, staged: { type: "boolean", description: "Wykaz fragmentów indeksu (do polecenia unstage) zamiast zmian roboczych. Domyślnie false." } },
      run: runList,
    },
    add: { description: "dodaje do indeksu ścieżki albo fragmenty", properties: { ...PATHS, ...HUNKS }, run: runAdd },
    unstage: { description: "zdejmuje z indeksu ścieżki albo fragmenty; pliki robocze bez zmian", properties: { ...PATHS, ...HUNKS }, run: runUnstage },
    stash_push: {
      description: "odkłada zmiany robocze do schowka",
      properties: {
        ...PATHS,
        message: { type: "string", maxLength: 200, description: "Opis wpisu schowka. Domyślnie „schowek sesji”." },
        include_untracked: { type: "boolean", description: "Odkłada także pliki nieśledzone. Domyślnie true." },
      },
      run: runStashPush,
    },
    stash_list: { description: "wykaz wpisów schowka", sideEffects: "read", run: runStashList },
    stash_apply: {
      description: "stosuje wpis schowka; wpis pozostaje, jeżeli parametr drop nie ma wartości true",
      properties: { stash: STASH, drop: { type: "boolean", description: "Po udanym zastosowaniu usuwa wpis ze schowka; kopia zostaje w koszu odwołań. Domyślnie false." } },
      run: runStashApply,
    },
    stash_drop: {
      description: "usuwa wpis schowka: bez plan_id podgląd, z plan_id wykonanie; kopia zostaje w koszu odwołań",
      properties: { stash: STASH, ...PLAN },
      run: runStashDrop,
    },
    restore: {
      description: "odrzuca zmiany robocze ścieżek albo fragmentów: bez plan_id podgląd, z plan_id wykonanie",
      properties: { ...PATHS, ...HUNKS, ...PLAN },
      run: runRestore,
    },
  },
});

export { gitStage, fileHunks, selectHunks };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
