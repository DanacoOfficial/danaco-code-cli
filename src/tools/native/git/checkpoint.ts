// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/checkpoint (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie punktów kontrolnych drzewa roboczego:
//   migawkę wszystkich zmian zapisaną jako obiekt git poza gałęziami, bez zmiany historii,
//   indeksu i plików, wykaz i porównanie punktów, przywrócenie w dwóch krokach z kopią
//   stanu sprzed oraz usuwanie punktów; pliki z poświadczeniami są pomijane.
// Zależności: operacje synchroniczne systemu plików z modułu `node:fs`, procedury modułu
//   `node:path`, narzędzia rdzenia i warstwy bezpieczeństwa oraz moduły `common`, `diff`,
//   `patch`, `refs`, `runner` i `status` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { ToolError, defineCommandTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { COMMON, PATHS, PLAN, REPO, capped, finish, flag, integer, isQuiet, list, signed, text } from "./common.ts";
import type { Input } from "./common.ts";
import { collectPatch } from "./diff.ts";
import { fileData, renderFiles, splitPatch, totals } from "./patch.ts";
import type { PatchFile } from "./patch.ts";
import { deleteRefs, listRefs } from "./refs.ts";
import { DIFF_FLAGS, Git } from "./runner.ts";
import { changedPaths } from "./status.ts";

/** Punkt kontrolny: identyfikator, pełny skrót rewizji, data utworzenia oraz etykieta. */
interface Checkpoint {
  id: string;
  commit: string;
  date: string;
  label: string;
}

/** Migawka drzewa roboczego: identyfikator obiektu drzewa git oraz wykaz plików pominiętych polityką. */
interface Snapshot {
  tree: string;
  /** Zmienione pliki z poświadczeniami i ścieżki chronione, których treść nie trafia do punktu kontrolnego. */
  skipped: string[];
}

interface RestorePlan {
  root: string;
  id: string;
  commit: string;
  tree: string;
  paths: string[];
  overwrite: string[];
  create: string[];
  remove: string[];
  /** Rewizja ze stanem indeksu punktu kontrolnego; pusty napis, gdy indeks nie jest przywracany. */
  indexCommit: string;
}

interface DeletePlan {
  root: string;
  entries: Array<{ id: string; commit: string }>;
}

const TOOL = "GitCheckpoint";
const REF_PREFIX = "refs/danaco/checkpoints/";
const IDENTITY = { GIT_AUTHOR_NAME: "Danaco Agent", GIT_AUTHOR_EMAIL: "support@danaco-group.pl", GIT_COMMITTER_NAME: "Danaco Agent", GIT_COMMITTER_EMAIL: "support@danaco-group.pl" };
const INDEX_FIELD = /^index: ([0-9a-f]{40,64})$/m;
const CREATE_ATTEMPTS = 5;
const SHOWN_FILES = 20;
let indexCounter = 0;

/** Kopiuje indeks z czasem modyfikacji oryginału: git porównuje z nim czas pliku, aby wykryć zmianę z tej samej sekundy. */
function copyIndex(source: string, target: string): void {
  if (!existsSync(source)) return;
  copyFileSync(source, target);
  const stat = statSync(source);
  utimesSync(target, stat.atime, stat.mtime);
}

/** Zapisuje stan drzewa roboczego jako obiekt drzewa git przez indeks tymczasowy w katalogu sesji; indeks repozytorium i gałęzie pozostają nietknięte. */
async function snapshotTree(git: Git, root: string): Promise<Snapshot> {
  const directory = await git.gitDirectory(root);
  indexCounter += 1;
  const indexPath = join(git.context.session.area("git"), "index-" + git.context.call.id + "-" + String(indexCounter));
  copyIndex(join(directory, "index"), indexPath);
  const { paths } = await changedPaths(git, root);
  const skipped = paths.filter((path) => git.isHidden(root, path));
  const env = { GIT_INDEX_FILE: indexPath };
  try {
    await git.run(root, ["add", "-A", "--", ":(top)", ...git.excludeSpecs(skipped)], { mode: "plumbing", env });
    return { tree: (await git.run(root, ["write-tree"], { mode: "plumbing", env })).trim(), skipped };
  } finally {
    rmSync(indexPath, { force: true });
    rmSync(indexPath + ".lock", { force: true });
  }
}

