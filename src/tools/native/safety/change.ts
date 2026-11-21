// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: zastosowanie zbioru zmian plików z zabezpieczeniami.
// Odpowiedzialność: moduł wykonuje żądanie zmiany wielu plików jako jedną operację, poprzedza zapis
// analizą wpływu i alarmem dla elementów poza celem, odrzuca zapis przy równoległej modyfikacji pliku,
// a po zapisie przeprowadza kontrolę składni z samoczynnym wycofaniem oraz przygotowuje podgląd i wynik
// tekstowy dla agenta.
// Zależności: moduł korzysta z operacji systemu plików modułu node:fs, z typu błędu narzędzia rdzenia
// oraz z prymitywów modułów impact, store, text i verify.

import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { ToolError } from "../core/index.ts";
import { analyzeImpact, buildAlarm, scopeViolations, unconfirmedItems } from "./impact.ts";
import type { AlarmGroup, ImpactReport } from "./impact.ts";
import { entryStat } from "./store.ts";
import type { ChangeStore, OperationRecord } from "./store.ts";
import { decodeText, unifiedDiff } from "./text.ts";
import { checkSyntax, describeProblem, newProblems } from "./verify.ts";
import type { CommandRunner, SyntaxProblem } from "./verify.ts";

/** Zmiana jednego pliku: pełna nowa treść albo usunięcie do kosza sesji. */
interface FileEdit {
  path: string;
  /** Nowa treść pliku; `null` usuwa plik do kosza sesji. */
  content: string | null;
  /** Elementy wskazane przez agenta jako cel zmiany w tym pliku. */
  target?: readonly string[] | null;
  /** Prawa nowego pliku (na przykład `0o755`); plik istniejący zachowuje własne prawa. */
  mode?: number;
  /** Czy zmiana zastępuje całą treść pliku (zapis pełny): analiza wpływu ocenia wtedy utratę treści elementów pozostających z nazwy. */
  whole?: boolean;
  /** Czy elementy znikające z wnętrza wskazanego celu wymagają potwierdzenia (zapis strukturalny zastępujący cały element). */
  nested?: boolean;
}

/** Żądanie zmiany: zestaw edycji plików wraz z parametrami analizy wpływu, kontroli zakresu i weryfikacji składni. */
interface ChangeRequest {
  tool?: string;
  summary: string;
  edits: readonly FileEdit[];
  /** Elementy spoza celu potwierdzone przez agenta jako zamierzone. */
  intended?: readonly string[];
  /** Katalogi i pliki zakresu; zmiana pliku spoza zakresu wymaga potwierdzenia. */
  scope?: readonly string[];
  /** Opis celu do treści alarmu. */
  targetLabel?: string;
  /** Dodatkowe grupy alarmu wyznaczone przez narzędzie (na przykład miejsca użycia symbolu). */
  extra?: readonly AlarmGroup[];
  /** Nazwa parametru potwierdzenia w narzędziu wywołującym. Domyślnie `intended`. */
  parameter?: string;
  /** Podgląd bez zapisu. Domyślnie `false`. */
  preview?: boolean;
  /** Kontrola składni po zapisie z samoczynnym wycofaniem. Domyślnie `true`. */
  verify?: boolean;
  runner?: CommandRunner;
  /** Diagnostyka zewnętrzna pliku (na przykład serwer języka), porównywana przed zapisem i po nim. */
  diagnose?: (path: string) => Promise<SyntaxProblem[]>;
  /** Treść, z której narzędzie wyliczyło zmianę (`null`: plik nie istniał); inna treść na dysku odrzuca zapis kodem `stale`. */
  expected?: ReadonlyMap<string, string | null>;
}

/** Problem składniowy powiązany z konkretnym plikiem objętym zmianą. */
interface FileProblem {
  file: string;
  problem: SyntaxProblem;
}

/** Wynik zastosowania zmiany: stan operacji, zapis operacji, treść alarmu, raporty wpływu, problemy składni oraz podgląd różnicy i tekstu. */
interface ChangeOutcome {
  status: "applied" | "blocked" | "rolled_back" | "preview" | "unchanged";
  operation: OperationRecord | null;
  alarm: string | null;
  impact: { file: string; report: ImpactReport }[];
  problems: FileProblem[];
  diff: string;
  /** Zwięzła treść wyniku dla agenta. */
  text: string;
}

