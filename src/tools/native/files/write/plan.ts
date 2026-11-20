// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/write/plan (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł obsługuje dwuetapową zmianę wielu plików oraz zamianę masową:
//   ustala zakres plików, wylicza zmiany bez zapisu, sprawdza wymóg odczytu i sumy kontrolne,
//   tworzy podgląd z identyfikatorem planu oraz wykonuje zapisany plan jedną transakcją po
//   ponownym wyliczeniu i porównaniu z podglądem.
// Zależności: moduł `node:path`, klasa błędu i typy z sektora rdzenia narzędzi, funkcje
//   bezpieczeństwa i składni z programu bezpieczeństwa oraz moduły `common`, `compute`,
//   `steps` i `pycheck` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { resolve, sep } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { ToolContext, ToolResult } from "../../core/index.ts";
import { checkSyntax, describeProblem, newProblems, openSafety, sha256 } from "../../safety/index.ts";
import type { FileEdit } from "../../safety/index.ts";
import { checkFresh, commit, commonRoot, diffSample, loadFile, outcomeResult, readWriteSettings, requireWrite, stringList, validateMode, contentFor } from "./common.ts";
import type { LoadedFile, ValidateMode, WriteSettings } from "./common.ts";
import { changedNames, computeChange, leftoverReferences, stepNotes } from "./compute.ts";
import type { FileComputation } from "./compute.ts";
import { CHANGE_PROPERTIES, parseSpec } from "./steps.ts";
import type { ChangeSpec } from "./steps.ts";
import { syntaxRunner } from "./pycheck.ts";

/** Zmiana planu: opis zmiany oraz plik, którego dotyczy; `file: null` oznacza wszystkie pliki zakresu. */
interface PlannedOp {
  file: string | null;
  raw: Record<string, unknown>;
}

/** Treść planu zapisana w sesji: wystarcza do ponownego wyliczenia dokładnie tych samych zmian. */
interface PlanPayload {
  files: string[];
  ops: PlannedOp[];
  intended: string[];
  validate: ValidateMode;
  /** Skrót nowej treści każdego zmienianego pliku z chwili podglądu. */
  expected: Record<string, string>;
  /** Skrót treści każdego zmienianego pliku sprzed zmiany, potwierdzony odczytem albo sumą kontrolną w podglądzie. */
  sources: Record<string, string>;
}

/** Wynik wyliczenia planu: zmiany plików, łączna liczba zamian oraz liczba plików pominiętych. */
interface Computed {
  changes: FileComputation[];
  replaced: number;
  skippedFiles: number;
}

const SKIPPED_DIRECTORIES: readonly string[] = ["node_modules", ".git", "dist", "build", "target", ".venv", "__pycache__"];
const FILES_SHOWN = 12;
const UNREAD_SHOWN = 8;
const PROGRESS_EVERY = 25;
const CHANGE_FIELDS = Object.keys(CHANGE_PROPERTIES);

function globFiles(context: ToolContext, pattern: string, root: string, settings: WriteSettings): string[] {
  const found: string[] = [];
  for (const path of new Bun.Glob(pattern).scanSync({ cwd: root, onlyFiles: true, absolute: true, followSymlinks: false })) {
    if (path.split(sep).some((part) => SKIPPED_DIRECTORIES.includes(part))) continue;
    found.push(path);
    if (found.length > settings.massMaxFiles) throw new ToolError("too_many_files", "Wzorzec obejmuje ponad " + String(settings.massMaxFiles) + " plików.", "Zawęź glob albo path.");
  }
  return context.guard.partition(found.sort(), context.cwd)[0];
}

/** Pliki zakresu planu: wymienione wprost, wskazane wzorcem i plik podstawowy wywołania. */
function scopeFiles(input: Record<string, unknown>, context: ToolContext, settings: WriteSettings): string[] {
  const listed = [...(typeof input["file_path"] === "string" ? [input["file_path"]] : []), ...(stringList(input["files"]) ?? [])].map((path) => context.guard.check("write", path, context.cwd));
  const root = context.guard.check("read", typeof input["path"] === "string" ? input["path"] : context.cwd, context.cwd);
  const matched = typeof input["glob"] === "string" ? globFiles(context, input["glob"], root, settings) : [];
  const files = [...new Set([...listed, ...matched])];
  if (files.length > settings.massMaxFiles) throw new ToolError("too_many_files", "Zakres obejmuje " + String(files.length) + " plików, limit to " + String(settings.massMaxFiles) + ".");
  return files;
}

function pickChange(raw: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(raw).filter(([name, value]) => CHANGE_FIELDS.includes(name) && value !== undefined && value !== null));
}

