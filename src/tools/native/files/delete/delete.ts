// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/delete/delete (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie usuwania plików i katalogów do kosza sesji w dwóch
//   krokach: podgląd planu z kontrolą pozostawionych odwołań oraz wykonanie planu jedną operacją
//   dziennika. Udostępnia także przywracanie usuniętych pozycji oraz wykaz kosza, z alarmem
//   wstrzymującym usunięcie, gdy w innych plikach pozostają odwołania do usuwanych pozycji.
// Zależności: moduł `node:path`, funkcje definicji narzędzia, błędu i typy z sektora rdzenia
//   narzędzi, funkcje warstwy bezpieczeństwa oraz moduły `references` i `targets` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { dirname } from "node:path";
import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../../core/index.ts";
import { buildAlarm, openSafety } from "../../safety/index.ts";
import type { FileChange, OperationRecord } from "../../safety/index.ts";
import { describeLeftovers, leftoverReferences, projectRoot, referenceGroups } from "./references.ts";
import type { LeftoverSummary } from "./references.ts";
import { anchor, formatBytes, readLimits, selectTargets } from "./targets.ts";
import type { Target } from "./targets.ts";

/** Treść planu usunięcia zapisana między podglądem a wykonaniem. */
interface DeletePayload {
  targets: Target[];
  root: string;
  references: boolean;
}

const TOOL = "Delete";
const TARGET_LINES_MAX = 8;
const REFERENCE_LINES = 5;
const LIST_LIMIT = 20;
const KIND_LABELS: Readonly<Record<Target["kind"], string>> = { file: "plik", directory: "katalog", link: "dowiązanie", other: "pozycja" };

