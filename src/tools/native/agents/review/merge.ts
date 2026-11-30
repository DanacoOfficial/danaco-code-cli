// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: merge (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentMerge, które przenosi zmiany z worktree agenta
//   do drzewa głównego w dwóch krokach: podgląd wyznacza i kontroluje zbiór zmian oraz tworzy plan,
//   a wykonanie zapisuje pliki jedną operacją z migawkami i wycofuje całość przy nowym błędzie składni.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, klasa błędu, funkcja
//   definiująca narzędzie poleceń i typy rdzenia narzędzi natywnych, funkcje i typy modułu
//   bezpieczeństwa oraz funkcje i typy modułów `changeset`, `gitops` i `services`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { buildAlarm, candidateFiles, checkSyntax, contextRunner, decodeText, describeProblem, findReferences, formatReferences, newProblems, openSafety, unconfirmedItems, unifiedDiff } from "../../safety/index.ts";
import type { ImpactItem, SyntaxProblem } from "../../safety/index.ts";
import { computeChangeSet } from "./changeset.ts";
import type { ChangeSet, ConflictPolicy, FileEntry, MergeRequest } from "./changeset.ts";
import { topLevel } from "./gitops.ts";
import { agentsFlag, agentsService } from "./services.ts";

interface MergePayload {
  request: MergeRequest;
  intended: string[];
  digest: string;
  label: string;
}

const TOOL = "AgentMerge";
const AREA = "agents";
const DIRECTORY = "merge";
const DIFF_LINES_DEFAULT = 20;
const REFERENCE_NAMES_MAX = 5;
const SYNTAX_CHARS_MAX = 1_000_000;
const ACTION_MARKS: Readonly<Record<FileEntry["action"], string>> = { add: "A", modify: "M", delete: "D" };