/** Zmiany planu z listy `edits` albo z pól wywołania; pozycja z `file_path` dotyczy jednego pliku. */
function plannedOps(input: Record<string, unknown>, context: ToolContext, settings: WriteSettings): PlannedOp[] {
  const items = input["edits"];
  if (!Array.isArray(items)) {
    if (typeof input["new_string"] !== "string") throw new ToolError("invalid_argument", "Plan wymaga zmiany: pól old_string i new_string albo listy edits.");
    const { expected_count: _total, ...single } = pickChange(input);
    return [{ file: null, raw: single }];
  }
  if (items.length > settings.maxEdits) throw new ToolError("invalid_argument", "Lista edits ma " + String(items.length) + " pozycji, limit to " + String(settings.maxEdits) + ".");
  return items.map((item) => {
    const raw = item as Record<string, unknown>;
    return { file: typeof raw["file_path"] === "string" ? context.guard.check("write", raw["file_path"], context.cwd) : null, raw: pickChange(raw) };
  });
}

/** Zmiany dotyczące pliku; zmiana obejmująca wiele plików pomija pliki bez dopasowania i domyślnie zamienia wszystkie wystąpienia. */
function specsFor(path: string, ops: readonly PlannedOp[], broadcast: boolean): ChangeSpec[] {
  const specs: ChangeSpec[] = [];
  ops.forEach((op, index) => {
    if (op.file !== null && op.file !== path) return;
    const spec = parseSpec(op.raw, "edits[" + String(index) + "]: ");
    if (op.file === null && broadcast) {
      spec.on_missing = "skip";
      if (spec.occurrence === undefined && spec.old_string !== undefined && spec.old_string !== "") spec.replace_all = true;
    }
    specs.push(spec);
  });
  return specs;
}

/** Wczytuje plik zakresu; w zmianie wielu plików plik binarny, zbyt duży albo katalog jest pomijany (`null`). */
function loadPlanned(context: ToolContext, path: string, settings: WriteSettings, broadcast: boolean): LoadedFile | null {
  try {
    const file = loadFile(context, path, settings);
    if (!file.exists) throw new ToolError("not_found", "Plik nie istnieje: " + path + ".");
    return file;
  } catch (failure) {
    if (broadcast && failure instanceof ToolError && ["binary", "too_large", "is_directory"].includes(failure.code)) return null;
    throw failure;
  }
}

function pause(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}

/** Wylicza zmiany planu bez zapisu; ten sam przebieg służy podglądowi i wykonaniu. Co partię plików oddaje sterowanie, aby zatrzymanie zadania działało w trakcie wyliczania. */
async function computePlan(context: ToolContext, settings: WriteSettings, files: readonly string[], ops: readonly PlannedOp[]): Promise<Computed> {
  const all = [...new Set([...files, ...ops.flatMap((op) => (op.file === null ? [] : [op.file]))])];
  const broadcast = all.length > 1;
  const computed: Computed = { changes: [], replaced: 0, skippedFiles: 0 };
  for (const [order, path] of all.entries()) {
    if (order > 0 && order % PROGRESS_EVERY === 0) {
      context.emit("wyliczanie zmian: " + String(order) + "/" + String(all.length) + " plików");
      await pause();
    }
    if (context.signal.aborted) throw new ToolError("stopped", "Zatrzymano przed zapisem; pliki bez zmian.");
    const specs = specsFor(path, ops, broadcast);
    if (specs.length === 0) continue;
    const file = loadPlanned(context, path, settings, broadcast);
    if (file === null) {
      computed.skippedFiles += 1;
      continue;
    }
    const change = computeChange(file, specs, { allowRemoval: true });
    if (change.step.replaced === 0 || change.after === file.text) continue;
    computed.changes.push(change);
    computed.replaced += change.step.replaced;
  }
  return computed;
}

function toEdits(changes: readonly FileComputation[]): FileEdit[] {
  return changes.map((change) => ({ path: change.file.path, content: contentFor(change.file, change.after), target: change.target }));
}

function beforeMap(changes: readonly FileComputation[]): Map<string, string | null> {
  return new Map(changes.map((change) => [change.file.path, change.file.text]));
}

async function plannedProblems(context: ToolContext, changes: readonly FileComputation[]): Promise<string[]> {
  const runner = syntaxRunner(context);
  const rows: string[] = [];
  for (const change of changes) {
    const fresh = newProblems(await checkSyntax(change.file.path, change.file.text, runner), await checkSyntax(change.file.path, change.after, runner));
    for (const problem of fresh) rows.push(describeProblem(change.file.path, problem));
  }
  return rows;
}

function totals(changes: readonly FileComputation[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const change of changes) {
    for (const line of diffSample(change.file.text, change.after, Number.MAX_SAFE_INTEGER, null)) {
      if (line.startsWith("+")) added += 1;
      else removed += 1;
    }
  }
  return { added, removed };
}

