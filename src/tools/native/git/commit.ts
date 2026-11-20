// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/commit (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie tworzenia rewizji z jawnej listy plików
//   albo ze wszystkich zmian, z komunikatem Conventional Commits, podpisem i stopką
//   autorstwa. Przeprowadza samokontrolę przed zapisem, prowadzi rewizję wszystkich zmian
//   w dwóch krokach, przywraca indeks po błędzie oraz zapamiętuje rewizje sesji.
// Zależności: operacje synchroniczne systemu plików z modułu `node:fs`, procedura `join`
//   z modułu `node:path`, narzędzia rdzenia i warstwy bezpieczeństwa oraz moduły
//   `common`, `checkpoint`, `diff`, `patch`, `policy`, `review`, `runner` i `status`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ToolError, defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { COMMON, INTENDED, PLAN, REPO, alarm, capped, finish, flag, isQuiet, isVerbose, list, signed, text } from "./common.ts";
import type { Input } from "./common.ts";
import { copyIndex } from "./checkpoint.ts";
import { collectFromPatch, saveDiff } from "./diff.ts";
import { totals } from "./patch.ts";
import type { PatchFile } from "./patch.ts";
import { checkBranch, checkMessage, ensureFooter } from "./policy.ts";
import { findingKey, findingLine, gatherChanges, resolveScope, review } from "./review.ts";
import type { Check, Finding, KnownState } from "./review.ts";
import { DIFF_FLAGS, Git } from "./runner.ts";
import { changedPaths } from "./status.ts";
import type { ParsedStatus } from "./status.ts";

interface CommitSpec {
  root: string;
  message: string;
  /** Ścieżki względne rewizji; pusta lista przy rewizji wszystkich zmian. */
  paths: string[];
  all: boolean;
  amend: boolean;
  signoff: boolean;
  intended: string[];
}

interface CommitPlan extends CommitSpec {
  head: string;
  names: string[];
}

/** Zapis rewizji utworzonej w sesji: korzeń repozytorium, skrót, gałąź, znacznik czasu oraz opcjonalny temat i liczba plików. */
interface SessionCommit {
  root: string;
  hash: string;
  branch: string;
  at: number;
  /** Nagłówek komunikatu i liczba plików rewizji; brak w zapisach starszych wersji. */
  subject?: string;
  files?: number;
}

const TOOL = "GitCommit";
const COMMITS_FILE = "git/commits.jsonl";
const GATE_CHECKS: readonly Check[] = ["secrets", "scope", "style", "message", "tests"];
const SHOWN_FILES = 30;

interface RepoState {
  branch: string;
  /** Skrót rewizji HEAD albo pusty napis w repozytorium bez rewizji. */
  head: string;
}

/** Odrzuca rewizję w trakcie operacji git, przy odłączonym HEAD, na gałęzi chronionej i przy niescalonych konfliktach; zwraca gałąź bieżącą i rewizję HEAD. */
async function checkState(git: Git, root: string): Promise<RepoState> {
  const operation = await git.operation(root);
  if (operation !== "") throw new ToolError("permission", "Operacja " + operation + " jest w toku: zapis jest niedostępny.", "Dokończ albo przerwij operację poza narzędziem.");
  const [branch, unmerged, head] = await Promise.all([git.headBranch(root), git.run(root, ["ls-files", "--unmerged", "-z"]), git.head(root)]);
  if (branch === "") throw new ToolError("permission", "HEAD jest odłączony: gałąź docelowa jest nieznana.", "Utwórz gałąź roboczą: GitBranch action=create switch=true.");
  checkBranch(branch, git.settings);
  if (unmerged.replace(/\0+$/, "") !== "") throw new ToolError("permission", "Repozytorium zawiera niescalone konflikty.", "Rozwiąż konflikty przed rewizją.");
  return { branch, head };
}