function numberOf(id: string): number {
  return Number(/^cp-(\d+)$/.exec(id)?.[1] ?? 0);
}

/** Punkty kontrolne od najnowszego; pole `commit` niesie pełny skrót rewizji. */
async function listCheckpoints(git: Git, root: string): Promise<Checkpoint[]> {
  const entries = (await listRefs(git, root, REF_PREFIX)).map((entry) => ({ id: entry.name, commit: entry.hash, date: entry.date, label: entry.subject }));
  return entries.sort((left, right) => numberOf(right.id) - numberOf(left.id));
}

async function commitTree(git: Git, root: string, tree: string, parents: readonly string[], message: string): Promise<string> {
  const args = ["commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent]), "-F", "-"];
  return (await git.run(root, args, { mode: "plumbing", stdin: message, env: IDENTITY })).trim();
}

/** Tworzy punkt kontrolny: rewizję poza gałęziami wskazywaną przez `refs/danaco/checkpoints/cp-N`; stan indeksu przechowuje dodatkowy rodzic zapisany w polu `index` komunikatu. */
async function createCheckpoint(git: Git, root: string, label: string, known?: Snapshot): Promise<Checkpoint & Snapshot> {
  const [snapshot, staged, head, branch, existing] = await Promise.all([
    known ?? snapshotTree(git, root),
    git.run(root, ["write-tree"], { mode: "plumbing", allowFailure: true }),
    git.head(root),
    git.headBranch(root),
    listCheckpoints(git, root),
  ]);
  const base = head === "" ? [] : [head];
  const indexCommit = staged.trim() === "" ? "" : await commitTree(git, root, staged.trim(), base, "indeks punktu kontrolnego\n");
  const subject = label === "" ? "punkt kontrolny" : label.split("\n")[0] ?? "";
  const fields = ["branch: " + (branch === "" ? "(HEAD odłączony)" : branch), "head: " + head, ...(indexCommit === "" ? [] : ["index: " + indexCommit])];
  const commit = await commitTree(git, root, snapshot.tree, indexCommit === "" ? base : [...base, indexCommit], subject + "\n\n" + fields.join("\n") + "\n");
  const highest = existing.reduce((top, entry) => Math.max(top, numberOf(entry.id)), 0);
  for (let attempt = 1; attempt <= CREATE_ATTEMPTS; attempt += 1) {
    const id = "cp-" + String(highest + attempt);
    const created = await git.exec(root, ["update-ref", REF_PREFIX + id, commit, ""], { mode: "plumbing" });
    if (created.code === 0) return { id, commit, date: new Date(git.context.clock.now()).toISOString(), label: subject, ...snapshot };
  }
  throw new ToolError("git_failed", "Nie udało się zapisać odwołania punktu kontrolnego.");
}

/** Rewizja ze stanem indeksu zapisana w punkcie kontrolnym; punkt bez niej (konflikty w indeksie albo starsza wersja) zgłasza błąd. */
async function checkpointIndex(git: Git, root: string, id: string, commit: string): Promise<string> {
  const found = INDEX_FIELD.exec(await git.run(root, ["log", "-1", "--format=%B", commit, "--"]))?.[1] ?? "";
  if (found === "") throw new ToolError("invalid_argument", "Punkt kontrolny " + id + " nie zawiera stanu indeksu.", "Powtórz bez pola index.");
  return found;
}

async function indexDifferences(git: Git, root: string, indexCommit: string, paths: readonly string[]): Promise<string[]> {
  const output = await git.run(root, ["diff", "--cached", "--name-only", "-z", "--no-renames", indexCommit, "--", ...git.specs(paths)]);
  return output.split("\0").filter((path) => path !== "");
}

/** Pełny skrót rewizji punktu kontrolnego wskazanego identyfikatorem; identyfikator niepoprawny albo nieznany jest odrzucany. */
async function resolveCheckpoint(git: Git, root: string, id: string, field = "checkpoint_id"): Promise<string> {
  if (!/^cp-\d+$/.test(id)) throw new ToolError("invalid_argument", "Pole " + field + " wymaga identyfikatora cp-N.");
  const commit = (await git.run(root, ["rev-parse", "--verify", "--quiet", REF_PREFIX + id + "^{commit}"], { allowFailure: true })).trim();
  if (commit === "") throw new ToolError("not_found", "Nie ma punktu kontrolnego " + id + ".", "Wykaz: GitCheckpoint action=list.");
  return commit;
}

async function runCreate(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"], "write");
  const created = await createCheckpoint(git, root, text(input, "label"));
  const head = await git.head(root);
  const changed = head === "" ? [] : splitPatch(await git.run(root, ["diff", ...DIFF_FLAGS, "-U0", head, created.commit]));
  const sum = totals(changed);
  context.audit({ event: "checkpoint_create", id: created.id, commit: created.commit });
  const skipped = created.skipped.length > 0 ? " | pominięte polityką " + String(created.skipped.length) : "";
  const body = created.id + " " + created.commit.slice(0, 7) + " " + created.label + " | względem HEAD: pliki " + String(changed.length) + " " + signed(sum.added, sum.removed) + skipped;
  return finish(input, body, { root, id: created.id, commit: created.commit, label: created.label, files: changed.length, added: sum.added, removed: sum.removed, skipped: created.skipped });
}

async function runList(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const all = await listCheckpoints(git, root);
  const shown = all.slice(0, integer(input, "limit", 20));
  const lines = shown.map((entry) => entry.id + " " + entry.date.slice(0, 16) + " " + entry.commit.slice(0, 7) + " " + entry.label);
  if (all.length > shown.length) lines.push("… +" + String(all.length - shown.length));
  return finish(input, all.length === 0 ? "brak punktów kontrolnych" : lines.join("\n"), { root, count: all.length, checkpoints: shown.map((entry) => ({ ...entry, commit: entry.commit.slice(0, 7) })) });
}

async function runCompare(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const from = await resolveCheckpoint(git, root, text(input, "checkpoint_id"));
  const against = text(input, "against");
  const to = against === "" ? (await snapshotTree(git, root)).tree : await resolveCheckpoint(git, root, against, "against");
  const paths = git.relativePaths(root, list(input, "paths"));
  const statOnly = flag(input, "stat");
  const collected = await collectPatch(git, root, ["diff", ...DIFF_FLAGS, "-M", "-U" + String(statOnly ? 0 : integer(input, "context", 3)), from, to, "--", ...git.specs(paths)]);
  const sum = totals(collected.files);
  const head = text(input, "checkpoint_id") + " → " + (against === "" ? "stan roboczy" : against);
  const body = head + "\n" + renderFiles(collected.files, { statOnly, hidden: collected.hidden, quiet: isQuiet(input) });
  return finish(input, body, { root, from: text(input, "checkpoint_id"), to: against === "" ? "working" : against, files: collected.files.map(fileData), added: sum.added, removed: sum.removed, hidden_by_policy: collected.hidden });
}

function restoreLists(git: Git, root: string, files: PatchFile[]): Pick<RestorePlan, "overwrite" | "create" | "remove"> & { skipped: string[] } {
  const skipped = files.filter((file) => git.isHidden(root, file.path)).map((file) => file.path);
  const usable = files.filter((file) => !skipped.includes(file.path));
  const of = (status: string[]): string[] => usable.filter((file) => status.includes(file.status)).map((file) => file.path);
  return { overwrite: of(["M", "R"]), create: of(["A"]), remove: of(["D"]), skipped };
}

function restoreCounts(plan: Pick<RestorePlan, "overwrite" | "create" | "remove">, done: boolean): string {
  const words = done ? ["nadpisano", "utworzono", "do kosza"] : ["nadpisanie", "utworzenie", "usunięcie do kosza"];
  return words[0] + " " + String(plan.overwrite.length) + ", " + words[1] + " " + String(plan.create.length) + ", " + words[2] + " " + String(plan.remove.length);
}

async function previewRestore(input: Input, context: ToolContext, git: Git, root: string): Promise<ToolResult> {
  const id = text(input, "checkpoint_id");
  const commit = await resolveCheckpoint(git, root, id);
  const paths = git.relativePaths(root, list(input, "paths"), "write");
  const now = await snapshotTree(git, root);
  const files = splitPatch(await git.run(root, ["diff", ...DIFF_FLAGS, "--no-renames", "-U1", now.tree, commit, "--", ...git.specs(paths)]));
  const lists = restoreLists(git, root, files);
  const affected = [...lists.overwrite, ...lists.create, ...lists.remove];
  const indexCommit = flag(input, "index") ? await checkpointIndex(git, root, id, commit) : "";
  const staged = indexCommit === "" ? [] : await indexDifferences(git, root, indexCommit, paths);
  if (affected.length === 0 && staged.length === 0) return finish(input, "bez zmian: stan roboczy jest zgodny z " + id, { root, id, changed: 0 });
  const payload: RestorePlan = { root, id, commit, tree: now.tree, paths, overwrite: lists.overwrite, create: lists.create, remove: lists.remove, indexCommit };
  const summary = "przywrócenie " + id + ": " + restoreCounts(payload, false) + (indexCommit === "" ? "" : ", indeks: pozycje " + String(staged.length));
  const plan = openSafety(context).plans.create({ tool: TOOL, kind: "checkpoint_restore", summary, files: affected.map((path) => join(root, path)), payload });
  const visible = files.filter((file) => affected.includes(file.path));
  const lines = [plan.id + " " + summary + (lists.skipped.length > 0 ? " | pominięte polityką " + String(lists.skipped.length) : ""), "wykonanie: GitCheckpoint action=restore plan_id=" + plan.id, ...(visible.length > 0 ? [renderFiles(visible)] : [])];
  return finish(input, lines.join("\n"), { root, plan_id: plan.id, id, ...lists, index: staged, files: visible.map(fileData) });
}

/** Przenosi plik do kosza sesji; między systemami plików kopiuje i usuwa źródło. */
function moveToTrash(root: string, path: string, trash: string): void {
  const source = join(root, path);
  if (!existsSync(source)) return;
  const target = join(trash, path);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  try {
    renameSync(source, target);
  } catch {
    copyFileSync(source, target);
    rmSync(source, { force: true });
  }
}

/** Ustawia indeks na stan zapisany w punkcie kontrolnym, w całości albo w zakresie ścieżek planu. */
async function restoreIndex(git: Git, root: string, plan: RestorePlan): Promise<void> {
  const scope = plan.paths.length > 0 ? plan.paths : ["."];
  await git.run(root, ["restore", "--source=" + plan.indexCommit, "--staged", "--pathspec-from-file=-", "--pathspec-file-nul"], { mode: "plumbing", stdin: scope.join("\0"), env: { GIT_LITERAL_PATHSPECS: "1" } });
}

async function applyRestore(input: Input, context: ToolContext, git: Git): Promise<ToolResult> {
  const plan = openSafety(context).plans.redeem<RestorePlan>(text(input, "plan_id"), TOOL).payload;
  const root = await git.resolve(plan.root, "write");
  const now = await snapshotTree(git, root);
  if (now.tree !== plan.tree) throw new ToolError("plan_stale", "Drzewo robocze zmieniło się po podglądzie; plan utracił ważność.", "Powtórz podgląd: GitCheckpoint action=restore checkpoint_id=" + plan.id + ".");
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: root });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na przywrócenie punktu kontrolnego.");
  const before = await createCheckpoint(git, root, "przed przywróceniem " + plan.id, now);
  const trash = join(context.session.area("git"), "trash", context.call.id);
  const restored = [...plan.overwrite, ...plan.create];
  const observation = openSafety(context).changes.observe([...restored, ...plan.remove].map((path) => join(root, path)), { tool: TOOL, summary: "przywrócenie punktu kontrolnego " + plan.id });
  for (const path of plan.remove) moveToTrash(root, path, trash);
  if (restored.length > 0)
    await git.run(root, ["restore", "--source=" + plan.commit, "--worktree", "--pathspec-from-file=-", "--pathspec-file-nul"], { mode: "plumbing", stdin: restored.join("\0"), env: { GIT_LITERAL_PATHSPECS: "1" } });
  if (plan.indexCommit !== "") await restoreIndex(git, root, plan);
  const after = await snapshotTree(git, root);
  const files = (await git.run(root, ["diff", "--name-only", "-z", "--no-renames", after.tree, plan.commit, "--", ...git.specs(plan.paths)])).split("\0").filter((path) => path !== "" && !git.isHidden(root, path));
  const left = plan.indexCommit === "" ? files : [...new Set([...files, ...(await indexDifferences(git, root, plan.indexCommit, plan.paths))])];
  const operation = observation.finish();
  context.audit({ event: "checkpoint_restore", id: plan.id, before: before.id, files: restored.length + plan.remove.length });
  const tail = (plan.indexCommit === "" ? "" : " | indeks przywrócony") + " | stan sprzed: " + before.id + (operation === null ? "" : " | cofnięcie plików: Undo (" + operation.id + ")") + (plan.remove.length > 0 ? " | kosz: " + trash : "");
  const data = { root, id: plan.id, before: before.id, trash: plan.remove.length > 0 ? trash : "", overwritten: plan.overwrite, created: plan.create, removed: plan.remove, mismatched: left };
  if (left.length > 0) return finish(input, "WERYFIKACJA NIEUDANA: po przywróceniu " + plan.id + " różni się plików " + String(left.length) + ": " + capped(left, SHOWN_FILES).join(", ") + tail, data, true);
  return finish(input, "przywrócono " + plan.id + ": " + restoreCounts(plan, true) + tail, data);
}

