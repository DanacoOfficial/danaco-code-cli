// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: lsp/code/rename (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł buduje narzędzie zmiany nazwy symbolu wraz z odwołaniami. Narzędzie działa
//   w dwóch krokach: krok podglądu wyznacza zmiany semantycznie przez serwer języka, a przy jego braku
//   przez zamianę całego identyfikatora w kodzie, składa alarm dla pozycji wymagających potwierdzenia
//   oraz kontrolę kompletności, zaś krok wykonania zapisuje zmiany jedną operacją dziennika z kontrolą
//   składni i diagnostyki po zapisie oraz samoczynnym wycofaniem przy nowym błędzie.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, typ błędu narzędzia, konstruktor
//   narzędzia poleceń i typy narzędzia z sektora rdzenia, operacje analizy wpływu, wyszukiwania i zapisu
//   zmian z sektora bezpieczeństwa oraz moduły rename-edits i services warstwy operacji na kodzie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, statSync } from "node:fs";
import { dirname, relative } from "node:path";
import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../../core/index.ts";
import { WHOLE_STRUCTURE, analyzeImpact, applyChanges, candidateFiles, contextRunner, decodeText, findOccurrences, findReferences, formatReferences, languageOf, lineAt, lineStarts, openSafety, outline, unifiedDiff } from "../../safety/index.ts";
import type { AlarmGroup, ChangeRequest, ImpactItem, ReferenceCategory, ReferenceReport, RegionKind, SyntaxProblem } from "../../safety/index.ts";
import { applyEdits, fieldUses, identifierEdits, isIdentifier, isMember, locateSymbol, mergeEdits, projectRoot, sameFamily, toOffsetEdits } from "./rename-edits.ts";
import type { FilePlan, LocateInput, OffsetEdit, SymbolLocation } from "./rename-edits.ts";
import { LANGUAGE_SERVICE, optionalService } from "./services.ts";
import type { LanguageService, LanguageTextEdit } from "./services.ts";

type Analysis = "semantic" | "text";

/** Treść planu zmiany nazwy zapisana między podglądem a wykonaniem. */
interface RenamePayload {
  file: string;
  oldName: string;
  newName: string;
  root: string;
  scope: string[];
  analysis: Analysis;
  server: string | null;
  files: FilePlan[];
  extra: AlarmGroup[];
}

/** Przygotowany plik do zmiany: ścieżka, treść przed i po zmianie oraz zmiany wyrażone przesunięciami bajtowymi. */
interface Prepared {
  path: string;
  before: string;
  after: string;
  edits: OffsetEdit[];
}

/** Zebrane zmiany: sposób wyznaczenia (semantyczny albo tekstowy), nazwa serwera oraz plany zmian według plików. */
interface Collected {
  analysis: Analysis;
  server: string | null;
  files: FilePlan[];
}

/** Ustawienia narzędzia zmiany nazwy: zgoda na zamianę tekstową, limit liczby plików oraz limit czasu serwera języka. */
interface RenameSettings {
  textFallback: boolean;
  maxFiles: number;
  timeoutMs: number;
}

const TOOL = "CodeRename";
const PREFIX = "DANACO_TOOLS_LSP_RENAME_";
const FILE_BYTES_MAX = 2 * 1024 * 1024;
const FILES_MAX = 500;
const TIMEOUT_S = 20;
const DIFF_LINES = 30;
const FILE_LINES_MAX = 8;
const REFERENCE_LINES = 6;
const DEFINITION_KINDS = new Set(["function", "class", "method", "property", "variable", "type"]);
const EMPTY_COUNTS: Readonly<Record<ReferenceCategory, number>> = { code: 0, import: 0, config: 0, docs: 0, test: 0, filename: 0 };