function fileRows(changes: readonly FileComputation[], limit: number): string[] {
  const root = commonRoot(changes.map((change) => change.file.path));
  const rows = changes.slice(0, limit).map((change) => "  " + change.file.path.slice(root.length) + " " + String(change.step.replaced));
  if (changes.length > limit) rows.push("  … i " + String(changes.length - limit) + " kolejnych plików");
  return [root, ...rows];
}

function sampleRows(changes: readonly FileComputation[], max: number): string[] {
  const root = commonRoot(changes.map((change) => change.file.path));
  const rows: string[] = [];
  let left = max;
  for (const change of changes) {
    if (left <= 0) break;
    const sample = diffSample(change.file.text, change.after, Number.MAX_SAFE_INTEGER, null).slice(0, left);
    rows.push("@ " + change.file.path.slice(root.length), ...sample);
    left -= sample.length;
  }
  return rows;
}

function mergedNotes(changes: readonly FileComputation[]): string[] {
  const regions = changes.reduce((sum, change) => sum + change.step.skippedRegions, 0);
  const partial = changes.reduce((sum, change) => sum + change.step.skippedPartial, 0);
  const first = changes[0];
  if (first === undefined) return [];
  return stepNotes({ ...first.step, skippedRegions: regions, skippedPartial: partial, mode: "exact" });
}

function requireCount(input: Record<string, unknown>, replaced: number): void {
  const expected = input["expected_count"];
  if (typeof expected === "number" && expected !== replaced) throw new ToolError("count_mismatch", "Zmian jest " + String(replaced) + ", oczekiwano " + String(expected) + ".");
}

/** Sumy kontrolne podane w podglądzie: pole `known` według ścieżki oraz `expect_sha256` dla planu jednego pliku. */
function declaredSums(input: Record<string, unknown>, context: ToolContext, changes: readonly FileComputation[]): Map<string, string> {
  const sums = new Map<string, string>();
  const known = input["known"];
  if (typeof known === "object" && known !== null && !Array.isArray(known)) {
    for (const [path, sum] of Object.entries(known)) {
      if (typeof sum !== "string" || !/^[0-9a-fA-F]{8,64}$/.test(sum)) throw new ToolError("invalid_argument", "known: suma pliku " + path + " musi mieć 8–64 znaki szesnastkowe.");
      sums.set(resolve(context.cwd, path), sum);
    }
  }
  const single = changes.length === 1 ? changes[0] : undefined;
  if (typeof input["expect_sha256"] !== "string") return sums;
  if (single === undefined) throw new ToolError("invalid_argument", "expect_sha256 dotyczy planu jednego pliku.", "Sumy wielu plików podaj w polu known.");
  sums.set(single.file.path, input["expect_sha256"]);
  return sums;
}

/** Wymóg odczytu przed zmianą dla każdego zmienianego pliku planu; wszystkie braki zgłasza jednym błędem. */
function requireFresh(context: ToolContext, changes: readonly FileComputation[], sums: ReadonlyMap<string, string | undefined>, settings: WriteSettings): void {
  const failed: string[] = [];
  let first: ToolError | null = null;
  for (const change of changes) {
    try {
      checkFresh(context, change.file, sums.get(change.file.path), settings);
    } catch (failure) {
      if (!(failure instanceof ToolError) || !["not_read", "stale"].includes(failure.code)) throw failure;
      first ??= failure;
      failed.push(change.file.path);
    }
  }
  if (first === null) return;
  if (failed.length === 1) throw first;
  const root = commonRoot(failed);
  const rest = failed.length > UNREAD_SHOWN ? " … i " + String(failed.length - UNREAD_SHOWN) + " kolejnych" : "";
  const names = failed.slice(0, UNREAD_SHOWN).map((path) => path.slice(root.length)).join(", ");
  throw new ToolError(first.code, "Plików bez aktualnego odczytu w tej sesji: " + String(failed.length) + " w " + root + ": " + names + rest + ".", "Odczytaj pliki narzędziem Read albo podaj ich sumy w polu known.");
}