/** Odrzuca rewizję, gdy wykaz obejmuje pliki z poświadczeniami albo ścieżki chronione polityką. */
function checkFiles(git: Git, root: string, paths: readonly string[]): void {
  const blocked = paths.filter((path) => git.isHidden(root, path));
  if (blocked.length > 0)
    throw new ToolError("permission", "Polityka zabrania rewizji plików z poświadczeniami i ścieżek chronionych: " + capped(blocked, 5).join(", ") + ".", "Usuń plik z listy albo dodaj go do .gitignore.");
}

/** Wykaz rewizji utworzonych w bieżącej sesji odczytany z zapisu w katalogu sesji. */
function sessionCommits(context: ToolContext): SessionCommit[] {
  const path = context.session.path(COMMITS_FILE);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as SessionCommit);
}

function recordCommit(context: ToolContext, entry: SessionCommit): void {
  context.session.write(COMMITS_FILE, [...sessionCommits(context), entry].map((item) => JSON.stringify(item)).join("\n") + "\n");
}

/** Poprawienie rewizji jest dozwolone wyłącznie dla rewizji zapisanej w rejestrze rewizji sesji i nieobecnej w repozytorium zdalnym. */
async function checkAmend(git: Git, root: string, head: string): Promise<void> {
  if (!sessionCommits(git.context).some((entry) => entry.root === root && entry.hash === head))
    throw new ToolError("permission", "Pole amend dotyczy wyłącznie rewizji utworzonej w tej sesji.", "Utwórz nową rewizję.");
  if ((await git.run(root, ["branch", "-r", "--contains", head], { allowFailure: true })).trim() !== "")
    throw new ToolError("permission", "Rewizja jest już w repozytorium zdalnym; pole amend jest niedostępne.", "Utwórz nową rewizję.");
}

/** Czy wywołanie poprawia sam komunikat ostatniej rewizji, bez zmian plików. */
function messageOnly(spec: CommitSpec): boolean {
  return spec.amend && !spec.all && spec.paths.length === 0;
}

interface Gate {
  alarmText: string;
  warnings: Finding[];
}

/** Samokontrola przed rewizją: zwraca alarm dla znalezisk blokujących niepotwierdzonych polem `intended` oraz uwagi. */
async function gate(git: Git, spec: CommitSpec, known: KnownState): Promise<Gate> {
  const changes = messageOnly(spec) ? { files: [], hidden: [] } : await gatherChanges(git, spec.root, "all", [], spec.paths, known);
  const findings = await review(git, spec.root, { changes, checks: new Set(GATE_CHECKS), message: spec.message, scope: resolveScope(spec.root, git.settings.writeScope) });
  const strict = git.settings.reviewStrict;
  const open = findings.filter((finding) => finding.severity === "block" && (!spec.intended.includes(findingKey(finding)) || (strict && finding.type === "sekret")));
  const warnings = findings.filter((finding) => finding.severity === "warn");
  if (open.length === 0) return { alarmText: "", warnings };
  const confirmable = open.filter((finding) => !(strict && finding.type === "sekret")).map(findingKey);
  const instruction = strict && confirmable.length < open.length
    ? "Tryb ścisły: znalezisk sekretów nie można potwierdzić; usuń sekret z plików."
    : "Jeżeli te elementy są zamierzone, powtórz wywołanie z intended=" + JSON.stringify([...new Set(confirmable)]);
  return { alarmText: alarm("SAMOKONTROLA BLOKUJE REWIZJĘ — NIC NIE ZAPISANO", ["Znaleziska blokujące: " + String(open.length), ...open.map(findingLine)], instruction), warnings };
}

/** Kopia indeksu sprzed rewizji w katalogu sesji; brak pliku oznacza indeks pusty. */
function saveIndex(git: Git, directory: string): string {
  const saved = join(git.context.session.area("git"), "index-" + git.context.call.id + "-commit");
  copyIndex(join(directory, "index"), saved);
  return saved;
}

interface Undo {
  head: string;
  savedIndex: string;
  lockPath: string;
  lockExisted: boolean;
}

