// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/branch (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie zarządzania gałęziami i drzewami
//   roboczymi repozytorium: wykaz ze śledzeniem i znacznikiem gałęzi chronionych,
//   tworzenie, przełączanie, zmianę nazwy, usuwanie w dwóch krokach z kopią odwołania,
//   dodawanie i wykaz drzew roboczych oraz obsługę kosza odwołań.
// Zależności: operacja `existsSync` z modułu `node:fs`, narzędzia rdzenia i warstwy
//   bezpieczeństwa oraz moduły `common`, `checkpoint`, `policy`, `refs`, `runner`
//   i `status` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync } from "node:fs";
import { ToolError, defineCommandTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { COMMON, INTENDED, PLAN, REPO, alarm, capped, finish, flag, isQuiet, isVerbose, list, text } from "./common.ts";
import type { Input } from "./common.ts";
import { createCheckpoint } from "./checkpoint.ts";
import { isProtectedBranch } from "./policy.ts";
import { deleteRefs, listRefs } from "./refs.ts";
import type { RefEntry } from "./refs.ts";
import { Git } from "./runner.ts";
import { changedPaths } from "./status.ts";

/** Pozycja wykazu gałęzi: nazwa, znacznik gałęzi bieżącej, skrót, gałąź zdalna, stan śledzenia, data, temat oraz znaczniki scalenia z HEAD i ochrony. */
interface BranchEntry {
  name: string;
  current: boolean;
  hash: string;
  upstream: string;
  track: string;
  date: string;
  subject: string;
  merged: boolean;
  protected: boolean;
}

interface PurgePlan {
  root: string;
  entries: Array<{ ref: string; name: string; hash: string }>;
}

interface DeletePlan {
  root: string;
  name: string;
  hash: string;
  merged: boolean;
}

const TOOL = "GitBranch";
/** Przedrostek odwołań kosza przechowującego kopie usuniętych gałęzi oraz wpisów schowka. */
const TRASH_PREFIX = "refs/danaco/trash/";
const BRANCH_FORMAT = ["%(HEAD)", "%(refname:short)", "%(objectname:short)", "%(upstream:short)", "%(upstream:track,nobracket)", "%(committerdate:short)", "%(contents:subject)"].join("\x1f");
const SHOWN_FILES = 20;
const SHOWN_REFERENCES = 5;

async function mergedBranches(git: Git, root: string): Promise<Set<string>> {
  const output = await git.run(root, ["branch", "--merged", "HEAD", "--format=%(refname:short)"], { allowFailure: true });
  return new Set(output.split("\n").filter((name) => name !== ""));
}

/** Wykaz gałęzi lokalnych ze stanem scalenia z HEAD oraz znacznikiem gałęzi chronionej. */
async function listBranches(git: Git, root: string): Promise<BranchEntry[]> {
  const [merged, output] = await Promise.all([mergedBranches(git, root), git.run(root, ["for-each-ref", "--format=" + BRANCH_FORMAT, "refs/heads"])]);
  return output.split("\n").filter((line) => line !== "").map((line) => {
    const [head = "", name = "", hash = "", upstream = "", track = "", date = "", subject = ""] = line.split("\x1f");
    return { name, current: head === "*", hash, upstream, track, date, subject, merged: merged.has(name), protected: isProtectedBranch(name, git.settings) };
  });
}

function trackMark(entry: BranchEntry): string {
  if (entry.upstream === "") return "";
  if (entry.track === "gone") return " [zdalna usunięta]";
  const ahead = /ahead (\d+)/.exec(entry.track)?.[1] ?? "0";
  const behind = /behind (\d+)/.exec(entry.track)?.[1] ?? "0";
  return " ↑" + ahead + " ↓" + behind;
}

function branchLine(entry: BranchEntry, quiet: boolean): string {
  const head = (entry.current ? "* " : "  ") + entry.name;
  if (quiet) return head;
  return head + trackMark(entry) + " " + entry.hash + " " + entry.date + " " + entry.subject + (entry.protected ? " [chroniona]" : "");
}

async function runList(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const entries = await listBranches(git, root);
  const folded = isVerbose(input) ? [] : entries.filter((entry) => entry.merged && !entry.current && !entry.protected);
  const shown = entries.filter((entry) => !folded.includes(entry)).sort((left, right) => Number(right.current) - Number(left.current));
  const lines = shown.map((entry) => branchLine(entry, isQuiet(input)));
  if (folded.length > 0) lines.push("scalone z HEAD: " + String(folded.length) + " (verbosity=verbose rozwija)");
  if (isVerbose(input)) lines.push("chronione: " + git.settings.protectedBranches.join(", "));
  if (entries.length === 0) lines.push("brak gałęzi lokalnych");
  return finish(input, lines.join("\n"), { root, current: entries.find((entry) => entry.current)?.name ?? "", branches: entries, protected_patterns: git.settings.protectedBranches });
}

/** Pełny skrót rewizji początkowej: pole `start_point` albo HEAD; pusty napis w repozytorium bez rewizji. */
async function startCommit(git: Git, root: string, start: string): Promise<string> {
  return start === "" ? git.head(root) : git.commitOf(root, start, "start_point");
}

async function runCreate(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"], "write");
  const [name, base, previous] = await Promise.all([git.branchName(root, text(input, "name")), startCommit(git, root, text(input, "start_point")), git.headBranch(root)]);
  const switchTo = flag(input, "switch");
  const origin = base === "" ? [] : [base];
  await git.run(root, switchTo ? ["switch", "-c", name, ...origin] : ["branch", name, ...origin], { mode: "write" });
  const hash = base.slice(0, 7);
  const current = switchTo ? name : previous;
  context.audit({ event: "branch_create", name });
  return finish(input, "utworzono " + name + (hash === "" ? "" : " z " + hash) + (switchTo ? " | bieżąca: " + current : ""), { root, action: "create", name, hash, current });
}

async function dirtyFiles(git: Git, root: string): Promise<string[]> {
  const { status } = await changedPaths(git, root);
  return [...new Set([...status.staged, ...status.unstaged, ...status.conflicts].map((entry) => entry.path))];
}

async function runSwitch(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"], "write");
  const name = await git.branchName(root, text(input, "name"));
  const previous = await git.headBranch(root);
  const dirty = await dirtyFiles(git, root);
  const intended = list(input, "intended");
  const withCheckpoint = flag(input, "checkpoint");
  if (dirty.length > 0 && !withCheckpoint && !dirty.every((path) => intended.includes(path))) {
    const instruction = "Powtórz z checkpoint=true (punkt kontrolny przed przełączeniem) albo z intended=" + JSON.stringify(dirty);
    return finish(input, alarm("PRZEŁĄCZENIE GAŁĘZI PRZY NIEZAPISANYCH ZMIANACH — NIC NIE ZMIENIONO", ["Cel: " + name, "Zmienione pliki: " + String(dirty.length), ...capped(dirty, SHOWN_FILES).map((path) => "  - " + path)], instruction), { root, blocked: true, dirty }, true);
  }
  const checkpoint = withCheckpoint && dirty.length > 0 ? await createCheckpoint(git, root, "przed przełączeniem na " + name) : null;
  await git.run(root, ["switch", "--no-guess", name], { mode: "write" });
  const current = await git.headBranch(root);
  context.audit({ event: "branch_switch", name, previous });
  const note = checkpoint === null ? "" : " | punkt kontrolny " + checkpoint.id;
  return finish(input, "przełączono na " + current + (previous === "" ? "" : " (z " + previous + ")") + note, { root, action: "switch", name, current, previous, checkpoint: checkpoint?.id ?? null });
}

/** Pozostawione odwołania do nazwy gałęzi w plikach śledzonych (konfiguracja, dokumentacja, skrypty). */
async function references(git: Git, root: string, name: string): Promise<string[]> {
  const found = await git.exec(root, ["grep", "-n", "-I", "-F", "-e", name]);
  if (found.code !== 0) return [];
  return found.stdout.split("\n").filter((line) => line !== "").map((line) => line.split(":").slice(0, 2).join(":"));
}

function referenceNote(name: string, found: string[]): string {
  return found.length === 0 ? "" : "pozostałe odwołania do „" + name + "”: " + String(found.length) + " (" + capped(found, SHOWN_REFERENCES).join(", ") + ")";
}

async function existingBranch(git: Git, root: string, value: string): Promise<{ name: string; hash: string }> {
  const name = await git.branchName(root, value);
  const hash = (await git.run(root, ["rev-parse", "--verify", "--quiet", "refs/heads/" + name], { allowFailure: true })).trim();
  if (hash === "") throw new ToolError("not_found", "Nie ma gałęzi lokalnej " + name + ".", "Wykaz: GitBranch action=list.");
  if (isProtectedBranch(name, git.settings)) throw new ToolError("permission", "Gałąź " + name + " jest chroniona polityką repozytorium.");
  return { name, hash };
}

async function previewDelete(input: Input, git: Git, root: string): Promise<ToolResult> {
  if (text(input, "name") === "") throw new ToolError("invalid_argument", "Polecenie delete wymaga pola name (podgląd) albo plan_id (wykonanie).", "Wykaz gałęzi: GitBranch action=list.");
  const { name, hash } = await existingBranch(git, root, text(input, "name"));
  const [current, mergedNames, found] = await Promise.all([git.headBranch(root), mergedBranches(git, root), references(git, root, name)]);
  if (current === name) throw new ToolError("invalid_argument", "Nie można usunąć gałęzi bieżącej.", "Przełącz gałąź: GitBranch action=switch.");
  const merged = mergedNames.has(name);
  const ahead = merged ? 0 : Number((await git.run(root, ["rev-list", "--count", "HEAD.." + hash], { allowFailure: true })).trim() || 0);
  const payload: DeletePlan = { root, name, hash, merged };
  const summary = "usunięcie gałęzi " + name + " (" + hash.slice(0, 7) + ")";
  const plan = openSafety(git.context).plans.create({ tool: TOOL, kind: "branch_delete", summary, files: [], payload });
  const state = merged ? "scalona z HEAD" : "NIESCALONA: rewizje spoza HEAD " + String(ahead) + "; wykonanie wymaga intended=" + JSON.stringify([name]);
  const lines = [plan.id + " " + summary + ": " + state, "wykonanie: GitBranch action=delete plan_id=" + plan.id, referenceNote(name, found)].filter((line) => line !== "");
  return finish(input, lines.join("\n"), { root, plan_id: plan.id, name, hash, merged, ahead, references: found });
}

async function applyDelete(input: Input, context: ToolContext, git: Git): Promise<ToolResult> {
  const plans = openSafety(context).plans;
  const peeked = plans.peek<DeletePlan>(text(input, "plan_id")).payload;
  if (!peeked.merged && !list(input, "intended").includes(peeked.name)) {
    const instruction = "Jeżeli usunięcie jest zamierzone, powtórz wywołanie z intended=" + JSON.stringify([peeked.name]);
    return finish(input, alarm("USUNIĘCIE GAŁĘZI NIESCALONEJ — NIC NIE USUNIĘTO", ["Gałąź: " + peeked.name + " (" + peeked.hash.slice(0, 7) + ")", "Rewizje tej gałęzi nie są osiągalne z HEAD."], instruction), { blocked: true, name: peeked.name }, true);
  }
  const plan = plans.redeem<DeletePlan>(text(input, "plan_id"), TOOL).payload;
  const root = await git.resolve(plan.root, "write");
  const current = await existingBranch(git, root, plan.name);
  if (current.hash !== plan.hash) throw new ToolError("plan_stale", "Gałąź " + plan.name + " zmieniła się po podglądzie; plan utracił ważność.", "Powtórz podgląd: GitBranch action=delete.");
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: plan.name });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na usunięcie gałęzi.");
  const backup = TRASH_PREFIX + plan.name;
  await git.run(root, ["update-ref", backup, plan.hash], { mode: "plumbing" });
  await git.run(root, ["branch", "-D", plan.name], { mode: "plumbing" });
  context.audit({ event: "branch_delete", name: plan.name, hash: plan.hash, backup });
  const found = await references(git, root, plan.name);
  const lines = ["usunięto gałąź " + plan.name + " (" + plan.hash.slice(0, 7) + ") | kopia: " + backup + " | przywrócenie: GitBranch action=create name=" + plan.name + " start_point=" + plan.hash.slice(0, 12), referenceNote(plan.name, found)];
  return finish(input, lines.filter((line) => line !== "").join("\n"), { root, action: "delete", name: plan.name, hash: plan.hash, backup, references: found });
}