const PLAN_ID: JsonSchemaProperty = { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu (plan-N). Domyślnie brak (wymagany)." };

function relativeTo(root: string, path: string): string | null {
  const tail = relative(root, path);
  return tail.startsWith("..") || isAbsolute(tail) ? null : tail;
}

/** Sprowadza wpis zakresu albo filtru do ścieżki względem korzenia repozytorium; wpis spoza obu drzew jest błędem. */
function repositoryPath(entry: string, worktree: string, main: string): string {
  if (!isAbsolute(entry)) return entry.replace(/^\.\/+/, "").replace(/\/+$/, "").replace(/^\.$/, "");
  const tail = relativeTo(worktree, entry) ?? relativeTo(main, entry);
  if (tail === null) throw new ToolError("invalid_argument", "Ścieżka leży poza worktree i poza drzewem głównym: " + entry + ".");
  return tail;
}

interface Source {
  worktree: string;
  main: string;
  scope: readonly string[];
  label: string;
}

function agentSource(input: Record<string, unknown>, context: ToolContext, number: number): Source {
  const record = agentsService(context).describe(number);
  if (record === undefined) throw new ToolError("agent_not_found", "Brak agenta #" + String(number) + " w tej sesji.");
  if (record.active) throw new ToolError("agent_running", "Agent #" + String(number) + " jeszcze pracuje.", "Scalenie jest możliwe po zakończeniu tury albo po zatrzymaniu agenta.");
  if (record.worktree === null) throw new ToolError("no_worktree", "Agent #" + String(number) + " nie ma własnego worktree; jego zmiany są już w drzewie głównym.");
  if (input["write_scope"] !== undefined && record.writeScope.length > 0)
    throw new ToolError("invalid_argument", "Zakres zapisu agenta #" + String(number) + " pochodzi z jego rekordu.", "Pomiń write_scope.");
  const scope = record.writeScope.length > 0 ? record.writeScope : ((input["write_scope"] as string[] | undefined) ?? []);
  return { worktree: record.worktree, main: typeof input["directory"] === "string" ? input["directory"] : record.directory, scope, label: "agenta #" + String(number) };
}

/** Etykieta źródła: nazwa katalogu, a dla katalogu o nazwie „worktree” także nazwa katalogu nadrzędnego. */
function sourceLabel(path: string): string {
  const name = basename(path);
  return "worktree " + (name === "worktree" ? basename(dirname(path)) + "/" + name : name);
}

function explicitSource(input: Record<string, unknown>, context: ToolContext): Source {
  if (typeof input["worktree"] !== "string") throw new ToolError("invalid_argument", "Brak źródła zmian.", "Podaj number (agent w tle) albo worktree (ścieżka).");
  const main = typeof input["directory"] === "string" ? input["directory"] : context.cwd;
  return { worktree: input["worktree"], main, scope: (input["write_scope"] as string[] | undefined) ?? [], label: sourceLabel(input["worktree"]) };
}

async function mergeRequest(input: Record<string, unknown>, context: ToolContext): Promise<{ request: MergeRequest; label: string }> {
  const source = typeof input["number"] === "number" ? agentSource(input, context, input["number"]) : explicitSource(input, context);
  const worktree = await topLevel(context, context.guard.check("read", resolve(context.cwd, source.worktree)));
  const main = await topLevel(context, context.guard.check("write", resolve(context.cwd, source.main)));
  if (worktree === main) throw new ToolError("same_tree", "Worktree i drzewo główne to ten sam katalog: " + main + ".");
  const scope = source.scope.map((entry) => repositoryPath(entry, worktree, main));
  if (scope.length === 0 && agentsFlag(context, "MERGE_REQUIRE_SCOPE", false))
    throw new ToolError("scope_required", "Operator wymaga zakresu zapisu przy scalaniu.", "Podaj write_scope albo number agenta z zakresem.");
  const onConflict = (input["on_conflict"] as ConflictPolicy | undefined) ?? "stop";
  if (onConflict === "theirs" && !agentsFlag(context, "MERGE_ALLOW_THEIRS", true)) throw new ToolError("policy_denied", "Operator wyłączył nadpisywanie wersji drzewa głównego (on_conflict=theirs).");
  const filter = ((input["files"] as string[] | undefined) ?? []).map((entry) => repositoryPath(entry, worktree, main));
  return { request: { worktree, main, scope, committedOnly: input["committed_only"] === true, filter, onConflict }, label: source.label };
}

function transferable(set: ChangeSet): FileEntry[] {
  return set.entries.filter((entry) => entry.resolution === "take" || entry.resolution === "merge");
}

/** Elementy wymagające potwierdzenia: pliki poza zakresem zapisu oraz pliki, w których wersja worktree nadpisuje zmianę drzewa głównego. */
function alarmItems(set: ChangeSet, main: string, intended: readonly string[]): ImpactItem[] {
  const items: ImpactItem[] = [];
  for (const entry of transferable(set)) {
    if (!entry.inScope) items.push({ path: entry.path, kind: "plik", line: 0, endLine: 0, effect: "out_of_scope", weight: 0 });
    else if (entry.overwrite) items.push({ path: entry.path, kind: "plik z rozbieżną zmianą w drzewie głównym", line: 0, endLine: 0, effect: entry.action === "delete" ? "removed" : "changed", weight: 0 });
  }
  return unconfirmedItems(main, items, intended);
}

function entryLine(entry: FileEntry): string {
  if (entry.resolution === "skip") return "  S " + entry.path + " (pominięty: " + entry.note + ")";
  if (entry.resolution === "conflict") return "  K " + entry.path + " (" + entry.note + ")";
  const stats = entry.action === "delete" ? " −" + String(entry.removed) : " +" + String(entry.added) + " −" + String(entry.removed);
  const marks = [entry.note, entry.inScope ? "" : "poza zakresem zapisu"].filter((mark) => mark !== "");
  return "  " + ACTION_MARKS[entry.action] + " " + entry.path + stats + (marks.length === 0 ? "" : " [" + marks.join("; ") + "]");
}

function summaryLine(set: ChangeSet): string {
  const moved = transferable(set);
  const count = (action: FileEntry["action"]): number => moved.filter((entry) => entry.action === action).length;
  const parts = ["plików " + String(moved.length) + " (dodane " + String(count("add")) + ", zmienione " + String(count("modify")) + ", usunięte " + String(count("delete")) + ")"];
  parts.push("+" + String(moved.reduce((sum, entry) => sum + entry.added, 0)) + " −" + String(moved.reduce((sum, entry) => sum + entry.removed, 0)));
  const extras: [string, number][] = [
    ["trójstronnie", moved.filter((entry) => entry.resolution === "merge").length],
    ["konflikty", set.entries.filter((entry) => entry.resolution === "conflict").length],
    ["pominięte", set.entries.filter((entry) => entry.resolution === "skip").length],
    ["już zgodne", set.identical],
    ["niezatwierdzone w worktree", set.uncommitted],
  ];
  for (const [label, value] of extras) if (value > 0) parts.push(label + " " + String(value));
  return parts.join("; ");
}

function currentText(path: string): string {
  return existsSync(path) ? (decodeText(new Uint8Array(readFileSync(path))) ?? "") : "";
}

function entryDiff(main: string, entry: FileEntry): string {
  const target = join(main, entry.path);
  if (entry.content === null) return "Usunięcie do kosza sesji: " + entry.path + "\n";
  const after = decodeText(entry.content);
  return after === null ? "Plik binarny: " + entry.path + "\n" : unifiedDiff(currentText(target), after, entry.path);
}

/** Pozostawione odwołania do plików usuwanych przez scalenie, szukane po nazwie pliku bez rozszerzenia. */
async function leftoverReferences(context: ToolContext, set: ChangeSet, main: string): Promise<string[]> {
  const moved = transferable(set);
  const removed = moved.filter((entry) => entry.action === "delete").slice(0, REFERENCE_NAMES_MAX);
  const exclude = moved.map((entry) => join(main, entry.path));
  const lines: string[] = [];
  for (const entry of removed) {
    const name = basename(entry.path, extname(entry.path));
    const candidates = await candidateFiles(name, [main], contextRunner(context));
    const report = findReferences({ name, roots: [main], exclude, ...(candidates === null ? {} : { candidates }) });
    if (report.total > 0) lines.push("Pozostawione odwołania do usuwanego " + entry.path + ": " + formatReferences(report, 6));
  }
  return lines;
}

function blockedByConflicts(set: ChangeSet, label: string): ToolResult {
  const conflicts = set.entries.filter((entry) => entry.resolution === "conflict");
  const lines = [
    "KONFLIKTY " + String(conflicts.length) + " — ZAPIS WSTRZYMANY, plan nie powstał (" + label + ")",
    ...conflicts.map(entryLine),
    "Rozwiąż konflikt w worktree albo powtórz podgląd z on_conflict=skip (pominięcie plików) lub on_conflict=theirs (wersja worktree, wymaga intended).",
    summaryLine(set),
  ];
  return { text: lines.join("\n"), isError: true, data: { conflicts: conflicts.map((entry) => ({ path: entry.path, reason: entry.note })) } };
}

function blockedByAlarm(set: ChangeSet, request: MergeRequest, items: readonly ImpactItem[], label: string): ToolResult {
  const target = request.scope.length === 0 ? "pliki bez rozbieżnych zmian w drzewie głównym" : "zakres zapisu: " + request.scope.map((entry) => (entry === "" ? "." : entry)).join(", ");
  const alarm = buildAlarm({ target, groups: [{ file: request.main, items }] });
  return { text: [alarm, "Scalenie " + label + ": " + summaryLine(set)].join("\n"), isError: true, data: { alarm: items.map((item) => ({ path: item.path, effect: item.effect })) } };
}

/**
 * Realizuje polecenie podglądu scalenia: wyznacza zbiór zmian, kontroluje konflikty i pliki poza
 * zakresem zapisu oraz tworzy plan scalenia wraz z próbką różnic.
 *
 * @param input Parametry wywołania wskazujące źródło zmian i zakres scalenia.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z planem scalenia albo opis wstrzymania przy konfliktach lub alarmie zakresu.
 */
async function runPreview(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { request, label } = await mergeRequest(input, context);
  const set = await computeChangeSet(context, request);
  const moved = transferable(set);
  const intended = (input["intended"] as string[] | undefined) ?? [];
  if (set.entries.some((entry) => entry.resolution === "conflict")) return blockedByConflicts(set, label);
  if (moved.length === 0) return { text: "Brak zmian do przeniesienia (" + label + "): " + summaryLine(set), data: { plan: null, files: 0 } };
  const alarm = alarmItems(set, request.main, intended);
  if (alarm.length > 0) return blockedByAlarm(set, request, alarm, label);
  const files = [...moved.map((entry) => join(request.main, entry.path)), ...(request.committedOnly ? [] : moved.map((entry) => join(request.worktree, entry.path)))];
  const plan = openSafety(context).plans.create<MergePayload>({ tool: TOOL, kind: "merge", summary: "scalenie " + label, files, payload: { request, intended, digest: set.digest, label } });
  const diffs = Object.fromEntries(moved.map((entry) => [entry.path, entryDiff(request.main, entry)]));
  const diffPath = context.session.write([AREA, DIRECTORY, plan.id + ".json"].join("/"), JSON.stringify(diffs));
  const sampleLines = typeof input["diff_lines"] === "number" ? input["diff_lines"] : DIFF_LINES_DEFAULT;
  const sample = Object.values(diffs).join("").split("\n").slice(0, sampleLines);
  const lines = [
    plan.id + " PODGLĄD scalenia " + label + " → " + request.main + ": " + summaryLine(set),
    "Wykonanie: AgentMerge action=apply plan_id=" + plan.id + " (plan traci ważność po zmianie plików); pełna różnica: action=diff plan_id=" + plan.id,
    ...(await leftoverReferences(context, set, request.main)),
    ...set.entries.map(entryLine),
    ...(sampleLines > 0 ? ["Próbka różnic:", ...sample] : []),
  ];
  return { text: lines.join("\n").trimEnd(), data: { plan: plan.id, files: moved.length, diffPath, entries: set.entries.map((entry) => ({ path: entry.path, action: entry.action, resolution: entry.resolution })) } };
}

async function syntaxBefore(context: ToolContext, main: string, entries: readonly FileEntry[]): Promise<Map<string, SyntaxProblem[]>> {
  const result = new Map<string, SyntaxProblem[]>();
  for (const entry of entries) {
    const target = join(main, entry.path);
    if (entry.content === null || entry.content.length > SYNTAX_CHARS_MAX || decodeText(entry.content) === null) continue;
    result.set(target, existsSync(target) ? await checkSyntax(target, currentText(target), contextRunner(context)) : []);
  }
  return result;
}

async function freshProblems(context: ToolContext, before: ReadonlyMap<string, SyntaxProblem[]>): Promise<string[]> {
  const listed: string[] = [];
  for (const [target, known] of before) {
    const found = await checkSyntax(target, currentText(target), contextRunner(context));
    for (const problem of newProblems(known, found)) listed.push(describeProblem(target, problem));
  }
  return listed;
}

/** Odtwarza zbiór zmian planu i odmawia, gdy różni się od podglądu albo ponownie wymaga potwierdzeń. */
async function plannedSet(context: ToolContext, payload: MergePayload, planId: string): Promise<ChangeSet> {
  const set = await computeChangeSet(context, payload.request);
  const drift = set.digest !== payload.digest || alarmItems(set, payload.request.main, payload.intended).length > 0;
  if (drift) throw new ToolError("plan_stale", "Stan worktree albo drzewa głównego zmienił się po podglądzie " + planId + ".", "Wykonaj podgląd ponownie.");
  return set;
}

/**
 * Realizuje polecenie wykonania planu scalenia: odtwarza zbiór zmian, zapisuje pliki jedną operacją
 * z migawkami, sprawdza składnię i wycofuje całość przy nowym błędzie.
 *
 * @param input Parametry wywołania z identyfikatorem planu.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z opisem wykonanej operacji albo opis wycofania przy nowym błędzie składni.
 * @throws ToolError, gdy plan utracił ważność albo zgoda na scalenie nie została udzielona.
 */
async function runApply(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const planId = String(input["plan_id"]);
  const safety = openSafety(context);
  const payload = safety.plans.peek<MergePayload>(planId).payload;
  const set = await plannedSet(context, payload, planId);
  const moved = transferable(set);
  const main = payload.request.main;
  for (const entry of moved) context.guard.check("write", join(main, entry.path));
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: main });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na scalenie" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
  safety.plans.redeem<MergePayload>(planId, TOOL);
  const before = await syntaxBefore(context, main, moved);
  const transaction = safety.changes.begin({ summary: "scalenie " + payload.label, tool: TOOL });
  for (const entry of moved) {
    if (entry.content === null) transaction.remove(join(main, entry.path));
    else transaction.write(join(main, entry.path), entry.content, entry.mode);
  }
  const operation = transaction.commit();
  if (operation === null) return { text: "Bez zmian: drzewo główne jest już zgodne z planem " + planId + ".", data: { operation: null } };
  const problems = await freshProblems(context, before);
  if (problems.length > 0) {
    const rolledBack = transaction.rollback(problems.join("; "));
    const text = ["WYCOFANO " + rolledBack.id + ": scalenie wprowadziło nowy błąd składni, przywrócono wszystkie pliki (" + String(rolledBack.files.length) + ").", ...problems.map((line) => "  " + line)].join("\n");
    return { text, isError: true, data: { operation: rolledBack.id, state: "rolled_back", problems } };
  }
  context.audit({ event: "merge", operation: operation.id, files: operation.files.length, plan: planId });
  const lines = [
    operation.id + " scalono " + payload.label + " → " + main + ": " + summaryLine(set),
    "Cofnięcie: Undo action=operation operation_id=" + operation.id,
    ...(await leftoverReferences(context, set, main)),
    ...set.entries.filter((entry) => entry.resolution !== "take" || entry.note !== "").map(entryLine),
  ];
  return { text: lines.join("\n"), data: { operation: operation.id, state: "applied", files: operation.files.map((file) => ({ path: file.path, action: file.action })) } };
}

