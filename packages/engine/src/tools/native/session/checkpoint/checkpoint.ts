// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/checkpoint/checkpoint.ts
// Responsibility:   moduł definiuje narzędzie, które zapisuje, wypisuje, porównuje i przywraca punkty kontrolne plików przestrzeni roboczej, oraz łączy zapis punktów automatycznych z sygnałem tury rozmowy.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa oraz z modułów actions, compare, restore, settings i store programu punktów kontrolnych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError, defineCommandTool, hasOperatorRole, requireOperator } from "../../core/index.ts";
import type { CallRole, DeliveryMode, JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { openSafety } from "../../safety/index.ts";
import { KIND_LABELS, alarmLine, capturePoint, currentTurn, executeRestore, formatSize, pointLine, previewLines, previewRestore, previewSummary, restoredText } from "./actions.ts";
import { LETTERS, compareSides, comparisonText, countsText, currentSide, pointSide } from "./compare.ts";
import { absolutePaths, planRestore } from "./restore.ts";
import { ENV_PREFIX, MEBIBYTE, MODES, isMode, readStored, workspaceRoots, writeStored } from "./settings.ts";
import type { StoredSettings } from "./settings.ts";
import { BASE_ID, CheckpointStore } from "./store.ts";
import type { CaptureOutcome, Point } from "./store.ts";

type Input = Record<string, unknown>;

/** Typ dotyczy: dane przywrócenia przekazywane do wykonania: punkt oraz ścieżki ograniczające zakres. */
interface RestorePayload {
  point: string;
  paths: string[];
  external: number;
}

/** Stała dotyczy: nazwa narzędzia punktów kontrolnych. */
const TOOL = "SessionCheckpoint";
const LIST_DEFAULT = 20;

const CHECKPOINT_ID: JsonSchemaProperty = { type: "string", pattern: "^cp-[0-9]+$", description: "Identyfikator punktu kontrolnego (cp-N; cp-0 to stan początkowy sesji). Domyślnie najnowszy punkt." };
const PATHS: JsonSchemaProperty = { type: "array", items: { type: "string", minLength: 1 }, maxItems: 500, description: "Pliki i katalogi zawężające operację (ścieżki bezwzględne albo względem katalogu roboczego). Domyślnie wszystkie pliki punktu." };
const PLAN_ID: JsonSchemaProperty = { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu; wykonuje zaplanowaną operację. Domyślnie brak (podgląd)." };
const LABEL: JsonSchemaProperty = { type: "string", minLength: 1, maxLength: 200, description: "Etykieta punktu kontrolnego. Domyślnie „punkt ręczny” albo „tura N”." };

function text(input: Input, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value.trim() : "";
}

function strings(input: Input, name: string): string[] {
  const value = input[name];
  return Array.isArray(value) ? value.map(String) : [];
}

/** Funkcja dotyczy: punkt wskazany parametrem; bez parametru najnowszy, a w sesji bez punktów stan początkowy. */
function chosen(store: CheckpointStore, input: Input): Point {
  const id = text(input, "checkpoint_id");
  return id === "" ? (store.latest() ?? store.base()) : store.get(id);
}

function stored(store: CheckpointStore, input: Input): Point {
  const point = chosen(store, input);
  if (point.id === BASE_ID) throw new ToolError("invalid_argument", "Stan początkowy cp-0 nie podlega zmianie ani usunięciu.");
  return point;
}

/** Funkcja dotyczy: liczniki stanu poza punktem: wpisy nieczytelne, pliki ponad limit i nazwy z wykazu wykluczeń. */
function skippedText(point: Point): string {
  return "pominięte: nieczytelne " + String(point.skipped.protected) + ", ponad limit rozmiaru " + String(point.skipped.large) + ", wykluczone nazwy " + String(point.skipped.excluded ?? 0);
}

function captureLines(outcome: CaptureOutcome, store: CheckpointStore): string[] {
  const point = outcome.point;
  const lines = [pointLine(point) + ": " + countsText({ modify: point.counts.modified, create: point.counts.created, delete: point.counts.deleted, mode: 0 }) + " | od poprzedniego " + String(point.delta) + " | magazyn +" + formatSize(point.added)];
  if (outcome.baselines.length > 0) lines.push("stan początkowy zapisany: " + outcome.baselines.join(", "));
  if (point.external.length > 0) lines.push("zmienione poza narzędziami sesji " + String(point.external.length) + ": " + point.external.join(", "));
  if (point.skipped.protected + point.skipped.large + (point.skipped.excluded ?? 0) > 0) lines.push(skippedText(point));
  if (outcome.pruned.length > 0) lines.push("usunięto najstarsze punkty automatyczne: " + outcome.pruned.join(", "));
  if (outcome.usage > store.settings.maxBytes) lines.push("magazyn ponad limit: " + formatSize(outcome.usage) + " z " + formatSize(store.settings.maxBytes));
  return lines;
}

function baseline(store: CheckpointStore, context: ToolContext): ToolResult {
  const created = store.ensureBaselines(workspaceRoots(context));
  const files = store.baselines().reduce((sum, item) => sum + Object.keys(item.files).length, 0);
  return { text: BASE_ID + " stan początkowy: korzeni " + String(store.baselines().length) + ", plików " + String(files) + (created.length > 0 ? " | zapisano " + created.join(", ") : ""), data: { id: BASE_ID, created, files } };
}

async function create(input: Input, context: ToolContext): Promise<ToolResult> {
  const automatic = input["automatic"] === true;
  if (automatic) requireOperator(context, "Punkt automatyczny tworzy wyłącznie sygnał końca tury Code CLI.");
  const store = new CheckpointStore(context);
  const mode = store.settings.mode;
  if (automatic && mode !== "turn") return { text: "punkty automatyczne wyłączone (tryb " + mode + ")", silent: true };
  if (mode === "off") throw new ToolError("checkpoint_disabled", "Punkty kontrolne są wyłączone (tryb off).", "Tryb zmienia Operator poleceniem settings albo zmienną " + ENV_PREFIX + "MODE.");
  const turn = typeof input["turn"] === "number" ? input["turn"] : currentTurn(store);
  if (automatic && turn === 0) return baseline(store, context);
  const label = text(input, "label") || (automatic ? "tura " + String(turn) : "punkt ręczny");
  const outcome = capturePoint(context, store, { kind: automatic ? "auto" : "manual", label, turn, pinned: input["pinned"] === true });
  return { text: captureLines(outcome, store).join("\n"), data: { id: outcome.point.id, turn, kind: outcome.point.kind, counts: outcome.point.counts, delta: outcome.point.delta, external: outcome.point.external, pruned: outcome.pruned } };
}

async function list(input: Input, context: ToolContext): Promise<ToolResult> {
  const store = new CheckpointStore(context);
  const points = store.points().reverse();
  const kinds = (["auto", "manual", "safety", "attempt"] as const).flatMap((kind) => {
    const count = points.filter((point) => point.kind === kind).length;
    return count > 0 ? [KIND_LABELS[kind] + " " + String(count)] : [];
  });
  const head = "punktów " + String(points.length) + (kinds.length > 0 ? ": " + kinds.join(", ") : "") + " | przypięte " + String(points.filter((point) => point.pinned).length) + " | magazyn " + formatSize(store.usage()) + " z " + formatSize(store.settings.maxBytes) + " | tryb " + store.settings.mode;
  const limit = typeof input["limit"] === "number" ? input["limit"] : LIST_DEFAULT;
  const shown = points.slice(0, limit);
  const rest = points.length > shown.length ? ["… starszych " + String(points.length - shown.length)] : [];
  return { text: [head, ...shown.map(pointLine), ...rest].join("\n"), data: { points: points.map(({ changes: _changes, ...meta }) => meta) } };
}

async function show(input: Input, context: ToolContext): Promise<ToolResult> {
  const store = new CheckpointStore(context);
  const point = chosen(store, input);
  const initial = store.state({ ...store.base(), roots: point.roots });
  const steps = planRestore(store.state(point), initial).steps;
  const lines = [pointLine(point), "korzenie: " + point.roots.join(", "), "od poprzedniego punktu " + String(point.delta) + " | " + skippedText(point)];
  if (point.external.length > 0) lines.push("zmienione poza narzędziami sesji " + String(point.external.length) + ":", ...point.external.map((path) => "! " + path));
  return { text: [...lines, ...steps.map((step) => LETTERS[step.kind] + " " + step.path)].join("\n"), data: point };
}

async function diff(input: Input, context: ToolContext): Promise<ToolResult> {
  const store = new CheckpointStore(context);
  const point = chosen(store, input);
  const against = text(input, "against");
  const other = against === "" ? currentSide(store, point.roots) : pointSide(store, store.get(against));
  const comparison = compareSides(pointSide(store, point), other, absolutePaths(strings(input, "paths"), context.cwd), input["patch"] === true);
  return { text: comparisonText(comparison), data: { from: comparison.from, to: comparison.to, counts: comparison.counts, files: comparison.files } };
}

function planRestoreCall(input: Input, context: ToolContext, store: CheckpointStore): ToolResult {
  const point = chosen(store, input);
  const paths = absolutePaths(strings(input, "paths"), context.cwd);
  const preview = previewRestore(context, store, point, paths);
  if (preview.plan.steps.length === 0) return { text: ["bez zmian: stan bieżący jest zgodny z " + point.id, ...previewLines(preview)].join("\n"), data: { id: point.id, steps: 0 } };
  const files = preview.plan.steps.map((step) => step.path);
  const payload: RestorePayload = { point: point.id, paths, external: preview.external.length };
  const plan = openSafety(context).plans.create({ tool: TOOL, kind: "restore", summary: "przywrócenie " + point.id, files, payload });
  const confirm = preview.external.length > 0 ? " confirm_external=true" : "";
  const lines = [...alarmLine(preview), plan.id + " przywrócenie " + point.id + " (tura " + String(point.turn) + ", „" + point.label + "”): " + previewSummary(preview), "wykonanie: " + TOOL + " action=restore plan_id=" + plan.id + confirm, ...previewLines(preview)];
  return { text: lines.join("\n"), data: { plan_id: plan.id, id: point.id, external: preview.external, blocked: preview.plan.blocked, steps: preview.plan.steps.map((step) => ({ path: step.path, kind: step.kind })) } };
}

async function applyRestoreCall(input: Input, context: ToolContext, store: CheckpointStore): Promise<ToolResult> {
  const plans = openSafety(context).plans;
  const payload = plans.peek<RestorePayload>(text(input, "plan_id")).payload;
  if (payload.external > 0 && input["confirm_external"] !== true) throw new ToolError("external_changes", "Plan nadpisuje " + String(payload.external) + " plików zmienionych poza narzędziami sesji.", "Powtórz wywołanie z confirm_external=true albo zawęź przywrócenie parametrem paths.");
  const point = store.get(payload.point);
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: point.roots.join(", ") });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na przywrócenie punktu kontrolnego.");
  plans.redeem<RestorePayload>(text(input, "plan_id"), TOOL);
  const result = executeRestore(context, store, point, payload.paths, { kind: "safety", label: "przed przywróceniem " + point.id });
  const lines = ["przywrócono " + point.id + ": " + restoredText(result), "cofnięcie: " + TOOL + " action=restore checkpoint_id=" + result.guard.id + " (punkt bezpieczeństwa)", "operacje: " + (result.outcome.operations.join(", ") || "brak")];
  return { text: lines.join("\n"), isError: result.remaining > 0, data: { id: point.id, safety_id: result.guard.id, operations: result.outcome.operations, counts: result.outcome.counts, remaining: result.remaining } };
}