async function runDelete(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  if (text(input, "plan_id") !== "") return applyDelete(input, context, git);
  return previewDelete(input, git, await git.resolve(input["repo"], "write"));
}

async function runRename(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"], "write");
  const { name } = await existingBranch(git, root, text(input, "name"));
  const renamed = await git.branchName(root, text(input, "new_name"), "new_name");
  if (isProtectedBranch(renamed, git.settings)) throw new ToolError("permission", "Nazwa " + renamed + " należy do gałęzi chronionych.");
  await git.run(root, ["branch", "-m", name, renamed], { mode: "plumbing" });
  context.audit({ event: "branch_rename", name, renamed });
  const found = await references(git, root, name);
  const lines = ["zmieniono nazwę gałęzi " + name + " → " + renamed, referenceNote(name, found)];
  return finish(input, lines.filter((line) => line !== "").join("\n"), { root, action: "rename", name, new_name: renamed, references: found });
}

async function runWorktreeAdd(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"], "write");
  const name = await git.branchName(root, text(input, "name"));
  const path = context.guard.check("write", text(input, "path"), root);
  if (existsSync(path)) throw new ToolError("invalid_argument", "Ścieżka drzewa roboczego już istnieje: " + path + ".");
  const exists = (await git.run(root, ["rev-parse", "--verify", "--quiet", "refs/heads/" + name], { allowFailure: true })).trim() !== "";
  const start = text(input, "start_point");
  const base = start === "" ? [] : [await git.commitOf(root, start, "start_point")];
  await git.run(root, exists ? ["worktree", "add", path, name] : ["worktree", "add", "-b", name, path, ...base], { mode: "write" });
  context.audit({ event: "worktree_add", name });
  return finish(input, "drzewo robocze " + path + " | gałąź " + name + (exists ? "" : " (nowa)"), { root, action: "worktree_add", name, path, created_branch: !exists });
}