/**
 * Realizuje polecenie zwrotu pełnej różnicy planu scalenia albo różnicy jednego pliku planu.
 *
 * @param input Parametry wywołania z identyfikatorem planu i opcjonalną ścieżką pliku.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z różnicą planu albo różnicą wskazanego pliku.
 * @throws ToolError, gdy plan nie istnieje albo nie obejmuje wskazanego pliku.
 */
async function runDiff(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const planId = String(input["plan_id"]);
  const path = context.session.path(AREA, DIRECTORY, planId + ".json");
  if (!existsSync(path)) throw new ToolError("plan_not_found", "Brak różnicy planu " + planId + ".", "Wykonaj podgląd, aby otrzymać identyfikator planu.");
  const diffs = JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
  const wanted = typeof input["file_path"] === "string" ? input["file_path"] : null;
  if (wanted === null) return { text: Object.values(diffs).join("").trimEnd(), data: { files: Object.keys(diffs) } };
  const key = Object.keys(diffs).find((name) => name === wanted || wanted.endsWith("/" + name));
  if (key === undefined) throw new ToolError("not_found", "Plan " + planId + " nie obejmuje pliku " + wanted + ".", "Pliki planu: " + Object.keys(diffs).join(", ") + ".");
  return { text: (diffs[key] ?? "").trimEnd(), data: { files: [key] } };
}