interface Prepared {
  edit: FileEdit;
  before: string | null;
  report: ImpactReport | null;
}

function currentText(path: string): string | null {
  const stat = entryStat(path);
  return stat !== null && stat.isFile() ? decodeText(readFileSync(path)) : null;
}

const BYTE_ORDER_MARK = "\ufeff";

/** Zachowuje znacznik BOM istniejącego pliku, gdy nowa treść powstała z tekstu odczytanego bez znacznika. */
function keepMark(path: string, content: string): string {
  if (content.startsWith(BYTE_ORDER_MARK) || entryStat(path)?.isFile() !== true) return content;
  const head = Buffer.alloc(3);
  const descriptor = openSync(path, "r");
  try {
    if (readSync(descriptor, head, 0, 3, 0) < 3) return content;
  } finally {
    closeSync(descriptor);
  }
  return head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? BYTE_ORDER_MARK + content : content;
}

const withoutMark = (text: string | null): string | null => (text !== null && text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text);

/**
 * Odrzuca zapis, gdy treść pliku na dysku różni się od treści, z której wyliczono zmianę: równoległa zmiana tego
 * samego pliku nie może po cichu cofnąć zmiany zapisanej wcześniej.
 */
function requireCurrent(path: string, known: string | null): void {
  if (withoutMark(currentText(path)) === withoutMark(known)) return;
  throw new ToolError("stale", "Plik zmienił się w trakcie operacji: " + path + ".", "Zmiana nie została zapisana; odczytaj aktualną treść pliku i powtórz zmianę.");
}

function prepare(request: ChangeRequest): Prepared[] {
  return request.edits.map((edit) => {
    if (request.expected?.has(edit.path) === true) requireCurrent(edit.path, request.expected.get(edit.path) ?? null);
    const before = currentText(edit.path);
    if (before === null || edit.content === null) return { edit, before, report: null };
    const impact = { path: edit.path, before, after: edit.content, target: edit.target ?? null, ...(edit.whole === true ? { whole: true } : {}), ...(edit.nested === true ? { nested: true } : {}) };
    return { edit, before, report: analyzeImpact(request.intended === undefined ? impact : { ...impact, intended: request.intended }) };
  });
}

/** Grupy alarmu: elementy poza celem, pliki poza zakresem i pozycje dodane przez narzędzie, bez potwierdzonych. */
function alarmGroups(request: ChangeRequest, prepared: readonly Prepared[]): AlarmGroup[] {
  const groups: AlarmGroup[] = prepared.map((item) => ({ file: item.edit.path, items: item.report?.unconfirmed ?? [] }));
  if (request.scope !== undefined) {
    for (const item of scopeViolations(prepared.map((entry) => entry.edit.path), request.scope)) groups.push({ file: item.path, items: unconfirmedItems(item.path, [item], request.intended) });
  }
  for (const group of request.extra ?? []) groups.push({ file: group.file, items: unconfirmedItems(group.file, group.items, request.intended) });
  return groups.filter((group) => group.items.length > 0);
}

function defaultTarget(request: ChangeRequest, prepared: readonly Prepared[]): string {
  if (request.targetLabel !== undefined) return request.targetLabel;
  const named = prepared.flatMap((item) => item.edit.target ?? []);
  if (named.length > 0) return named.join(", ");
  const assumed = prepared.map((item) => item.report?.primary).filter((path): path is string => typeof path === "string");
  return assumed.length > 0 ? "nie wskazano (przyjęto: " + assumed.join(", ") + ")" : "nie wskazano";
}

async function problemsOf(request: ChangeRequest, path: string, text: string | null, live: boolean): Promise<SyntaxProblem[]> {
  const syntax = text === null ? [] : await checkSyntax(path, text, request.runner);
  const external = live && request.diagnose !== undefined ? await request.diagnose(path) : [];
  return [...syntax, ...external];
}

async function collectProblems(request: ChangeRequest, prepared: readonly Prepared[], after: boolean): Promise<Map<string, SyntaxProblem[]>> {
  const result = new Map<string, SyntaxProblem[]>();
  for (const item of prepared) {
    if (item.edit.content === null) continue;
    const text = after ? item.edit.content : item.before;
    result.set(item.edit.path, await problemsOf(request, item.edit.path, text, after || item.before !== null));
  }
  return result;
}