async function runWorktreeList(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const blocks = (await git.run(root, ["worktree", "list", "--porcelain"])).split("\n\n").filter((block) => block.trim() !== "");
  const worktrees = blocks.map((block) => {
    const field = (key: string): string => new RegExp("^" + key + " (.*)$", "m").exec(block)?.[1] ?? "";
    const marks = ["bare", "detached", "locked", "prunable"].filter((mark) => new RegExp("^" + mark + "\\b", "m").test(block));
    return { path: field("worktree"), branch: field("branch").replace("refs/heads/", ""), head: field("HEAD").slice(0, 7), marks };
  });
  const lines = worktrees.map((entry) => entry.path + " " + (entry.branch === "" ? "(bez gałęzi)" : entry.branch) + " " + entry.head + (entry.marks.length > 0 ? " [" + entry.marks.join(", ") + "]" : ""));
  return finish(input, lines.join("\n"), { root, worktrees });
}

function trashLine(entry: RefEntry): string {
  return entry.name + " " + entry.hash.slice(0, 7) + " " + entry.date.slice(0, 10) + " " + entry.subject;
}

async function runTrashList(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const entries = await listRefs(git, root, TRASH_PREFIX);
  const lines = entries.length === 0 ? ["kosz odwołań jest pusty"] : [...entries.map(trashLine), "przywrócenie gałęzi: GitBranch action=create name=<nazwa> start_point=<skrót>"];
  return finish(input, (isQuiet(input) ? lines.slice(0, Math.max(entries.length, 1)) : lines).join("\n"), { root, count: entries.length, trash: entries.map((entry) => ({ name: entry.name, hash: entry.hash, date: entry.date, subject: entry.subject })) });
}