/** Przywraca indeks sprzed nieudanej rewizji; po udanej zmianie HEAD niczego nie cofa. */
async function rollback(git: Git, root: string, undo: Undo, failure: unknown): Promise<void> {
  try {
    if ((await git.head(root)) !== undo.head) return;
    if (failure instanceof ToolError && failure.code === "timeout" && !undo.lockExisted) rmSync(undo.lockPath, { force: true });
    if (!existsSync(undo.savedIndex)) {
      await git.run(root, ["read-tree", "--empty"], { mode: "plumbing" });
      return;
    }
    const tree = (await git.run(root, ["write-tree"], { mode: "plumbing", env: { GIT_INDEX_FILE: undo.savedIndex } })).trim();
    await git.run(root, ["read-tree", tree], { mode: "plumbing" });
  } catch {
    return;
  }
}

async function stageAndCommit(git: Git, spec: CommitSpec): Promise<void> {
  const root = spec.root;
  const specs = git.specs(spec.paths);
  if (spec.all) await git.run(root, ["add", "--all"], { mode: "write" });
  else if (specs.length > 0) await git.run(root, ["add", "--", ...specs], { mode: "write" });
  const staged = (await git.run(root, ["diff", "--cached", "--name-only", "-z", "--no-renames", "--", ...specs])).split("\0").filter((name) => name !== "");
  checkFiles(git, root, staged);
  if (staged.length === 0 && !spec.amend) throw new ToolError("no_match", "Brak zmian do rewizji we wskazanym zakresie.");
  const args = ["commit", "--file=-", ...(spec.signoff ? ["--signoff"] : []), ...(spec.amend ? ["--amend"] : [])];
  if (!spec.all) args.push("--only", ...(specs.length > 0 ? ["--", ...specs] : []));
  await git.run(root, args, { mode: "write", stdin: spec.message, timeoutMs: git.settings.commitTimeoutMs });
}

function settled<T>(result: PromiseSettledResult<T>): T {
  if (result.status === "rejected") throw result.reason;
  return result.value;
}

/** Odczytuje równolegle zmienione ścieżki zakresu i wynik samokontroli; błąd wykazu ścieżek i polityki plików ma pierwszeństwo przed samokontrolą. */
async function inspect(git: Git, spec: CommitSpec, head: string, specs: readonly string[]): Promise<{ status: ParsedStatus | null; names: string[]; checked: Gate }> {
  const pending = messageOnly(spec) ? null : changedPaths(git, spec.root, specs);
  const known: KnownState = pending === null ? { head } : { head, status: pending.then((found) => found.status) };
  const [found, checked] = await Promise.allSettled([pending, gate(git, spec, known)]);
  const changed = settled(found);
  const names = changed?.paths ?? [];
  if (names.length === 0 && !spec.amend) throw new ToolError("no_match", spec.all ? "Brak zmian do rewizji." : "Brak zmian do rewizji we wskazanym zakresie.");
  checkFiles(git, spec.root, names);
  return { status: changed?.status ?? null, names, checked: settled(checked) };
}

/** Wykonuje rewizję z kopią indeksu do wycofania i zwraca tekst `skrót␞różnica` utworzonej rewizji. */
async function commitWithUndo(git: Git, spec: CommitSpec, head: string): Promise<string> {
  const root = spec.root;
  const directory = await git.gitDirectory(root);
  const lockPath = join(directory, "index.lock");
  const undo: Undo = { head, savedIndex: saveIndex(git, directory), lockPath, lockExisted: existsSync(lockPath) };
  try {
    await stageAndCommit(git, spec);
  } catch (failure) {
    await rollback(git, root, undo, failure);
    throw failure;
  } finally {
    rmSync(undo.savedIndex, { force: true });
  }
  return git.run(root, ["show", ...DIFF_FLAGS, "--no-renames", "--format=%H%x1e", "-U3", "HEAD", "--"]);
}