async function runRestore(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  if (text(input, "plan_id") !== "") return applyRestore(input, context, git);
  if (text(input, "checkpoint_id") === "") throw new ToolError("invalid_argument", "Polecenie restore wymaga pola checkpoint_id (podgląd) albo plan_id (wykonanie).");
  return previewRestore(input, context, git, await git.resolve(input["repo"], "write"));
}

/** Punkty do usunięcia: wskazane identyfikatory albo wszystkie poza `keep` najnowszymi. */
function deletionTargets(input: Input, all: Checkpoint[]): Checkpoint[] {
  const ids = list(input, "checkpoint_ids");
  const keep = input["keep"];
  if (ids.length > 0 === (typeof keep === "number")) throw new ToolError("invalid_argument", "Polecenie delete wymaga dokładnie jednego z pól: checkpoint_ids albo keep (podgląd), albo pola plan_id (wykonanie).");
  if (typeof keep === "number") return all.slice(keep);
  const missing = ids.filter((id) => !all.some((entry) => entry.id === id));
  if (missing.length > 0) throw new ToolError("not_found", "Nie ma punktów kontrolnych: " + missing.join(", ") + ".", "Wykaz: GitCheckpoint action=list.");
  return all.filter((entry) => ids.includes(entry.id));
}

async function previewDelete(input: Input, context: ToolContext, git: Git, root: string): Promise<ToolResult> {
  const all = await listCheckpoints(git, root);
  const targets = deletionTargets(input, all);
  if (targets.length === 0) return finish(input, "bez zmian: brak punktów kontrolnych do usunięcia", { root, deleted: 0, remaining: all.length });
  const payload: DeletePlan = { root, entries: targets.map((entry) => ({ id: entry.id, commit: entry.commit })) };
  const summary = "usunięcie punktów kontrolnych: " + String(targets.length) + ", pozostaje " + String(all.length - targets.length);
  const plan = openSafety(context).plans.create({ tool: TOOL, kind: "checkpoint_delete", summary, files: [], payload });
  const lines = [plan.id + " " + summary + " (usunięcia nie da się cofnąć narzędziem)", "wykonanie: GitCheckpoint action=delete plan_id=" + plan.id, ...capped(targets.map((entry) => "  " + entry.id + " " + entry.date.slice(0, 16) + " " + entry.label), SHOWN_FILES)];
  return finish(input, lines.join("\n"), { root, plan_id: plan.id, ids: targets.map((entry) => entry.id), remaining: all.length - targets.length });
}