const INTENDED: JsonSchemaProperty = { type: "array", items: { type: "string", minLength: 1 }, maxItems: 500, description: "Elementy z alarmu potwierdzone jako zamierzone (pliki poza zakresem, kolizje nazw, inne definicje, zmiany inne niż nazwa). Domyślnie brak." };

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function readSettings(context: ToolContext, input: Record<string, unknown>): RenameSettings {
  const number = (name: string, fallback: number): number => {
    const value = Number(context.env[PREFIX + name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  const seconds = typeof input["timeout_s"] === "number" ? input["timeout_s"] : number("TIMEOUT_S", TIMEOUT_S);
  return { textFallback: !["0", "false", "off"].includes((context.env[PREFIX + "TEXT"] ?? "").toLowerCase()), maxFiles: Math.floor(number("MAX_FILES", FILES_MAX)), timeoutMs: Math.round(seconds * 1000) };
}

function readText(path: string): string {
  const text = statSync(path).size > FILE_BYTES_MAX ? null : decodeText(readFileSync(path));
  if (text === null) throw new ToolError("unsupported_file", "Plik " + path + " jest binarny albo zbyt duży do zmiany nazwy.");
  return text;
}

function readTextOrNull(path: string): string | null {
  try {
    return readText(path);
  } catch {
    return null;
  }
}

async function semanticPlans(context: ToolContext, service: LanguageService, file: string, location: SymbolLocation, newName: string, root: string, timeoutMs: number): Promise<Collected | null> {
  context.emit("serwer języka wyznacza odwołania");
  const result = await service.rename({ file, line: location.line, column: location.column, newName, root, timeoutMs, signal: context.signal });
  if (result === null) return null;
  const byPath = new Map<string, LanguageTextEdit[]>();
  for (const edit of result.edits) {
    const path = context.guard.check("write", edit.path, context.cwd);
    byPath.set(path, [...(byPath.get(path) ?? []), edit]);
  }
  const files = [...byPath].map(([path, edits]) => ({ path, edits: toOffsetEdits(path, readText(path), edits) }));
  return { analysis: "semantic", server: result.server, files };
}

/** Pliki zawierające nazwę: wykaz z programu `rg`, a bez niego z przejścia po katalogach. */
async function candidatePaths(context: ToolContext, name: string, root: string, file: string): Promise<string[]> {
  const listed = await candidateFiles(name, [root], contextRunner(context));
  const paths = listed ?? findReferences({ name, roots: [root], guard: context.guard, limit: 5000 }).references.map((reference) => reference.path);
  return [...new Set([file, ...context.guard.partition(paths, context.cwd)[0]])];
}

function regionPlans(paths: readonly string[], file: string, oldName: string, newName: string, regions: ReadonlySet<RegionKind>, member = true): FilePlan[] {
  const plans: FilePlan[] = [];
  for (const path of paths) {
    if (!sameFamily(path, file)) continue;
    const text = readTextOrNull(path);
    const edits = text === null ? [] : identifierEdits(path, text, oldName, newName, regions, member ? [] : fieldUses(path, text, oldName));
    if (edits.length > 0) plans.push({ path, edits });
  }
  return plans;
}

function mergePlans(base: readonly FilePlan[], extra: readonly FilePlan[]): FilePlan[] {
  const merged = new Map(base.map((plan) => [plan.path, plan.edits]));
  for (const plan of extra) merged.set(plan.path, mergeEdits(merged.get(plan.path) ?? [], plan.edits, plan.path));
  return [...merged].map(([path, edits]) => ({ path, edits })).sort((left, right) => left.path.localeCompare(right.path));
}

function extraRegions(input: Record<string, unknown>): Set<RegionKind> {
  const regions = new Set<RegionKind>();
  if (input["include_comments"] === true) regions.add("comment");
  if (input["include_strings"] === true) regions.add("string");
  return regions;
}

/** Wyznacza zmiany: serwerem języka, a gdy jest niedostępny i Operator na to pozwala — zamianą całego identyfikatora w kodzie. */
async function collectPlans(context: ToolContext, input: Record<string, unknown>, file: string, location: SymbolLocation, newName: string, root: string, settings: RenameSettings): Promise<Collected> {
  const requested = typeof input["analysis"] === "string" ? input["analysis"] : "auto";
  const service = requested === "text" ? null : optionalService<LanguageService>(context, LANGUAGE_SERVICE);
  const semantic = service === null ? null : await semanticPlans(context, service, file, location, newName, root, settings.timeoutMs);
  const textAllowed = requested === "text" || (requested === "auto" && settings.textFallback);
  if (semantic === null && !textAllowed) throw new ToolError("language_server_unavailable", "Serwer języka nie obsłużył pliku " + file + ".", settings.textFallback ? "Użyj analysis=text albo analysis=auto." : "Zamiana tekstowa jest wyłączona przez Operatora.");
  const extra = extraRegions(input);
  if (semantic !== null && extra.size === 0) return semantic;
  const paths = await candidatePaths(context, location.name, root, file);
  if (semantic !== null) return { ...semantic, files: mergePlans(semantic.files, regionPlans(paths, file, location.name, newName, extra)) };
  return { analysis: "text", server: null, files: regionPlans(paths, file, location.name, newName, new Set<RegionKind>(["code", ...extra]), isMember(file, readText(file), location)) };
}

function prepare(files: readonly FilePlan[]): Prepared[] {
  return files.map((plan) => {
    const before = readText(plan.path);
    return { path: plan.path, before, after: applyEdits(before, plan.edits), edits: plan.edits };
  });
}

function item(path: string, kind: string, line: number, endLine: number, effect: ImpactItem["effect"]): ImpactItem {
  return { path, kind, line, endLine, effect, weight: 1 };
}

/** Zmiany serwera języka, które nie są zamianą starej nazwy na nową (na przykład rozwinięcie skrótu właściwości). */
function unexpectedItems(prepared: Prepared, oldName: string, newName: string): ImpactItem[] {
  const starts = lineStarts(prepared.before);
  const lines = new Set<number>();
  for (const edit of prepared.edits) {
    if (prepared.before.slice(edit.start, edit.end) !== oldName || edit.text !== newName) lines.add(lineAt(starts, edit.start));
  }
  return [...lines].map((line) => item("L" + String(line), "zmiana inna niż nazwa", line, line, "changed"));
}

function collisionItems(prepared: Prepared, newName: string): ImpactItem[] {
  const hit = findOccurrences(prepared.before, newName, languageOf(prepared.path), true).find((found) => found.region === "code");
  return hit === undefined ? [] : [item(newName, "kolizja z istniejącą nazwą", hit.line, hit.line, "reference")];
}

/** Definicje o tej samej nazwie inne niż wskazana; zamiana tekstowa objęłaby także je. */
function foreignDefinitions(prepared: readonly Prepared[], file: string, location: SymbolLocation): AlarmGroup[] {
  const found = prepared.map((entry) => ({ entry, elements: outline(entry.path, entry.before).filter((element) => element.name === location.name && DEFINITION_KINDS.has(element.kind)) }));
  if (found.reduce((sum, group) => sum + group.elements.length, 0) < 2) return [];
  return found.map(({ entry, elements }) => ({
    file: entry.path,
    items: elements.filter((element) => !(entry.path === file && location.offset >= element.start && location.offset < element.end)).map((element) => item(element.path, "inna definicja:", element.line, element.endLine, "changed")),
  }));
}

const DECLARING = /(?:^|[^\w$.])(?:const|let|var|function\*?|class|def|fn|func|type|interface|enum|struct|val|my|local|for\s*\(\s*(?:const|let|var))\s+(?:[\w$]+\s*,\s*)*$/;
const IMPORTING_FAMILY = /\.(?:[cm]?[jt]sx?|py|pyi)$/i;
/** Pozycja alarmu dla pliku, który używa nazwy, ale nie importuje zmienianego symbolu. */
const NOT_IMPORTED = "(plik bez importu symbolu)";

function escaped(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Czy plik sprowadza nazwę z innego modułu: import nazwany, import całości z odwołaniem kwalifikowanym albo `require`. */
function importsName(text: string, name: string): boolean {
  const word = escaped(name);
  const named = new RegExp("\\b(?:import|export)\\b[^;]*?\\b" + word + "\\b[^;]*?\\bfrom\\b|\\bfrom\\s+\\S+\\s+import\\b[^\\n]*(?:\\b" + word + "\\b|\\*)|\\brequire\\s*\\([^)]*\\)[^;\\n]*\\b" + word + "\\b|\\b" + word + "\\b[^;\\n]*=\\s*require\\s*\\(");
  return named.test(text) || new RegExp("[\\w$)\\]]\\s*\\.\\s*" + word + "\\b").test(text);
}

/**
 * Zamiana tekstowa nie rozróżnia zasięgów: lokalna deklaracja tej samej nazwy (zmienna, parametr pętli) oraz plik,
 * który nazwy nie importuje, dotyczą innego symbolu i wymagają potwierdzenia.
 */
function unrelatedItems(entry: Prepared, file: string, location: SymbolLocation): ImpactItem[] {
  const defined = new Set(outline(entry.path, entry.before).filter((element) => element.name === location.name && DEFINITION_KINDS.has(element.kind)).map((element) => element.line));
  const starts = lineStarts(entry.before);
  const lines = new Set<number>();
  for (const hit of findOccurrences(entry.before, location.name, languageOf(entry.path), true)) {
    if (hit.region !== "code" || defined.has(hit.line) || (entry.path === file && hit.line === location.line)) continue;
    if (DECLARING.test(entry.before.slice(starts[hit.line - 1] ?? 0, hit.offset))) lines.add(hit.line);
  }
  const declared = [...lines].map((line) => item("L" + String(line), "lokalna deklaracja tej samej nazwy:", line, line, "changed"));
  if (declared.length > 0 || defined.size > 0 || entry.path === file || !IMPORTING_FAMILY.test(entry.path) || importsName(entry.before, location.name)) return declared;
  return [item(NOT_IMPORTED, "plik używa nazwy bez importu symbolu:", 0, 0, "reference")];
}

/** Dostępy do pola i klucze literału o nazwie symbolu, wyłączone z zamiany tekstowej; alarm wymienia je do sprawdzenia. */
function fieldGroups(prepared: readonly Prepared[], file: string, location: SymbolLocation): AlarmGroup[] {
  if (isMember(file, prepared.find((entry) => entry.path === file)?.before ?? readText(file), location)) return [];
  return prepared.map((entry) => {
    const starts = lineStarts(entry.before);
    const lines = [...new Set(fieldUses(entry.path, entry.before, location.name).map((offset) => lineAt(starts, offset)))];
    return { file: entry.path, items: lines.map((line) => item("L" + String(line) + " pole", "pole albo klucz o tej samej nazwie, bez zamiany:", line, line, "reference")) };
  });
}

function extraGroups(prepared: readonly Prepared[], collected: Collected, file: string, location: SymbolLocation, newName: string): AlarmGroup[] {
  const groups: AlarmGroup[] = prepared.map((entry) => ({ file: entry.path, items: [...unexpectedItems(entry, location.name, newName), ...collisionItems(entry, newName)] }));
  if (collected.analysis === "text") groups.push(...foreignDefinitions(prepared, file, location), ...prepared.map((entry) => ({ file: entry.path, items: unrelatedItems(entry, file, location) })), ...fieldGroups(prepared, file, location));
  return groups.filter((group) => group.items.length > 0);
}

function diagnoser(context: ToolContext, root: string, timeoutMs: number): ((path: string) => Promise<SyntaxProblem[]>) | null {
  const service = optionalService<LanguageService>(context, LANGUAGE_SERVICE);
  if (service === null || service.diagnostics === undefined) return null;
  const diagnostics = service.diagnostics.bind(service);
  return async (path) => ((await diagnostics({ file: path, root, timeoutMs })) ?? []).filter((problem) => (problem.severity ?? "error") === "error").map((problem) => ({ line: problem.line, column: problem.column, message: problem.message, checker: "lsp" }));
}

function changeRequest(context: ToolContext, payload: RenamePayload, prepared: readonly Prepared[], intended: readonly string[], timeoutMs: number): ChangeRequest {
  const edits = prepared.map((entry) => ({ path: entry.path, content: entry.after, target: analyzeImpact({ path: entry.path, before: entry.before, after: entry.after }).touched.map((touched) => touched.path).filter((path) => path !== WHOLE_STRUCTURE) }));
  const request: ChangeRequest = { tool: TOOL, summary: "zmiana nazwy " + payload.oldName + " → " + payload.newName, edits, intended, scope: payload.scope, extra: payload.extra, targetLabel: "symbol " + payload.oldName + " i jego odwołania w zakresie", runner: contextRunner(context) };
  const diagnose = diagnoser(context, payload.root, timeoutMs);
  return diagnose === null ? request : { ...request, diagnose };
}

/** Wiersze, w których plan zamienia starą nazwę; odwołania z tych wierszy nie są pozostawione. */
function replacedLines(prepared: readonly Prepared[], oldName: string): Map<string, Set<number>> {
  const lines = new Map<string, Set<number>>();
  for (const entry of prepared) {
    const starts = lineStarts(entry.before);
    lines.set(entry.path, new Set(entry.edits.filter((edit) => entry.before.slice(edit.start, edit.end) === oldName).map((edit) => lineAt(starts, edit.start))));
  }
  return lines;
}

/** Kontrola kompletności: odwołania do starej nazwy pozostające po zmianie (kod, importy, konfiguracja, dokumentacja, testy, nazwy plików). */
async function leftoverReport(context: ToolContext, payload: Pick<RenamePayload, "oldName" | "root">, replaced: Map<string, Set<number>> | null): Promise<ReferenceReport> {
  const candidates = await candidateFiles(payload.oldName, [payload.root], contextRunner(context));
  const request = { name: payload.oldName, roots: [payload.root], guard: context.guard };
  const report = findReferences(candidates === null ? request : { ...request, candidates });
  if (replaced === null) return report;
  const references = report.references.filter((reference) => replaced.get(reference.path)?.has(reference.line) !== true);
  const counts = { ...EMPTY_COUNTS };
  for (const reference of references) counts[reference.category] += 1;
  return { ...report, references, counts, total: references.length };
}

function countEdits(files: readonly { edits: readonly unknown[] }[]): number {
  return files.reduce((sum, file) => sum + file.edits.length, 0);
}

function fileLines(payload: RenamePayload): string[] {
  const lines = payload.files.slice(0, FILE_LINES_MAX).map((file) => "  " + (relative(payload.root, file.path) || file.path) + " " + String(file.edits.length));
  if (payload.files.length > FILE_LINES_MAX) lines.push("  … oraz " + String(payload.files.length - FILE_LINES_MAX) + " kolejnych");
  return lines;
}

function originLabel(payload: RenamePayload): string {
  return payload.analysis === "semantic" ? "serwer języka: " + (payload.server ?? "nieznany") : "analiza tekstowa bez serwera języka: cały identyfikator w kodzie plików tej samej rodziny języka";
}

/** Treść podglądu: alarm, podsumowanie, liczba zmian na plik, próbka różnic, kontrola kompletności i wzór wykonania. */
function previewLines(payload: RenamePayload, planId: string, alarm: string | null, diff: { text: string; path: string; sample: number }, report: ReferenceReport): string[] {
  const diffLines = diff.text.trimEnd().split("\n");
  const lines = alarm === null ? [] : [alarm];
  lines.push("PODGLĄD " + planId + ": " + payload.oldName + " → " + payload.newName + ", plików " + String(payload.files.length) + ", zmian " + String(countEdits(payload.files)) + " (" + originLabel(payload) + ")", ...fileLines(payload));
  if (diff.sample > 0) lines.push(...diffLines.slice(0, diff.sample));
  if (diffLines.length > diff.sample) lines.push("… pominięto " + String(diffLines.length - diff.sample) + " wierszy różnicy; pełna: " + diff.path);
  lines.push(formatReferences(report, REFERENCE_LINES), "Wykonanie: CodeRename action=apply plan_id=" + planId + (alarm === null ? "" : " z parametrem intended z alarmu") + " (plan traci ważność po zmianie plików).");
  return lines;
}

function resolveScope(input: Record<string, unknown>, context: ToolContext, root: string): string[] {
  const scope = strings(input["scope"]).map((path) => context.guard.check("read", path, context.cwd));
  return scope.length > 0 ? scope : [root];
}

function locateInput(input: Record<string, unknown>): LocateInput {
  const locate: LocateInput = {};
  if (typeof input["symbol"] === "string") locate.symbol = input["symbol"];
  if (typeof input["line"] === "number") locate.line = input["line"];
  if (typeof input["column"] === "number") locate.column = input["column"];
  return locate;
}

function checkNames(location: SymbolLocation, newName: string): void {
  if (!isIdentifier(newName)) throw new ToolError("invalid_argument", "Nowa nazwa „" + newName + "” nie jest poprawnym identyfikatorem.");
  if (newName === location.name) throw new ToolError("invalid_argument", "Nowa nazwa jest taka sama jak obecna (" + newName + ").");
}

async function runPlan(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readSettings(context, input);
  const file = context.guard.check("write", input["file"], context.cwd);
  const location = locateSymbol(file, readText(file), locateInput(input));
  const newName = String(input["new_name"]);
  checkNames(location, newName);
  const root = typeof input["root"] === "string" ? context.guard.check("read", input["root"], context.cwd) : projectRoot(dirname(file));
  const collected = await collectPlans(context, input, file, location, newName, root, settings);
  if (collected.files.length === 0) return { text: "Bez zmian: brak wystąpień symbolu " + location.name + " do zmiany.", data: { plan: null, files: [] } };
  if (collected.files.length > settings.maxFiles) throw new ToolError("too_many_files", "Zmiana obejmuje " + String(collected.files.length) + " plików, limit wynosi " + String(settings.maxFiles) + ".", "Zawęź root albo zwróć się do Operatora o zmianę limitu DANACO_TOOLS_LSP_RENAME_MAX_FILES.");
  for (const plan of collected.files) context.guard.check("write", plan.path, context.cwd);
  const prepared = prepare(collected.files);
  const payload: RenamePayload = { file, oldName: location.name, newName, root, scope: resolveScope(input, context, root), ...collected, extra: extraGroups(prepared, collected, file, location, newName) };
  const safety = openSafety(context);
  const check = await applyChanges(safety.changes, { ...changeRequest(context, payload, prepared, [], settings.timeoutMs), preview: true });
  const plan = safety.plans.create<RenamePayload>({ tool: TOOL, kind: "rename", summary: payload.oldName + " → " + payload.newName, files: payload.files.map((entry) => entry.path), payload });
  const diff = prepared.map((entry) => unifiedDiff(entry.before, entry.after, relative(root, entry.path) || entry.path, 1)).join("");
  const diffPath = context.session.write("lsp/rename/" + plan.id + ".diff", diff);
  const sample = typeof input["diff_lines"] === "number" ? input["diff_lines"] : DIFF_LINES;
  const report = await leftoverReport(context, payload, replacedLines(prepared, payload.oldName));
  const lines = previewLines(payload, plan.id, check.status === "blocked" ? check.text : null, { text: diff, path: diffPath, sample }, report);
  return { text: lines.join("\n"), keep: "both", data: { plan: plan.id, analysis: payload.analysis, server: payload.server, files: payload.files.map((entry) => ({ path: entry.path, changes: entry.edits.length })), diffPath, blocked: check.status === "blocked", leftover: report.total } };
}

async function runApply(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const safety = openSafety(context);
  const planId = String(input["plan_id"]);
  const pending = safety.plans.peek<RenamePayload>(planId);
  if (pending.tool !== TOOL || safety.plans.changed(pending).length > 0) safety.plans.redeem<RenamePayload>(planId, TOOL);
  const payload = pending.payload;
  const settings = readSettings(context, input);
  for (const plan of payload.files) context.guard.check("write", plan.path, context.cwd);
  const request = changeRequest(context, payload, prepare(payload.files), strings(input["intended"]), settings.timeoutMs);
  const check = await applyChanges(safety.changes, { ...request, preview: true });
  if (check.status === "blocked") return { text: check.text + "\nPlan " + planId + " pozostaje ważny: powtórz action=apply z plan_id i intended.", isError: true, data: { plan: planId, blocked: true } };
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: payload.files.map((file) => file.path).join(", ") });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na zmianę nazwy" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
  safety.plans.redeem<RenamePayload>(planId, TOOL);
  const outcome = await applyChanges(safety.changes, request);
  if (outcome.status !== "applied" || outcome.operation === null) return { text: outcome.text, isError: outcome.status !== "unchanged", data: { status: outcome.status, operation: outcome.operation?.id ?? null, problems: outcome.problems } };
  const report = await leftoverReport(context, payload, null);
  const head = outcome.operation.id + " " + payload.oldName + " → " + payload.newName + ": plików " + String(payload.files.length) + ", zmian " + String(countEdits(payload.files));
  return { text: [head, formatReferences(report, REFERENCE_LINES), "Cofnięcie: Undo action=operation operation_id=" + outcome.operation.id].join("\n"), data: { status: "applied", operation: outcome.operation.id, files: payload.files.map((file) => file.path), leftover: report.total } };
}

/** Narzędzie `CodeRename`: zmiana nazwy symbolu wraz z odwołaniami, w dwóch krokach i jedną operacją dziennika. */
const codeRename: ToolDefinition = defineCommandTool({
  name: TOOL,
  description:
    "Zmienia nazwę symbolu wraz ze wszystkimi odwołaniami w projekcie, semantycznie przez serwer języka, w dwóch krokach: plan (podgląd z identyfikatorem planu, liczbą zmian na plik, próbką różnic i wykazem pozostających odwołań do starej nazwy) oraz apply (wykonanie planu jedną operacją: wszystko albo nic, z kontrolą składni i diagnostyki po zapisie oraz samoczynnym wycofaniem przy nowym błędzie). Pliki poza zakresem, kolizja z istniejącą nazwą, inne definicje o tej samej nazwie i zmiany inne niż nazwa wstrzymują wykonanie alarmem do potwierdzenia parametrem intended. Bez serwera języka zamienia cały identyfikator w kodzie (bez komentarzy i napisów) i oznacza to w wyniku. Operację cofa Undo.",
  sideEffects: "write",
  annotations: { destructiveHint: true, idempotentHint: false },
  defaultCommand: "plan",
  commands: {
    plan: {
      description: "podgląd zmiany nazwy z identyfikatorem planu; niczego nie zapisuje",
      sideEffects: "read",
      properties: {
        file: { type: "string", minLength: 1, description: "Plik kodu z symbolem. Domyślnie brak (wymagany)." },
        new_name: { type: "string", minLength: 1, maxLength: 200, description: "Nowa nazwa symbolu. Domyślnie brak (wymagany)." },
        symbol: { type: "string", minLength: 1, description: "Nazwa albo ścieżka kwalifikowana symbolu (Klasa.metoda); narzędzie samo wyznacza pozycję. Domyślnie brak (wtedy wymagane line i column)." },
        line: { type: "integer", minimum: 1, description: "Wiersz symbolu od 1, gdy nie podano symbol. Domyślnie brak." },
        column: { type: "integer", minimum: 1, description: "Kolumna symbolu od 1, gdy nie podano symbol. Domyślnie 1." },
        root: { type: "string", minLength: 1, description: "Korzeń projektu. Domyślnie najbliższy katalog ze znacznikiem projektu." },
        scope: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 100, description: "Katalogi i pliki zakresu; zmiana pliku spoza zakresu wymaga potwierdzenia. Domyślnie korzeń projektu." },
        analysis: { type: "string", enum: ["auto", "semantic", "text"], description: "Sposób wyznaczenia odwołań: semantic (tylko serwer języka), text (cały identyfikator w kodzie), auto (serwer języka, a bez niego text). Domyślnie auto." },
        include_comments: { type: "boolean", description: "Zamienia nazwę także w komentarzach plików tej samej rodziny języka. Domyślnie false." },
        include_strings: { type: "boolean", description: "Zamienia nazwę także w napisach plików tej samej rodziny języka. Domyślnie false." },
        diff_lines: { type: "integer", minimum: 0, maximum: 2000, description: "Liczba wierszy próbki różnic w podglądzie; pełna różnica trafia do pliku sesji. Domyślnie 30." },
        timeout_s: { type: "number", minimum: 1, maximum: 600, description: "Limit pracy serwera języka w sekundach; po limicie obowiązuje analysis. Domyślnie 20." },
      },
      required: ["file", "new_name"],
      run: runPlan,
    },
    apply: { description: "wykonuje plan zmiany nazwy jedną operacją z kontrolą po zapisie", properties: { plan_id: { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu. Domyślnie brak (wymagany)." }, intended: INTENDED }, required: ["plan_id"], run: runApply },
  },
});

export { codeRename };
export type { RenamePayload };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