async function previewPurge(input: Input, context: ToolContext, git: Git): Promise<ToolResult> {
  const root = await git.resolve(input["repo"], "write");
  const all = await listRefs(git, root, TRASH_PREFIX);
  const names = list(input, "names");
  const missing = names.filter((name) => !all.some((entry) => entry.name === name));
  if (missing.length > 0) throw new ToolError("not_found", "Nie ma w koszu odwołań: " + missing.join(", ") + ".", "Wykaz: GitBranch action=trash_list.");
  const targets = names.length === 0 ? all : all.filter((entry) => names.includes(entry.name));
  if (targets.length === 0) return finish(input, "bez zmian: kosz odwołań jest pusty", { root, purged: 0 });
  const payload: PurgePlan = { root, entries: targets.map((entry) => ({ ref: entry.ref, name: entry.name, hash: entry.hash })) };
  const summary = "opróżnienie kosza odwołań: " + String(targets.length) + ", pozostaje " + String(all.length - targets.length);
  const plan = openSafety(context).plans.create({ tool: TOOL, kind: "trash_purge", summary, files: [], payload });
  const lines = [plan.id + " " + summary + " (usunięcia nie da się cofnąć narzędziem)", "wykonanie: GitBranch action=trash_purge plan_id=" + plan.id, ...capped(targets.map((entry) => "  " + trashLine(entry)), SHOWN_FILES)];
  return finish(input, lines.join("\n"), { root, plan_id: plan.id, names: targets.map((entry) => entry.name), remaining: all.length - targets.length });
}