/** Wiersze dopisywane przy `verbosity=verbose`: pliki rewizji z licznikami, uwagi samokontroli i ścieżka pełnej różnicy. */
function verboseLines(files: readonly PatchFile[], warnings: readonly Finding[], diffPath: string): string[] {
  const listed = capped(
    files.map((file) => "  " + file.path + " " + signed(file.added, file.removed)),
    SHOWN_FILES,
  );
  return [...listed, ...warnings.map(findingLine), ...(diffPath === "" ? [] : ["pełna różnica: " + diffPath])];
}

async function performCommit(git: Git, spec: CommitSpec, input: Input, state: RepoState): Promise<ToolResult> {
  const context = git.context;
  const root = spec.root;
  const { checked } = await inspect(git, spec, state.head, git.specs(spec.paths));
  if (checked.alarmText !== "") return finish(input, checked.alarmText, { root, blocked: true }, true);
  if (spec.amend) await checkAmend(git, root, state.head);
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: root });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na rewizję.");
  const output = await commitWithUndo(git, spec, state.head);
  const cut = output.indexOf("\x1e");
  const hash = output.slice(0, Math.max(cut, 0)).trim();
  const shown = collectFromPatch(git, root, output.slice(cut + 1));
  const sum = totals(shown.files);
  const subject = spec.message.split("\n")[0] ?? "";
  const fileCount = shown.files.length + shown.hidden;
  recordCommit(context, { root, hash, branch: state.branch, at: context.clock.now(), subject, files: fileCount });
  const diffPath = saveDiff(context, shown.raw);
  context.audit({ event: spec.amend ? "commit_amend" : "commit", hash, branch: state.branch, files: fileCount });
  const notes = checked.warnings.length > 0 ? " | uwagi " + String(checked.warnings.length) + " (GitReview)" : "";
  const head = hash.slice(0, 7) + " " + subject;
  const summary = head + " | pliki " + String(fileCount) + " " + signed(sum.added, sum.removed) + " | " + state.branch + notes;
  const body = isQuiet(input) ? head : [summary, ...(isVerbose(input) ? verboseLines(shown.files, checked.warnings, diffPath) : [])].join("\n");
  return finish(input, body, { root, hash, short: hash.slice(0, 7), branch: state.branch, subject, file_count: fileCount, added: sum.added, removed: sum.removed, warnings: checked.warnings, diff_path: diffPath });
}

/** Pierwszy krok rewizji wszystkich zmian: wykaz plików, samokontrola i plan do wykonania. */
async function previewAll(git: Git, spec: CommitSpec, input: Input, head: string): Promise<ToolResult> {
  const root = spec.root;
  const { status, names: paths, checked } = await inspect(git, spec, head, []);
  if (checked.alarmText !== "") return finish(input, checked.alarmText, { root, blocked: true }, true);
  const names = [...paths].sort();
  const untracked = status?.untracked ?? [];
  const payload: CommitPlan = { ...spec, head, names };
  const summary = "rewizja wszystkich zmian: pliki " + String(names.length) + " (nieśledzone " + String(untracked.length) + ")";
  const plan = openSafety(git.context).plans.create({ tool: TOOL, kind: "commit_all", summary, files: names.map((name) => join(root, name)), payload });
  const listed = isQuiet(input) ? [] : [...capped(names, isVerbose(input) ? names.length : SHOWN_FILES).map((name) => "  " + name), ...checked.warnings.map(findingLine)];
  const lines = [plan.id + " " + summary + (checked.warnings.length > 0 ? " | uwagi " + String(checked.warnings.length) : ""), "wykonanie: GitCommit plan_id=" + plan.id, ...listed];
  return finish(input, lines.join("\n"), { root, plan_id: plan.id, files: names, untracked, warnings: checked.warnings });
}

async function commitPlanned(git: Git, input: Input): Promise<ToolResult> {
  const plan = openSafety(git.context).plans.redeem<CommitPlan>(text(input, "plan_id"), TOOL).payload;
  const root = await git.resolve(plan.root, "write");
  const [state, changed] = await Promise.all([checkState(git, root), changedPaths(git, root)]);
  const names = [...changed.paths].sort();
  if (state.head !== plan.head || names.join("\0") !== plan.names.join("\0"))
    throw new ToolError("plan_stale", "Stan repozytorium zmienił się po podglądzie; plan utracił ważność.", "Powtórz podgląd: GitCommit all=true.");
  return performCommit(git, plan, input, state);
}