function appliedText(record: OperationRecord): string {
  const added = record.files.reduce((sum, file) => sum + file.added, 0);
  const removed = record.files.reduce((sum, file) => sum + file.removed, 0);
  const head = record.id + " zapisano: plików " + String(record.files.length) + ", +" + String(added) + " −" + String(removed);
  if (record.files.length === 1) return head + " " + (record.files[0]?.path ?? "");
  return [head, ...record.files.slice(0, 20).map((file) => "  " + file.action + " " + file.path + " +" + String(file.added) + " −" + String(file.removed))].join("\n");
}

function previewDiff(prepared: readonly Prepared[]): string {
  return prepared.map((item) => (item.edit.content === null ? "Usunięcie do kosza sesji: " + item.edit.path + "\n" : unifiedDiff(item.before ?? "", item.edit.content, item.edit.path))).join("");
}

type OutcomeBase = Pick<ChangeOutcome, "operation" | "alarm" | "impact" | "problems" | "diff">;

/** Zapis transakcyjny z kontrolą po zapisie: nowy problem wycofuje wszystkie pliki operacji. */
async function writeVerified(changes: ChangeStore, request: ChangeRequest, prepared: readonly Prepared[], base: OutcomeBase): Promise<ChangeOutcome> {
  const verify = request.verify !== false;
  const before = verify ? await collectProblems(request, prepared, false) : new Map<string, SyntaxProblem[]>();
  for (const item of prepared) if (item.before !== null || entryStat(item.edit.path) === null) requireCurrent(item.edit.path, item.before);
  const transaction = changes.begin(request.tool === undefined ? { summary: request.summary } : { summary: request.summary, tool: request.tool });
  for (const item of prepared) {
    if (item.edit.content === null) transaction.remove(item.edit.path);
    else transaction.write(item.edit.path, keepMark(item.edit.path, item.edit.content), item.edit.mode ?? null);
  }
  const operation = transaction.commit();
  if (operation === null) return { ...base, status: "unchanged", text: "Bez zmian: treść plików jest już zgodna z żądaną." };
  const after = verify ? await collectProblems(request, prepared, true) : new Map<string, SyntaxProblem[]>();
  const problems: FileProblem[] = [];
  for (const [file, found] of after) for (const problem of newProblems(before.get(file) ?? [], found)) problems.push({ file, problem });
  if (problems.length === 0) return { ...base, status: "applied", operation, text: appliedText(operation) };
  const listed = problems.map((item) => describeProblem(item.file, item.problem));
  const rolledBack = transaction.rollback(listed.join("; "));
  const text = "WYCOFANO " + rolledBack.id + ": zapis wprowadził nowy błąd, przywrócono treść sprzed zmiany (plików: " + String(rolledBack.files.length) + ").\n" + listed.map((line) => "  " + line).join("\n");
  return { ...base, status: "rolled_back", operation: rolledBack, problems, text };
}

/** Wykonuje zmianę plików z analizą wpływu, alarmem przed zapisem, transakcją i kontrolą po zapisie z samoczynnym wycofaniem. */
async function applyChanges(changes: ChangeStore, request: ChangeRequest): Promise<ChangeOutcome> {
  const prepared = prepare(request);
  const impact = prepared.filter((item) => item.report !== null).map((item) => ({ file: item.edit.path, report: item.report as ImpactReport }));
  const base: OutcomeBase = { operation: null, alarm: null, impact, problems: [], diff: previewDiff(prepared) };
  const groups = alarmGroups(request, prepared);
  if (groups.length > 0) {
    const alarmInput = { target: defaultTarget(request, prepared), groups };
    const alarm = buildAlarm(request.parameter === undefined ? alarmInput : { ...alarmInput, parameter: request.parameter });
    return { ...base, status: "blocked", alarm, text: alarm };
  }
  if (request.preview === true) return { ...base, status: "preview", text: base.diff === "" ? "Bez zmian." : base.diff };
  return writeVerified(changes, request, prepared, base);
}

export { applyChanges };
export type { FileEdit, ChangeRequest, ChangeOutcome, FileProblem };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