async function applyDelete(input: Input, context: ToolContext, git: Git): Promise<ToolResult> {
  const plan = openSafety(context).plans.redeem<DeletePlan>(text(input, "plan_id"), TOOL).payload;
  const root = await git.resolve(plan.root, "write");
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: plan.entries.map((entry) => entry.id).join(", ") });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na usunięcie punktów kontrolnych.");
  const removed = await deleteRefs(git, root, plan.entries.map((entry) => ({ ref: REF_PREFIX + entry.id, hash: entry.commit })));
  if (!removed) throw new ToolError("plan_stale", "Punkty kontrolne zmieniły się po podglądzie; nic nie usunięto.", "Powtórz podgląd: GitCheckpoint action=delete.");
  context.audit({ event: "checkpoint_delete", count: plan.entries.length });
  const ids = plan.entries.map((entry) => entry.id + " " + entry.commit.slice(0, 7));
  return finish(input, "usunięto punkty kontrolne: " + String(ids.length) + " (" + capped(ids, SHOWN_FILES).join(", ") + ")", { root, action: "delete", deleted: plan.entries });
}

async function runDelete(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  if (text(input, "plan_id") !== "") return applyDelete(input, context, git);
  return previewDelete(input, context, git, await git.resolve(input["repo"], "write"));
}