/** Podgląd operacji masowej albo wieloplikowej: plan z identyfikatorem, wykaz plików, próbka różnic i pozostawione odwołania. */
async function planEdit(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readWriteSettings(context.env);
  const files = scopeFiles(input, context, settings);
  const ops = plannedOps(input, context, settings);
  if (files.length === 0 && typeof input["glob"] === "string" && ops.every((op) => op.file === null)) throw new ToolError("no_match", "Wzorzec glob " + input["glob"] + " nie obejmuje żadnego pliku.", "Sprawdź wzorzec i pole path; pliki po nazwie znajduje SearchFile.");
  if (files.length === 0 && ops.every((op) => op.file === null)) throw new ToolError("invalid_argument", "Plan wymaga zakresu: file_path, files albo glob.");
  const computed = await computePlan(context, settings, files, ops);
  if (computed.changes.length === 0) throw new ToolError("no_match", "Żaden plik zakresu nie zawiera szukanego fragmentu (plików: " + String(files.length) + ").");
  requireCount(input, computed.replaced);
  requireFresh(context, computed.changes, declaredSums(input, context, computed.changes), settings);
  const intended = stringList(input["intended"]) ?? [];
  const validate = validateMode(input, settings);
  const preview = await commit(context, { summary: "podgląd planu", edits: toEdits(computed.changes), before: beforeMap(computed.changes), intended, validate, preview: true });
  if (preview.outcome.status === "blocked") return outcomeResult(preview, "");
  const problems = validate === "reject" ? await plannedProblems(context, computed.changes) : [];
  if (problems.length > 0) return { text: "PLAN ODRZUCONY: zmiana wprowadza nowy błąd składni, plan nie powstał.\n" + problems.map((row) => "  " + row).join("\n"), isError: true, data: { status: "rejected", problems } };
  const paths = computed.changes.map((change) => change.file.path);
  const expected = Object.fromEntries(computed.changes.map((change) => [change.file.path, sha256(change.after)]));
  const sources = Object.fromEntries(computed.changes.map((change) => [change.file.path, change.file.sha256 ?? ""]));
  const count = totals(computed.changes);
  const summary = "plików " + String(paths.length) + ", zmian " + String(computed.replaced) + " (+" + String(count.added) + " -" + String(count.removed) + ")";
  const plan = openSafety(context).plans.create<PlanPayload>({ tool: context.call.tool, kind: paths.length > 1 ? "mass" : "single", summary, files: paths, payload: { files, ops, intended, validate, expected, sources } });
  const leftovers = await leftoverReferences(context, changedNames(computed.changes.map((change) => change.step)), paths);
  const lines = [
    plan.id + ": " + summary + "; nic nie zapisano — wykonanie: action=apply plan_id=" + plan.id,
    ...leftovers,
    ...fileRows(computed.changes, FILES_SHOWN),
    ...mergedNotes(computed.changes),
    ...(computed.skippedFiles > 0 ? ["pominięto pliki binarne albo zbyt duże: " + String(computed.skippedFiles)] : []),
    ...sampleRows(computed.changes, settings.diffLines * 2),
  ];
  return { text: lines.join("\n"), data: { status: "planned", plan_id: plan.id, files: paths, replaced: computed.replaced, added: count.added, removed: count.removed } };
}

/** Wykonanie planu: ponowne wyliczenie, porównanie z podglądem i zapis wszystkich plików jedną transakcją. */
async function applyEdit(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readWriteSettings(context.env);
  const plan = openSafety(context).plans.redeem<PlanPayload>(String(input["plan_id"]), context.call.tool);
  const computed = await computePlan(context, settings, plan.payload.files, plan.payload.ops);
  const drifted = computed.changes.filter((change) => plan.payload.expected[change.file.path] !== sha256(change.after)).map((change) => change.file.path);
  if (drifted.length > 0 || computed.changes.length !== Object.keys(plan.payload.expected).length) throw new ToolError("plan_stale", "Wynik planu " + plan.id + " różni się od podglądu: " + drifted.join(", ") + ".", "Wykonaj podgląd ponownie.");
  requireFresh(context, computed.changes, new Map(Object.entries(plan.payload.sources ?? {})), settings);
  const paths = computed.changes.map((change) => change.file.path);
  await requireWrite(context, paths, settings);
  const result = await commit(context, { summary: "wykonanie " + plan.id + ": " + plan.summary, edits: toEdits(computed.changes), before: beforeMap(computed.changes), intended: plan.payload.intended, validate: plan.payload.validate, preview: false });
  const operation = result.outcome.operation;
  if (result.outcome.status !== "applied" || operation === null) return outcomeResult(result, plan.id);
  const added = operation.files.reduce((sum, file) => sum + file.added, 0);
  const removed = operation.files.reduce((sum, file) => sum + file.removed, 0);
  const leftovers = await leftoverReferences(context, changedNames(computed.changes.map((change) => change.step)), paths);
  const lines = ["OK " + plan.id + " plików " + String(paths.length) + " zmian " + String(computed.replaced) + " +" + String(added) + " -" + String(removed) + " op=" + operation.id, ...leftovers];
  if (input["verbosity"] !== "quiet") lines.push(...fileRows(computed.changes, FILES_SHOWN));
  if (result.warnings.length > 0) lines.push("UWAGA składnia: " + result.warnings.join("; "));
  return { text: lines.join("\n"), data: { status: "applied", operation: operation.id, files: paths, replaced: computed.replaced, added, removed, diffPath: operation.diffPath } };
}

export { applyEdit, planEdit };
export type { PlanPayload };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