const PLAN_ID: JsonSchemaProperty = { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu. Domyślnie brak (wymagany)." };
const OPERATION_ID: JsonSchemaProperty = { type: "string", pattern: "^op-[0-9]+$", description: "Identyfikator operacji usunięcia z wyniku albo z wykazu kosza (op-N). Domyślnie brak (wymagany)." };
const INTENDED: JsonSchemaProperty = { type: "array", items: { type: "string", minLength: 1 }, maxItems: 500, description: "Pliki z pozostawionymi odwołaniami potwierdzone jako zamierzone; nazwy podaje alarm. Domyślnie brak." };
const PATHS: JsonSchemaProperty = { type: "array", items: { type: "string", minLength: 1 }, minItems: 1, maxItems: 200, description: "Ścieżki plików i katalogów; w poleceniu plan także wzorce nazw (*, **, ?, {a,b}) względem katalogu roboczego, w poleceniu restore pozycje do przywrócenia. Domyślnie brak (plan: wymagany; restore: wszystkie pozycje operacji)." };
const FORCE: JsonSchemaProperty = { type: "boolean", description: "Przywraca mimo konfliktu z pozycją utworzoną później pod tą samą ścieżką; pozycja bieżąca trafia do migawki. Domyślnie false." };

/**
 * Odrzuca usuwanie na celu zdalnym. Kosz sesji, plany i przywracanie obejmują wyłącznie dysk hosta lokalnego,
 * więc usunięcie na celu zdalnym byłoby nieodwracalne; takie usunięcie wykonuje świadomie polecenie terminala.
 */
function requireLocal(context: ToolContext): void {
  if (context.transport.kind === "local") return;
  throw new ToolError("unsupported_remote", "Delete nie usuwa na celu zdalnym: kosz sesji obejmuje wyłącznie host lokalny, więc usunięcie byłoby nieodwracalne.", "Na celu zdalnym usuwa polecenie terminala (rm), które przechodzi kontrolę poleceń niszczących.");
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function totals(targets: readonly Target[]): string {
  const files = targets.reduce((sum, target) => sum + target.files, 0);
  const bytes = targets.reduce((sum, target) => sum + target.bytes, 0);
  return "pozycji " + String(targets.length) + ", plików " + String(files) + ", " + formatBytes(bytes);
}

function targetLines(targets: readonly Target[]): string[] {
  const lines = targets.slice(0, TARGET_LINES_MAX).map((target) => "  " + KIND_LABELS[target.kind] + " " + target.path + (target.kind === "directory" ? " (plików " + String(target.files) + ", " + formatBytes(target.bytes) + ")" : ""));
  if (targets.length > TARGET_LINES_MAX) lines.push("  … oraz " + String(targets.length - TARGET_LINES_MAX) + " kolejnych");
  return lines;
}

function referenceRoot(input: Record<string, unknown>, context: ToolContext, targets: readonly Target[]): string {
  if (typeof input["root"] === "string") return context.guard.check("read", input["root"], context.cwd);
  const first = targets[0];
  return first === undefined ? context.cwd : projectRoot(dirname(first.path), context.cwd);
}

async function collectLeftovers(context: ToolContext, payload: DeletePayload, limit: number): Promise<LeftoverSummary> {
  if (!payload.references) return { leftovers: [], unchecked: 0 };
  context.emit("kontrola odwołań do usuwanych pozycji");
  return leftoverReferences(context, payload.targets, payload.root, limit);
}

function alarmOf(summary: LeftoverSummary, payload: DeletePayload, intended: readonly string[]): string | null {
  const groups = referenceGroups(summary.leftovers, payload.root, intended);
  return groups.length === 0 ? null : buildAlarm({ target: "usunięcie " + payload.targets.map((target) => target.path).join(", "), groups });
}

/**
 * Składa podgląd usunięcia: wyznacza pozycje, przeprowadza kontrolę pozostawionych odwołań i tworzy
 * plan z identyfikatorem, niczego nie usuwając.
 *
 * @param input Wartości wejściowe wywołania narzędzia (ścieżki, tryb rekurencji, kontrola odwołań).
 * @param context Kontekst wywołania narzędzia.
 * @returns Obietnica rozwiązywana wynikiem narzędzia z podglądem usunięcia.
 */
async function runPlan(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  requireLocal(context);
  const limits = readLimits(context);
  const selection = selectTargets(strings(input["paths"]), context, { recursive: input["recursive"] === true, skipMissing: input["on_missing"] === "skip", limits });
  if (selection.targets.length === 0) return { text: "Bez zmian: żadna ze wskazanych ścieżek nie istnieje.", data: { plan: null, targets: [], missing: selection.missing } };
  const payload: DeletePayload = { targets: selection.targets, root: referenceRoot(input, context, selection.targets), references: limits.references && input["check_references"] !== false };
  const summary = await collectLeftovers(context, payload, limits.referenceTargets);
  const alarm = alarmOf(summary, payload, []);
  const plan = openSafety(context).plans.create<DeletePayload>({ tool: TOOL, kind: "delete", summary: "usunięcie: " + totals(payload.targets), files: payload.targets.map((target) => target.path), payload });
  const lines = alarm === null ? [] : [alarm];
  lines.push("PODGLĄD " + plan.id + ": usunięcie do kosza sesji — " + totals(payload.targets), ...targetLines(payload.targets));
  if (selection.missing.length > 0) lines.push("  pominięto nieistniejące: " + selection.missing.join(", "));
  lines.push(...describeLeftovers(summary, payload.references, REFERENCE_LINES));
  lines.push("Wykonanie: Delete action=apply plan_id=" + plan.id + (alarm === null ? "" : " z parametrem intended z alarmu") + " (plan traci ważność po zmianie plików).");
  return { text: lines.join("\n"), keep: "both", data: { plan: plan.id, targets: payload.targets, missing: selection.missing, references: summary.leftovers, blocked: alarm !== null } };
}

/**
 * Wykonuje wcześniej przygotowany plan usunięcia: ponawia kontrolę odwołań, uzyskuje zgodę i przenosi
 * pozycje do kosza sesji jedną operacją dziennika.
 *
 * @param input Wartości wejściowe wywołania narzędzia (identyfikator planu, potwierdzone odwołania).
 * @param context Kontekst wywołania narzędzia.
 * @returns Obietnica rozwiązywana wynikiem narzędzia opisującym rezultat usunięcia.
 * @throws Błąd narzędzia, gdy brak zgody na usunięcie.
 */
async function runApply(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  requireLocal(context);
  const safety = openSafety(context);
  const planId = String(input["plan_id"]);
  const pending = safety.plans.peek<DeletePayload>(planId);
  if (pending.tool !== TOOL || safety.plans.changed(pending).length > 0) safety.plans.redeem<DeletePayload>(planId, TOOL);
  const payload = pending.payload;
  const summary = await collectLeftovers(context, payload, readLimits(context).referenceTargets);
  const alarm = alarmOf(summary, payload, strings(input["intended"]));
  if (alarm !== null) return { text: alarm + "\nPlan " + planId + " pozostaje ważny: powtórz action=apply z plan_id i intended.", isError: true, data: { plan: planId, blocked: true, references: summary.leftovers } };
  for (const target of payload.targets) context.guard.check("delete", target.path, context.cwd);
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: payload.targets.map((target) => target.path).join(", ") });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na usunięcie" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
  safety.plans.redeem<DeletePayload>(planId, TOOL);
  const transaction = safety.changes.begin({ summary: "usunięcie: " + totals(payload.targets), tool: TOOL });
  for (const target of payload.targets) transaction.remove(target.path);
  const record = transaction.commit() as OperationRecord;
  context.audit({ event: "delete", operation: record.id, entries: payload.targets.length });
  const lines = [record.id + " usunięto do kosza sesji: " + totals(payload.targets), ...targetLines(payload.targets), ...describeLeftovers(summary, payload.references, REFERENCE_LINES), "Przywrócenie: Delete action=restore operation_id=" + record.id];
  return { text: lines.join("\n"), data: { operation: record.id, targets: payload.targets, references: summary.leftovers } };
}