const CHECKPOINT_ID = { type: "string" as const, pattern: "^cp-[0-9]+$", description: "Identyfikator punktu kontrolnego (cp-N). Domyślnie brak." };

/**
 * Definicja narzędzia GitCheckpoint, które zapisuje migawkę wszystkich zmian drzewa roboczego
 * (także plików nieśledzonych) jako obiekt git poza gałęziami oraz przywraca drzewo robocze do
 * zapisanej migawki w dwóch krokach: podglądu z planem i wykonania z identyfikatorem planu.
 * Zapis migawki nie zmienia historii, indeksu ani plików. Pliki z poświadczeniami są pomijane.
 * Narzędzie zgłasza `ToolError` przy niepoprawnych argumentach, a jego efektem ubocznym jest
 * utworzenie obiektu migawki oraz, przy przywracaniu, zmiana plików drzewa roboczego.
 */
const gitCheckpoint = defineCommandTool({
  name: TOOL,
  description:
    "Punkty kontrolne drzewa roboczego: migawka wszystkich zmian (także plików nieśledzonych) zapisana jako obiekt git poza gałęziami, bez zmiany historii, indeksu i plików. Służy jako punkt powrotu przed ryzykowną zmianą. Przywrócenie przebiega w dwóch krokach: podgląd z planem, potem wykonanie z plan_id; stan sprzed przywrócenia zapisuje kolejny punkt kontrolny, a pliki usuwane trafiają do kosza sesji. Pliki z poświadczeniami są pomijane.",
  sideEffects: "write",
  defaultCommand: "list",
  shared: { ...REPO, ...COMMON },
  commands: {
    create: {
      description: "tworzy punkt kontrolny stanu roboczego",
      properties: { label: { type: "string", maxLength: 200, description: "Etykieta punktu kontrolnego. Domyślnie „punkt kontrolny”." } },
      run: runCreate,
    },
    list: {
      description: "wykaz punktów kontrolnych od najnowszego",
      sideEffects: "read",
      properties: { limit: { type: "integer", minimum: 1, maximum: 500, description: "Najwyżej tyle punktów kontrolnych. Domyślnie 20." } },
      run: runList,
    },
    compare: {
      description: "różnica od punktu kontrolnego do stanu roboczego albo innego punktu",
      sideEffects: "read",
      properties: {
        checkpoint_id: CHECKPOINT_ID,
        against: { type: "string", pattern: "^cp-[0-9]+$", description: "Drugi punkt kontrolny porównania. Domyślnie bieżący stan roboczy." },
        stat: { type: "boolean", description: "Tylko zestawienie zmian zamiast fragmentów. Domyślnie false." },
        context: { type: "integer", minimum: 0, maximum: 100, description: "Liczba wierszy kontekstu. Domyślnie 3." },
        ...PATHS,
      },
      required: ["checkpoint_id"],
      run: runCompare,
    },
    restore: {
      description: "przywraca pliki do stanu punktu kontrolnego: bez plan_id podgląd, z plan_id wykonanie",
      properties: { checkpoint_id: CHECKPOINT_ID, index: { type: "boolean", description: "Przywraca także stan indeksu zapisany w punkcie kontrolnym. Domyślnie false (indeks bez zmian)." }, ...PATHS, ...PLAN },
      run: runRestore,
    },
    delete: {
      description: "usuwa punkty kontrolne: z checkpoint_ids albo keep podgląd, z plan_id wykonanie",
      properties: {
        checkpoint_ids: { type: "array", items: { type: "string", pattern: "^cp-[0-9]+$" }, minItems: 1, maxItems: 200, description: "Identyfikatory punktów kontrolnych do usunięcia. Domyślnie brak." },
        keep: { type: "integer", minimum: 0, maximum: 10000, description: "Zostawia tyle najnowszych punktów kontrolnych, starsze usuwa. Domyślnie brak." },
        ...PLAN,
      },
      run: runDelete,
    },
  },
});

export { gitCheckpoint, copyIndex, snapshotTree, createCheckpoint, listCheckpoints, resolveCheckpoint, moveToTrash };
export type { Checkpoint, Snapshot };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