async function restore(input: Input, context: ToolContext): Promise<ToolResult> {
  const store = new CheckpointStore(context);
  return text(input, "plan_id") !== "" ? applyRestoreCall(input, context, store) : planRestoreCall(input, context, store);
}

async function pin(input: Input, context: ToolContext): Promise<ToolResult> {
  const store = new CheckpointStore(context);
  const point = stored(store, input);
  point.pinned = input["pinned"] !== false;
  store.save(point);
  return { text: pointLine(point), data: { id: point.id, pinned: point.pinned } };
}

async function label(input: Input, context: ToolContext): Promise<ToolResult> {
  const store = new CheckpointStore(context);
  const point = stored(store, input);
  point.label = text(input, "label");
  store.save(point);
  return { text: pointLine(point), data: { id: point.id, label: point.label } };
}

function removable(store: CheckpointStore, ids: readonly string[], context: ToolContext): Point[] {
  const points = ids.map((id) => store.get(id));
  for (const point of points) {
    if (point.id === BASE_ID) throw new ToolError("invalid_argument", "Stan początkowy cp-0 nie podlega usunięciu.");
    if (point.pinned) throw new ToolError("pinned", "Punkt " + point.id + " jest przypięty.", "Zdejmij przypięcie poleceniem pin z pinned=false.");
    if (point.kind === "attempt" && !hasOperatorRole(context)) throw new ToolError("operator_required", "Punkt " + point.id + " przechowuje próbę tury; usuwa go wyłącznie Operator.");
  }
  return points;
}