function restorablePaths(input: Record<string, unknown>, context: ToolContext, pending: readonly FileChange[], id: string): string[] {
  const requested = strings(input["paths"]);
  if (requested.length === 0) return pending.map((file) => file.path);
  const available = new Set(pending.map((file) => file.path));
  const paths = requested.map((path) => anchor(context.guard.check("write", path, context.cwd)));
  const unknown = paths.filter((path) => !available.has(path));
  if (unknown.length > 0) throw new ToolError("not_in_trash", "Operacja " + id + " nie ma w koszu pozycji: " + unknown.join(", ") + ".", "Dostępne: " + [...available].join(", ") + ".");
  return paths;
}

/**
 * Przywraca z kosza sesji pozycje wskazanej operacji usunięcia: wszystkie albo wybrane ścieżki.
 *
 * @param input Wartości wejściowe wywołania narzędzia (identyfikator operacji, ścieżki, wymuszenie).
 * @param context Kontekst wywołania narzędzia.
 * @returns Obietnica rozwiązywana wynikiem narzędzia opisującym rezultat przywrócenia.
 * @throws Błąd narzędzia, gdy operacja nie zawiera usunięć albo brak zgody na przywrócenie.
 */
async function runRestore(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  requireLocal(context);
  const changes = openSafety(context).changes;
  const id = String(input["operation_id"]);
  const record = changes.get(id);
  const deleted = record.files.filter((file) => file.action === "delete");
  if (deleted.length === 0 || record.state !== "committed") throw new ToolError("not_deletion", "Operacja " + id + " nie zawiera usunięć.", "Wykaz kosza: Delete action=list.");
  const pending = deleted.filter((file) => file.undoneBy === null);
  if (pending.length === 0) return { text: "Bez zmian: pozycje operacji " + id + " zostały już przywrócone.", data: { operation: null, restored: [] } };
  const paths = restorablePaths(input, context, pending, id);
  for (const path of paths) context.guard.check("write", path, context.cwd);
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: paths.join(", ") });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na przywrócenie" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
  const options = { force: input["force"] === true, tool: TOOL };
  const whole = paths.length === record.files.filter((file) => file.undoneBy === null).length;
  const operations = whole ? [changes.undo({ kind: "operation", id }, options).operation] : paths.map((path) => changes.undo({ kind: "file", path, since: id }, options).operation);
  const ids = operations.filter((operation): operation is OperationRecord => operation !== null).map((operation) => operation.id);
  const lines = [(ids.join(", ") || "bez zmian") + " przywrócono z kosza sesji: pozycji " + String(paths.length) + " (" + id + ")", ...paths.slice(0, TARGET_LINES_MAX).map((path) => "  " + path)];
  if (paths.length > TARGET_LINES_MAX) lines.push("  … oraz " + String(paths.length - TARGET_LINES_MAX) + " kolejnych");
  return { text: lines.join("\n"), data: { operations: ids, restored: paths, from: id } };
}

function trashLine(record: OperationRecord, file: FileChange): string {
  const state = file.undoneBy === null ? "" : " [przywrócono: " + file.undoneBy + "]";
  return record.id + " " + new Date(record.at).toISOString().slice(11, 19) + " " + record.tool + " " + (file.directory ? "katalog " : "plik ") + file.path + state;
}