const PATH_LIST = { type: "array", maxItems: 200, items: { type: "string", minLength: 1 } } as const;

/**
 * Definicja narzędzia AgentMerge, które przenosi zmiany z drzewa roboczego agenta do drzewa głównego w dwóch krokach: podglądu i wykonania. Efektem ubocznym wykonania jest zmiana plików drzewa głównego.
 */
const agentMerge = defineCommandTool({
  name: "AgentMerge",
  description:
    "Przenosi zmiany z worktree agenta do drzewa głównego w dwóch krokach. Podgląd (preview) wyznacza pliki względem rewizji wspólnej, scala trójstronnie pliki zmienione po obu stronach, wykrywa konflikty i pliki poza zakresem zapisu agenta, po czym zwraca plan. Wykonanie (apply) z identyfikatorem planu zapisuje wszystkie pliki jedną operacją z migawkami, sprawdza składnię i przy nowym błędzie wycofuje całość; operację cofa Undo. Plik poza zakresem i nadpisanie rozbieżnej zmiany wstrzymują zapis alarmem do potwierdzenia w intended. Wynik jest doręczany samoczynnie.",
  sideEffects: "write",
  annotations: { destructiveHint: true },
  defaultCommand: "preview",
  commands: {
    preview: {
      description: "kontrola zakresu i konfliktów, plan scalenia",
      properties: {
        number: { type: "integer", minimum: 1, description: "Numer agenta w tle; worktree, drzewo główne i zakres zapisu pochodzą z jego rekordu. Domyślnie brak." },
        worktree: { type: "string", minLength: 1, description: "Katalog worktree ze zmianami, gdy nie podano number. Domyślnie brak." },
        directory: { type: "string", minLength: 1, description: "Katalog drzewa głównego. Domyślnie katalog agenta albo katalog roboczy sesji." },
        write_scope: { ...PATH_LIST, description: "Katalogi i pliki, które wolno zmienić, gdy rekord agenta nie ma zakresu. Domyślnie brak (bez kontroli zakresu)." },
        files: { ...PATH_LIST, description: "Przenosi wyłącznie wskazane pliki i katalogi. Domyślnie wszystkie zmienione." },
        committed_only: { type: "boolean", description: "Przenosi stan zatwierdzony w gałęzi worktree bez zmian niezatwierdzonych. Domyślnie false." },
        on_conflict: { type: "string", enum: ["stop", "skip", "theirs"], description: "Postępowanie z konfliktem: stop (wstrzymanie), skip (pominięcie pliku) albo theirs (wersja worktree, wymaga intended). Domyślnie stop." },
        intended: { ...PATH_LIST, description: "Pliki spoza zakresu zapisu i pliki nadpisywane, potwierdzone jako zamierzone po alarmie. Domyślnie brak." },
        diff_lines: { type: "integer", minimum: 0, maximum: 400, description: "Liczba wierszy próbki różnic w podglądzie. Domyślnie 20." },
      },
      run: runPreview,
    },
    apply: { description: "wykonuje plan z podglądu", properties: { plan_id: PLAN_ID }, required: ["plan_id"], run: runApply },
    diff: {
      description: "pełna różnica planu albo jednego pliku",
      sideEffects: "read",
      properties: { plan_id: PLAN_ID, file_path: { type: "string", minLength: 1, description: "Plik planu, którego różnica ma zostać zwrócona. Domyślnie wszystkie pliki planu." } },
      required: ["plan_id"],
      run: runDiff,
    },
  },
});

export { agentMerge };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