async function remove(input: Input, context: ToolContext): Promise<ToolResult> {
  const store = new CheckpointStore(context);
  const plans = openSafety(context).plans;
  if (text(input, "plan_id") !== "") {
    const ids = plans.redeem<{ ids: string[] }>(text(input, "plan_id"), TOOL).payload.ids;
    const usage = store.remove(removable(store, ids, context).map((point) => point.id));
    context.audit({ event: "checkpoint_remove", points: ids });
    return { text: "usunięto " + ids.join(", ") + " | magazyn " + formatSize(usage), data: { ids, usage } };
  }
  const ids = strings(input, "checkpoint_ids");
  if (ids.length === 0) throw new ToolError("invalid_argument", "Polecenie remove wymaga pola checkpoint_ids (podgląd) albo plan_id (wykonanie).");
  const points = removable(store, ids, context);
  const plan = plans.create({ tool: TOOL, kind: "remove", summary: "usunięcie punktów " + ids.join(", "), files: [], payload: { ids } });
  const lines = [plan.id + " usunięcie punktów: " + String(points.length) + " (usunięcia nie da się cofnąć narzędziem)", "wykonanie: " + TOOL + " action=remove plan_id=" + plan.id, ...points.map(pointLine)];
  return { text: lines.join("\n"), data: { plan_id: plan.id, ids } };
}