/**
 * Składa wykaz kosza sesji od najnowszej operacji usunięcia, opcjonalnie z pozycjami już przywróconymi.
 *
 * @param input Wartości wejściowe wywołania narzędzia (limit pozycji, uwzględnienie przywróconych).
 * @param context Kontekst wywołania narzędzia.
 * @returns Obietnica rozwiązywana wynikiem narzędzia z wykazem kosza.
 */
async function runList(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const changes = openSafety(context).changes;
  const limit = typeof input["limit"] === "number" ? input["limit"] : LIST_LIMIT;
  const withRestored = input["restored"] === true;
  const rows: { line: string; operation: string; path: string; restored: boolean }[] = [];
  for (const record of changes.list({ deleted: true })) {
    if (record.state !== "committed") continue;
    for (const file of record.files) {
      if (file.action !== "delete" || (file.undoneBy !== null && !withRestored)) continue;
      rows.push({ line: trashLine(record, file), operation: record.id, path: file.path, restored: file.undoneBy !== null });
    }
  }
  if (rows.length === 0) return { text: "Kosz sesji jest pusty.", data: { entries: [] } };
  const lines = ["Kosz sesji: pozycji " + String(rows.length), ...rows.slice(0, limit).map((row) => row.line)];
  if (rows.length > limit) lines.push("… oraz " + String(rows.length - limit) + " starszych (parametr limit)");
  return { text: lines.join("\n"), data: { entries: rows.slice(0, limit).map(({ operation, path, restored }) => ({ operation, path, restored })), total: rows.length } };
}

/** Narzędzie `Delete`: usuwanie plików i katalogów do kosza sesji w dwóch krokach, z przywracaniem i wykazem kosza. */
const deleteTool: ToolDefinition = defineCommandTool({
  name: TOOL,
  description:
    "Usuwa pliki i katalogi do kosza sesji w dwóch krokach: plan (podgląd z identyfikatorem planu, rozmiarem i wykazem odwołań pozostających w innych plikach) oraz apply (wykonanie planu). Pozostawione odwołania wstrzymują wykonanie alarmem do czasu potwierdzenia parametrem intended. Każde usunięcie jest jedną operacją dziennika: wszystko albo nic, przywracaną poleceniem restore albo narzędziem Undo. Ścieżki chronione, katalog roboczy, katalog sesji, dane repozytorium git i punkty montowania są odrzucane. Zastępuje polecenia usuwające w Bash i PowerShell.",
  sideEffects: "write",
  annotations: { destructiveHint: true, idempotentHint: false },
  defaultCommand: "plan",
  commands: {
    plan: {
      description: "podgląd usunięcia z identyfikatorem planu; niczego nie usuwa",
      sideEffects: "read",
      properties: {
        paths: PATHS,
        recursive: { type: "boolean", description: "Zezwala na usunięcie katalogu niepustego razem z zawartością. Domyślnie false." },
        on_missing: { type: "string", enum: ["error", "skip"], description: "Zachowanie przy nieistniejącej ścieżce: error albo skip. Domyślnie error." },
        root: { type: "string", minLength: 1, description: "Katalog przeszukiwany w kontroli pozostawionych odwołań. Domyślnie korzeń repozytorium git pierwszej ścieżki albo katalog roboczy." },
        check_references: { type: "boolean", description: "Wyszukuje odwołania do usuwanych pozycji pozostające w innych plikach. Domyślnie true." },
      },
      required: ["paths"],
      run: runPlan,
    },
    apply: { description: "wykonuje plan: przenosi pozycje do kosza sesji jedną operacją", properties: { plan_id: PLAN_ID, intended: INTENDED }, required: ["plan_id"], run: runApply },
    restore: {
      description: "przywraca z kosza sesji pozycje operacji usunięcia, wszystkie albo wskazane",
      properties: { operation_id: OPERATION_ID, paths: PATHS, force: FORCE },
      required: ["operation_id"],
      run: runRestore,
    },
    list: {
      description: "wykaz kosza sesji od najnowszej operacji",
      sideEffects: "read",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Najwyższa liczba pozycji w wykazie. Domyślnie 20." },
        restored: { type: "boolean", description: "Dołącza pozycje już przywrócone. Domyślnie false." },
      },
      run: runList,
    },
  },
});

export { deleteTool };
export type { DeletePayload };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