async function runCommit(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  if (text(input, "plan_id") !== "") return commitPlanned(git, input);
  const files = list(input, "files");
  const all = flag(input, "all");
  const amend = flag(input, "amend");
  if (files.length > 0 === all && !(amend && !all)) throw new ToolError("invalid_argument", "Wymagane jest dokładnie jedno z pól: files (jawna lista plików) albo all=true.");
  const root = await git.resolve(input["repo"], "write");
  const message = ensureFooter(checkMessage(text(input, "message"), git.settings));
  const state = await checkState(git, root);
  const spec: CommitSpec = { root, message, paths: git.relativePaths(root, files, "write"), all, amend, signoff: flag(input, "signoff", true), intended: list(input, "intended") };
  return all ? previewAll(git, spec, input, state.head) : performCommit(git, spec, input, state);
}

/**
 * Definicja narzędzia GitCommit, które tworzy rewizję z jawnej listy plików albo ze wszystkich
 * zmian (w dwóch krokach: podgląd i wykonanie z identyfikatorem planu), z komunikatem zgodnym z
 * Conventional Commits oraz stopkami podpisu i autorstwa. Przed zapisem wykonywana jest
 * samokontrola różnic; narzędzie odmawia na gałęziach chronionych, dla plików z poświadczeniami,
 * przy odłączonym HEAD, w trakcie operacji git i przy konfliktach. Wynikiem jest opis utworzonej
 * rewizji lub plan do potwierdzenia, błędy są zgłaszane jako `ToolError`, a efektem ubocznym jest
 * nowa rewizja w repozytorium; w razie błędu indeks jest przywracany.
 */
const gitCommit = defineTool<Input>({
  name: TOOL,
  description:
    "Tworzy rewizję z jawnej listy plików (files) albo ze wszystkich zmian (all=true), z komunikatem Conventional Commits, podpisem Signed-off-by i stopką autorstwa agenta (Co-Authored-By). Rewizja wszystkich zmian przebiega w dwóch krokach: podgląd z wykazem plików i planem, potem wykonanie z plan_id. Przed zapisem działa samokontrola: sekret, plik poza zakresem zapisu albo znacznik konfliktu wstrzymuje rewizję alarmem z plikiem i wierszem. Odmawia na gałęziach chronionych, dla plików z poświadczeniami, przy odłączonym HEAD, w trakcie operacji git i przy konfliktach; błąd przywraca indeks. Haki repozytorium są wykonywane; wysyłanie do repozytorium zdalnego i przepisywanie historii nie są dostępne.",
  sideEffects: "write",
  inputSchema: {
    type: "object",
    properties: {
      ...REPO,
      message: { type: "string", maxLength: 10000, description: "Komunikat rewizji (Conventional Commits: typ(zakres): temat). Domyślnie brak (wymagany poza wykonaniem planu)." },
      files: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 500, description: "Jawna lista plików i katalogów rewizji; wyklucza all. Domyślnie brak." },
      all: { type: "boolean", description: "Rewizja wszystkich zmian (także plików nieśledzonych) w dwóch krokach; wyklucza files. Domyślnie false." },
      amend: { type: "boolean", description: "Poprawia ostatnią rewizję; wyłącznie utworzoną w tej sesji i nieobecną w repozytorium zdalnym. Domyślnie false." },
      signoff: { type: "boolean", description: "Dopisuje stopkę Signed-off-by. Domyślnie true." },
      ...PLAN,
      ...INTENDED,
      ...COMMON,
    },
    additionalProperties: false,
  },
  run: runCommit,
});

export { gitCommit, checkState, checkFiles, sessionCommits };
export type { SessionCommit };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