function settingsChange(input: Input): StoredSettings {
  const change: StoredSettings = {};
  if (isMode(input["mode"])) change.mode = input["mode"];
  if (typeof input["max_points"] === "number") change.max_points = input["max_points"];
  if (typeof input["max_size_mb"] === "number") change.max_size_mb = input["max_size_mb"];
  return change;
}

async function settings(input: Input, context: ToolContext): Promise<ToolResult> {
  const change = settingsChange(input);
  if (Object.keys(change).length > 0) {
    requireOperator(context, "Ustawienia punktów kontrolnych zmienia wyłącznie Operator.");
    writeStored(context, change);
    context.audit({ event: "checkpoint_settings", ...change });
  }
  const store = new CheckpointStore(context);
  const current = store.settings;
  const source = readStored(context).mode !== undefined ? "przełącznik" : isMode((context.env[ENV_PREFIX + "MODE"] ?? "").trim()) ? "zmienna" : "domyślny";
  const lines = [
    "tryb " + current.mode + " (" + source + "; " + MODES.join(" | ") + ") | limit punktów " + String(current.maxPoints) + " | limit magazynu " + formatSize(current.maxBytes) + " | plik do " + formatSize(current.fileMaxBytes) + " | plików do " + String(current.maxFiles),
    "magazyn: punktów " + String(store.points().length) + ", " + formatSize(store.usage()) + " | " + store.directory,
    "korzenie: " + workspaceRoots(context).join(", "),
    "wykluczenia: " + current.exclude.join(", "),
  ];
  return { text: lines.join("\n"), data: { ...current, max_size_mb: current.maxBytes / MEBIBYTE, source, directory: store.directory } };
}

/**
 * Definicja narzędzia SessionCheckpoint, które zapisuje, wypisuje, porównuje i przywraca punkty kontrolne plików przestrzeni roboczej. Przywrócenie przebiega w dwóch krokach: podglądu i wykonania. Błędy argumentów są zgłaszane jako `ToolError`, a efektem ubocznym jest zapis punktów oraz, przy przywracaniu, zmiana plików.
 */