async function runTrashPurge(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  if (text(input, "plan_id") === "") return previewPurge(input, context, git);
  const plan = openSafety(context).plans.redeem<PurgePlan>(text(input, "plan_id"), TOOL).payload;
  const root = await git.resolve(plan.root, "write");
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: plan.entries.map((entry) => entry.name).join(", ") });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na opróżnienie kosza odwołań.");
  if (!(await deleteRefs(git, root, plan.entries))) throw new ToolError("plan_stale", "Kosz odwołań zmienił się po podglądzie; nic nie usunięto.", "Powtórz podgląd: GitBranch action=trash_purge.");
  context.audit({ event: "trash_purge", count: plan.entries.length });
  const shown = plan.entries.map((entry) => entry.name + " " + entry.hash.slice(0, 7));
  return finish(input, "usunięto z kosza odwołań: " + String(shown.length) + " (" + capped(shown, SHOWN_FILES).join(", ") + ")", { root, action: "trash_purge", purged: plan.entries });
}

const NAME = { type: "string" as const, minLength: 1, maxLength: 200, description: "Nazwa gałęzi. Domyślnie brak." };
const START_POINT = { type: "string" as const, description: "Rewizja początkowa nowej gałęzi. Domyślnie HEAD." };

/**
 * Definicja narzędzia GitBranch, które zarządza gałęziami i drzewami roboczymi repozytorium git:
 * wypisuje gałęzie ze śledzeniem i znacznikiem gałęzi chronionych, tworzy je, przełącza, zmienia ich
 * nazwy oraz usuwa w dwóch krokach, a także dodaje i wypisuje drzewa robocze. Parametry opisuje
 * schemat narzędzia; wynikiem jest zwięzły opis wykonanej operacji. Narzędzie zgłasza `ToolError`
 * przy niepoprawnych argumentach lub odmowie polityki, a jego efektem ubocznym jest zmiana
 * referencji i drzew roboczych repozytorium.
 */
const gitBranch = defineCommandTool({
  name: TOOL,
  description:
    "Zarządza gałęziami i drzewami roboczymi repozytorium git: wykaz ze śledzeniem i znacznikiem gałęzi chronionych, tworzenie, przełączanie, zmiana nazwy, usuwanie w dwóch krokach oraz dodawanie i wykaz drzew roboczych. Przełączenie przy niezapisanych zmianach wstrzymuje alarm; usunięcie gałęzi niescalonej wymaga potwierdzenia, a usunięta gałąź zostaje w kopii odwołania. Gałęzi chronionych nie da się usunąć ani przemianować; wysyłanie i wymuszenia nie są dostępne. Rewizje tworzy GitCommit.",
  sideEffects: "write",
  defaultCommand: "list",
  shared: { ...REPO, ...COMMON },
  commands: {
    list: { description: "wykaz gałęzi lokalnych", sideEffects: "read", run: runList },
    create: {
      description: "tworzy gałąź z rewizji start_point",
      properties: { name: NAME, start_point: START_POINT, switch: { type: "boolean", description: "Przełącza na nową gałąź od razu. Domyślnie false." } },
      required: ["name"],
      run: runCreate,
    },
    switch: {
      description: "przełącza na istniejącą gałąź lokalną",
      properties: { name: NAME, checkpoint: { type: "boolean", description: "Tworzy punkt kontrolny niezapisanych zmian przed przełączeniem. Domyślnie false." }, ...INTENDED },
      required: ["name"],
      run: runSwitch,
    },
    delete: {
      description: "usuwa gałąź lokalną: z name podgląd, z plan_id wykonanie",
      properties: { name: NAME, ...PLAN, ...INTENDED },
      run: runDelete,
    },
    rename: {
      description: "zmienia nazwę gałęzi lokalnej",
      properties: { name: NAME, new_name: { type: "string", minLength: 1, maxLength: 200, description: "Nowa nazwa gałęzi. Domyślnie brak (wymagany)." } },
      required: ["name", "new_name"],
      run: runRename,
    },
    worktree_add: {
      description: "dodaje drzewo robocze dla gałęzi (nowej albo istniejącej)",
      properties: { name: NAME, start_point: START_POINT, path: { type: "string", minLength: 1, description: "Katalog nowego drzewa roboczego. Domyślnie brak (wymagany)." } },
      required: ["name", "path"],
      run: runWorktreeAdd,
    },
    worktree_list: { description: "wykaz drzew roboczych", sideEffects: "read", run: runWorktreeList },
    trash_list: { description: "wykaz kosza odwołań: kopie usuniętych gałęzi i wpisów schowka", sideEffects: "read", run: runTrashList },
    trash_purge: {
      description: "usuwa pozycje kosza odwołań: bez plan_id podgląd, z plan_id wykonanie",
      properties: { names: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 200, description: "Nazwy pozycji kosza do usunięcia. Domyślnie wszystkie." }, ...PLAN },
      run: runTrashPurge,
    },
  },
});

export { gitBranch, listBranches, TRASH_PREFIX };
export type { BranchEntry };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