const sessionCheckpoint = defineCommandTool({
  name: TOOL,
  description:
    "Punkty kontrolne sesji: stan plików zmienionych w sesji we wszystkich korzeniach przestrzeni roboczej (także nieśledzonych, utworzonych i usuniętych) oraz pustych katalogów, bez git. Punkt nie obejmuje katalogów i plików o nazwach z wykazu wykluczeń (domyślnie node_modules, .venv, venv, __pycache__, .cache, dist, build, target, .next) ani wpisów nieczytelnych; wynik podaje ich liczbę jako stan nieodtwarzany. Punkt powstaje samoczynnie po każdej turze albo na żądanie z etykietą. Przywrócenie przebiega w dwóch krokach: podgląd z identyfikatorem planu, potem wykonanie; przed zmianą powstaje punkt bezpieczeństwa, więc przywrócenie da się cofnąć. Wynik jest doręczany samoczynnie.",
  sideEffects: "write",
  parameter: "action",
  defaultCommand: "list",
  commands: {
    create: {
      description: "tworzy punkt kontrolny bieżącego stanu plików",
      properties: {
        label: LABEL,
        pinned: { type: "boolean", description: "Przypina punkt: nie podlega usuwaniu ponad limit. Domyślnie true w poleceniu pin, false w poleceniu create." },
        automatic: { type: "boolean", description: "Punkt automatyczny końca tury; ustawia wyłącznie sygnał końca tury Code CLI z rolą Operatora. Domyślnie false." },
        turn: { type: "integer", minimum: 0, maximum: 1_000_000, description: "Numer tury punktu; 0 z automatic=true zapisuje sam stan początkowy. Domyślnie tura w toku." },
      },
      run: create,
    },
    list: {
      description: "wykaz punktów od najnowszego: numer tury, czas, etykieta, liczba plików, rozmiar",
      sideEffects: "read",
      control: true,
      properties: { limit: { type: "integer", minimum: 1, maximum: 1000, description: "Najwyżej tyle punktów. Domyślnie 20." } },
      run: list,
    },
    show: { description: "szczegóły punktu i pliki zmienione w sesji", sideEffects: "read", control: true, properties: { checkpoint_id: CHECKPOINT_ID }, run: show },
    diff: {
      description: "różnica od punktu do stanu bieżącego albo do innego punktu: zestawienie i pliki",
      sideEffects: "read",
      properties: {
        checkpoint_id: CHECKPOINT_ID,
        against: { type: "string", pattern: "^cp-[0-9]+$", description: "Drugi punkt porównania. Domyślnie bieżący stan plików." },
        paths: PATHS,
        patch: { type: "boolean", description: "Dołącza różnice treści plików tekstowych. Domyślnie false (zestawienie i wykaz plików)." },
      },
      run: diff,
    },
    restore: {
      description: "przywraca pliki do stanu punktu: bez plan_id podgląd plików zmienianych, tworzonych i usuwanych, z plan_id wykonanie",
      properties: {
        checkpoint_id: CHECKPOINT_ID,
        paths: PATHS,
        plan_id: PLAN_ID,
        confirm_external: { type: "boolean", description: "Potwierdza nadpisanie plików zmienionych po punkcie poza narzędziami sesji, wymienionych w alarmie podglądu. Domyślnie false." },
      },
      run: restore,
    },
    pin: {
      description: "przypina punkt albo zdejmuje przypięcie",
      properties: { checkpoint_id: CHECKPOINT_ID, pinned: { type: "boolean", description: "Przypina punkt: nie podlega usuwaniu ponad limit. Domyślnie true w poleceniu pin, false w poleceniu create." } },
      run: pin,
    },
    label: { description: "zmienia etykietę punktu", properties: { checkpoint_id: CHECKPOINT_ID, label: LABEL }, required: ["label"], run: label },
    remove: {
      description: "usuwa punkty: z checkpoint_ids podgląd, z plan_id wykonanie",
      properties: {
        checkpoint_ids: { type: "array", items: { type: "string", pattern: "^cp-[0-9]+$" }, minItems: 1, maxItems: 200, description: "Identyfikatory punktów do usunięcia. Domyślnie brak." },
        plan_id: PLAN_ID,
      },
      run: remove,
    },
    settings: {
      description: "pokazuje ustawienia punktów; zmiana wymaga roli Operatora",
      control: true,
      properties: {
        mode: { type: "string", enum: [...MODES], description: "Tryb punktów: turn (po każdej turze), manual (tylko ręcznie), off (wyłączone). Domyślnie bez zmiany." },
        max_points: { type: "integer", minimum: 1, maximum: 100_000, description: "Limit liczby punktów. Domyślnie bez zmiany." },
        max_size_mb: { type: "integer", minimum: 1, maximum: 1_000_000, description: "Limit rozmiaru magazynu w MiB. Domyślnie bez zmiany." },
      },
      run: settings,
    },
  },
});

/** Sygnał końca tury agenta głównego podawany przez Code CLI. */
interface TurnSignal {
  onTurnEnd(listener: (turn: { number: number }) => void): () => void;
}

/** Typ dotyczy: wąski interfejs zgłaszania wywołań narzędzia, potrzebny do zapisu punktu po zakończeniu tury rozmowy. */
interface TurnSubmit {
  submit(name: string, input: unknown, options?: { role?: CallRole; delivery?: DeliveryMode }): unknown;
}

/** Zapisuje stan początkowy sesji i po każdej turze zleca punkt automatyczny z rolą Operatora. */
function connectTurnSignal(signal: TurnSignal, executor: TurnSubmit): () => void {
  const request = (turn: number): void => {
    executor.submit(TOOL, { action: "create", automatic: true, turn }, { role: "operator", delivery: "error" });
  };
  request(0);
  return signal.onTurnEnd((turn) => request(turn.number));
}

export { TOOL, sessionCheckpoint, connectTurnSignal };
export type { RestorePayload, TurnSignal, TurnSubmit };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
