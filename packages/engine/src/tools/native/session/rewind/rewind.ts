// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/rewind/rewind.ts
// Responsibility:   moduł definiuje narzędzie, które cofa rozmowę do wskazanej tury wraz z przywróceniem plików przestrzeni roboczej do punktu sprzed tej tury i zapisuje próbę cofnięcia w księdze.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa, z modułu conversation programu cofania oraz z modułów actions, compare i store programu punktów kontrolnych.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError, defineCommandTool, isFinished } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult, WorkRecord } from "../../core/index.ts";
import { openSafety } from "../../safety/index.ts";
import { alarmLine, capturePoint, currentTurn, executeRestore, previewLines, previewRestore, previewSummary, restoredText } from "../checkpoint/actions.ts";
import type { RestorePreview, RestoreResult } from "../checkpoint/actions.ts";
import { compareSides, comparisonText, currentSide, pointSide } from "../checkpoint/compare.ts";
import { CheckpointStore } from "../checkpoint/store.ts";
import type { Point } from "../checkpoint/store.ts";
import { addAttempt, conversationOf, findAttempt, readLedger } from "./conversation.ts";
import type { Attempt, ConversationControl, RetiredPoint } from "./conversation.ts";

type Input = Record<string, unknown>;
type RewindKind = "retry" | "change";

/** To cel cofnięcia: tura, ostatnia tura rozmowy i punkt sprzed tury. */
interface Target {
  turn: number;
  last: number;
  base: Point;
  message: string;
  startedAt: number | null;
}

interface Outline {
  target: Target;
  preview: RestorePreview;
  work: WorkRecord[];
}

/** To dane cofnięcia przekazywane do wykonania: rodzaj, tura i pozostałe dane. */
interface RewindPayload {
  kind: RewindKind | "adopt";
  turn: number;
  last: number;
  point: string;
  message: string;
  original: string;
  hint: string;
  attempt: string;
  external: number;
}

/** To nazwa narzędzia cofania rozmowy. */
const TOOL = "SessionRewind";
const RETIRED_SUFFIX = " (cofnięta)";
const HINT_PREFIX = "Wskazówka Operatora do ponownego wykonania: ";

const PLAN_ID: JsonSchemaProperty = { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu; wykonuje zaplanowane cofnięcie. Domyślnie brak (podgląd)." };
const CONFIRM: JsonSchemaProperty = { type: "boolean", description: "Potwierdza nadpisanie plików zmienionych poza narzędziami sesji, wymienionych w alarmie podglądu. Domyślnie false." };
const TURN: JsonSchemaProperty = { type: "integer", minimum: 1, maximum: 1_000_000, description: "Numer tury (kolejny numer wiadomości Operatora w rozmowie). Domyślnie ostatnia tura." };
const ATTEMPT: JsonSchemaProperty = { type: "string", pattern: "^[0-9]+\\.[0-9]+$", description: "Identyfikator zachowanej próby w postaci tura.numer (np. 3.1). Domyślnie brak (wymagany)." };

function text(input: Input, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value.trim() : "";
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function lastTurn(store: CheckpointStore, conversation: ConversationControl | null): number {
  const turns = conversation?.turns() ?? [];
  return turns.length > 0 ? Math.max(...turns.map((turn) => turn.number)) : currentTurn(store) - 1;
}

/** To punkt sprzed tury: stan początkowy dla tury pierwszej, dalej punkt automatyczny tury poprzedniej. */
function basePoint(store: CheckpointStore, turn: number): Point {
  if (turn === 1) return store.base();
  const point = store.points().reverse().find((item) => item.kind === "auto" && item.turn === turn - 1);
  if (point === undefined) throw new ToolError("point_missing", "Brak punktu automatycznego sprzed tury " + String(turn) + ".", "Cofanie tur wymaga trybu turn (SessionCheckpoint action=settings) i punktu nieusuniętego ponad limit; turę bez punktu cofa się razem z wcześniejszą turą, która ma punkt (wykaz: action=list).");
  return point;
}

function targetOf(store: CheckpointStore, conversation: ConversationControl | null, turn: number | null): Target {
  const last = lastTurn(store, conversation);
  if (last < 1) throw new ToolError("no_turn", "Brak zakończonej tury do cofnięcia.");
  const chosen = turn ?? last;
  if (chosen > last) throw new ToolError("invalid_argument", "Tura " + String(chosen) + " nie istnieje; ostatnia tura to " + String(last) + ".");
  const found = conversation?.turns().find((item) => item.number === chosen);
  return { turn: chosen, last, base: basePoint(store, chosen), message: found?.message ?? "", startedAt: found?.startedAt ?? null };
}

/** To zadania w tle zlecone od początku cofanej tury; bez znanego początku wszystkie niezakończone. */
function pendingWork(context: ToolContext, since: number | null): WorkRecord[] {
  return context.work.list().filter((record) => !isFinished(record) && record.id !== context.call.id && record.control !== true && (since === null || record.acceptedAt >= since));
}

function outlineOf(context: ToolContext, store: CheckpointStore, conversation: ConversationControl | null, turn: number | null): Outline {
  const target = targetOf(store, conversation, turn);
  return { target, preview: previewRestore(context, store, target.base, []), work: pendingWork(context, target.startedAt) };
}

function span(turn: number, last: number): string {
  return turn === last ? "tury " + String(turn) : "tur " + String(turn) + "–" + String(last);
}

function outlineHead(outline: Outline): string {
  const target = outline.target;
  return "cofnięcie " + span(target.turn, target.last) + " do " + target.base.id + ": " + previewSummary(outline.preview) + " | zadania w tle do zatrzymania " + String(outline.work.length);
}

function outlineRest(outline: Outline): string[] {
  const message = outline.target.message === "" ? [] : ["wiadomość tury " + String(outline.target.turn) + ": " + oneLine(outline.target.message)];
  const work = outline.work.length === 0 ? [] : ["zadania: " + outline.work.map((record) => record.id + " " + record.tool).join(", ")];
  return [...message, ...work, ...previewLines(outline.preview)];
}

function planRewind(context: ToolContext, kind: RewindKind, turn: number | null, compose: (original: string) => { message: string; hint: string }): ToolResult {
  const store = new CheckpointStore(context);
  const outline = outlineOf(context, store, conversationOf(context), turn);
  const target = outline.target;
  const composed = compose(target.message);
  const payload: RewindPayload = { kind, turn: target.turn, last: target.last, point: target.base.id, message: composed.message, original: target.message, hint: composed.hint, attempt: "", external: outline.preview.external.length };
  const files = outline.preview.plan.steps.map((step) => step.path);
  const plan = openSafety(context).plans.create({ tool: TOOL, kind, summary: "cofnięcie " + span(target.turn, target.last), files, payload });
  const confirm = payload.external > 0 ? " confirm_external=true" : "";
  const lines = [...alarmLine(outline.preview), plan.id + " " + outlineHead(outline), "wykonanie: " + TOOL + " action=" + kind + " plan_id=" + plan.id + confirm, "nowa wiadomość: " + oneLine(composed.message), ...outlineRest(outline)];
  return { text: lines.join("\n"), data: { plan_id: plan.id, turn: target.turn, last: target.last, point: target.base.id, external: outline.preview.external, work: outline.work.map((record) => record.id) } };
}

/** Wydaje plan po kontroli rodzaju, potwierdzenia zmian zewnętrznych i zgody. */
async function redeemPlan(input: Input, context: ToolContext, kind: RewindPayload["kind"]): Promise<RewindPayload> {
  const plans = openSafety(context).plans;
  const id = text(input, "plan_id");
  const payload = plans.peek<RewindPayload>(id).payload;
  if (payload.kind !== kind) throw new ToolError("plan_mismatch", "Plan " + id + " należy do polecenia " + payload.kind + ".");
  if (payload.external > 0 && input["confirm_external"] !== true) throw new ToolError("external_changes", "Plan nadpisuje " + String(payload.external) + " plików zmienionych poza narzędziami sesji.", "Powtórz wywołanie z confirm_external=true.");
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: payload.point });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na cofnięcie tury.");
  return plans.redeem<RewindPayload>(id, TOOL).payload;
}

/** Zatrzymuje turę w toku i zadania w tle cofanych tur; zwraca identyfikatory zatrzymanych zadań. */
async function halt(context: ToolContext, conversation: ConversationControl | null, turn: number): Promise<string[]> {
  const reason = "cofnięcie tury " + String(turn);
  const since = conversation?.turns().find((item) => item.number === turn)?.startedAt ?? null;
  await conversation?.stop(reason);
  return pendingWork(context, since).map((record) => context.work.stop(record.id, reason).id);
}

function keepAttempt(context: ToolContext, store: CheckpointStore, result: RestoreResult, draft: Omit<Attempt, "id" | "number" | "point" | "at">, adopted?: string): Attempt {
  const attempt = addAttempt(context, { ...draft, point: result.guard.id, at: context.clock.now() }, adopted);
  store.save({ ...result.guard, label: "próba " + attempt.id });
  return attempt;
}

/** Punkty automatyczne cofniętych tur przestają wyznaczać tury; zostają jako punkty bezpieczeństwa. */
function retire(store: CheckpointStore, turn: number): RetiredPoint[] {
  const retired: RetiredPoint[] = [];
  for (const point of store.points()) {
    if (point.kind !== "auto" || point.turn < turn) continue;
    store.save({ ...point, kind: "safety", label: point.label + RETIRED_SUFFIX });
    retired.push({ turn: point.turn, point: point.id });
  }
  return retired;
}

/** Przyjęcie próby przywraca punkty automatyczne jej tur pośrednich: bez nich nie da się cofnąć tury wewnątrz przyjętego zakresu. */
function revive(store: CheckpointStore, attempt: Attempt): void {
  const present = new Map(store.points().map((point) => [point.id, point]));
  for (const item of attempt.retired ?? []) {
    const point = present.get(item.point);
    if (point === undefined || point.kind !== "safety" || item.turn >= attempt.through) continue;
    store.save({ ...point, kind: "auto", label: point.label.endsWith(RETIRED_SUFFIX) ? point.label.slice(0, -RETIRED_SUFFIX.length) : point.label });
  }
}

function attemptLine(attempt: Attempt): string {
  return "poprzednia próba " + attempt.id + " zachowana w " + attempt.point + " | porównanie: " + TOOL + " action=compare attempt=" + attempt.id + " | przywrócenie: " + TOOL + " action=adopt attempt=" + attempt.id;
}

async function applyRewind(input: Input, context: ToolContext, kind: RewindKind): Promise<ToolResult> {
  const payload = await redeemPlan(input, context, kind);
  const store = new CheckpointStore(context);
  const conversation = conversationOf(context);
  const base = store.get(payload.point);
  const stopped = await halt(context, conversation, payload.turn);
  const result = executeRestore(context, store, base, [], { kind: "attempt", label: "próba tury " + String(payload.turn), turn: payload.last });
  const retired = retire(store, payload.turn);
  const cut = conversation === null ? null : await conversation.truncate(payload.turn);
  const attempt = keepAttempt(context, store, result, { turn: payload.turn, through: payload.last, reason: kind, message: payload.original, hint: payload.hint, branch: cut?.branch ?? null, retired });
  await conversation?.inject(payload.message);
  context.audit({ event: "rewind_" + kind, turn: payload.turn, last: payload.last, point: base.id, attempt: attempt.id });
  const talk = cut === null ? ["rozmowa: brak podłączenia sterowania rozmową — pliki cofnięte, wiadomość do ponownego wysłania:", payload.message] : ["rozmowa: usunięte tury: " + String(cut.removed) + "; wiadomość przekazana do wykonania"];
  const lines = ["cofnięto " + span(payload.turn, payload.last) + " do " + base.id + ": " + restoredText(result), attemptLine(attempt), ...talk, ...(stopped.length > 0 ? ["zatrzymane zadania: " + stopped.join(", ")] : [])];
  return { text: lines.join("\n"), isError: result.remaining > 0, data: { turn: payload.turn, point: base.id, attempt: attempt.id, attempt_point: attempt.point, operations: result.outcome.operations, stopped, truncated: cut?.removed ?? 0, message: payload.message } };
}

async function retry(input: Input, context: ToolContext): Promise<ToolResult> {
  if (text(input, "plan_id") !== "") return applyRewind(input, context, "retry");
  const hint = text(input, "hint");
  if (hint === "") throw new ToolError("invalid_argument", "Polecenie retry wymaga pola hint (podgląd) albo plan_id (wykonanie).");
  return planRewind(context, "retry", null, (original) => ({ message: original === "" ? HINT_PREFIX + hint : original + "\n\n" + HINT_PREFIX + hint, hint }));
}

async function change(input: Input, context: ToolContext): Promise<ToolResult> {
  if (text(input, "plan_id") !== "") return applyRewind(input, context, "change");
  const message = text(input, "message");
  if (message === "" || typeof input["turn"] !== "number") throw new ToolError("invalid_argument", "Polecenie change wymaga pól turn i message (podgląd) albo plan_id (wykonanie).");
  return planRewind(context, "change", input["turn"], () => ({ message, hint: "" }));
}

async function preview(input: Input, context: ToolContext): Promise<ToolResult> {
  const outline = outlineOf(context, new CheckpointStore(context), conversationOf(context), typeof input["turn"] === "number" ? input["turn"] : null);
  const lines = [...alarmLine(outline.preview), outlineHead(outline), ...outlineRest(outline)];
  return { text: lines.join("\n"), data: { turn: outline.target.turn, last: outline.target.last, point: outline.target.base.id, external: outline.preview.external, work: outline.work.map((record) => record.id) } };
}

function turnLine(turn: number, message: string, store: CheckpointStore, attempts: readonly Attempt[], adopted: string | undefined): string {
  const point = store.points().reverse().find((item) => item.kind === "auto" && item.turn === turn);
  const kept = attempts.map((attempt) => attempt.id + " " + attempt.point + " " + attempt.reason + (attempt.id === adopted ? " [przyjęta]" : ""));
  return "tura " + String(turn) + " " + (point?.id ?? "bez punktu") + (message === "" ? "" : " „" + oneLine(message) + "”") + (kept.length > 0 ? " | próby: " + kept.join(", ") : "");
}

async function list(_input: Input, context: ToolContext): Promise<ToolResult> {
  const store = new CheckpointStore(context);
  const conversation = conversationOf(context);
  const ledger = readLedger(context);
  const messages = new Map((conversation?.turns() ?? []).map((turn) => [turn.number, turn.message]));
  const numbers = conversation === null ? store.points().flatMap((point) => (point.kind === "auto" ? [point.turn] : [])) : [...messages.keys()];
  const turns = [...new Set(numbers)].sort((left, right) => right - left);
  const head = "tur " + String(turns.length) + " | prób zachowanych " + String(ledger.attempts.length) + " | rozmowa " + (conversation === null ? "niepodłączona" : "podłączona");
  const lines = turns.map((turn) => turnLine(turn, messages.get(turn) ?? "", store, ledger.attempts.filter((attempt) => attempt.turn === turn), ledger.adopted[String(turn)]));
  return { text: [head, ...lines].join("\n"), data: { turns, attempts: ledger.attempts, adopted: ledger.adopted } };
}

function attemptSummary(attempt: Attempt): string {
  return attempt.id + " (" + attempt.point + "): " + attempt.reason + ", " + span(attempt.turn, attempt.through) + (attempt.hint === "" ? "" : ", wskazówka: " + oneLine(attempt.hint));
}

async function compare(input: Input, context: ToolContext): Promise<ToolResult> {
  const store = new CheckpointStore(context);
  const ledger = readLedger(context);
  const first = findAttempt(ledger, text(input, "attempt"));
  const second = text(input, "against") === "" ? null : findAttempt(ledger, text(input, "against"));
  const point = store.get(first.point);
  const from = { ...pointSide(store, point), name: "próba " + first.id };
  const to = second === null ? currentSide(store, point.roots) : { ...pointSide(store, store.get(second.point)), name: "próba " + second.id };
  const comparison = compareSides(from, to, [], input["patch"] === true);
  const summaries = [first, ...(second === null ? [] : [second])].map(attemptSummary);
  const body = comparisonText(comparison).split("\n");
  return { text: [body[0] ?? "", ...summaries, ...body.slice(1)].join("\n"), data: { from: comparison.from, to: comparison.to, counts: comparison.counts, files: comparison.files } };
}

function planAdopt(input: Input, context: ToolContext): ToolResult {
  const store = new CheckpointStore(context);
  const conversation = conversationOf(context);
  const attempt = findAttempt(readLedger(context), text(input, "attempt"));
  const point = store.get(attempt.point);
  const view = previewRestore(context, store, point, []);
  const payload: RewindPayload = { kind: "adopt", turn: attempt.turn, last: lastTurn(store, conversation), point: point.id, message: "", original: attempt.message, hint: "", attempt: attempt.id, external: view.external.length };
  const plan = openSafety(context).plans.create({ tool: TOOL, kind: "adopt", summary: "przyjęcie próby " + attempt.id, files: view.plan.steps.map((step) => step.path), payload });
  const talk = attempt.branch !== null && conversation?.restore !== undefined ? "rozmowa: część rozmowy próby zostanie przywrócona" : "rozmowa: bez zmian (brak zachowanej części rozmowy albo sterowania rozmową)";
  const confirm = payload.external > 0 ? " confirm_external=true" : "";
  const lines = [...alarmLine(view), plan.id + " przyjęcie próby " + attempt.id + " (" + point.id + "): " + previewSummary(view), "wykonanie: " + TOOL + " action=adopt plan_id=" + plan.id + confirm, talk, ...previewLines(view)];
  return { text: lines.join("\n"), data: { plan_id: plan.id, attempt: attempt.id, point: point.id, external: view.external } };
}

async function applyAdopt(input: Input, context: ToolContext): Promise<ToolResult> {
  const payload = await redeemPlan(input, context, "adopt");
  const store = new CheckpointStore(context);
  const conversation = conversationOf(context);
  const attempt = findAttempt(readLedger(context), payload.attempt);
  const stopped = await halt(context, conversation, attempt.turn);
  const result = executeRestore(context, store, store.get(attempt.point), [], { kind: "attempt", label: "próba tury " + String(attempt.turn), turn: payload.last });
  const retired = retire(store, attempt.turn);
  revive(store, attempt);
  capturePoint(context, store, { kind: "auto", label: "tura " + String(attempt.through) + " (próba " + attempt.id + ")", turn: attempt.through });
  const talk = attempt.branch !== null && conversation?.restore !== undefined ? await conversation.restore(attempt.branch) : null;
  const kept = keepAttempt(context, store, result, { turn: attempt.turn, through: payload.last, reason: "adopt", message: attempt.message, hint: "", branch: talk?.branch ?? null, retired }, attempt.id);
  context.audit({ event: "rewind_adopt", attempt: attempt.id, kept: kept.id });
  const lines = ["próba " + attempt.id + " przyjęta (" + attempt.point + "): " + restoredText(result), "stan dotychczasowy zachowany jako próba " + kept.id + " w " + kept.point, "rozmowa: " + (talk?.restored === true ? "część rozmowy próby przywrócona" : "bez zmian"), ...(stopped.length > 0 ? ["zatrzymane zadania: " + stopped.join(", ")] : [])];
  return { text: lines.join("\n"), isError: result.remaining > 0, data: { attempt: attempt.id, kept: kept.id, operations: result.outcome.operations, stopped } };
}

async function adopt(input: Input, context: ToolContext): Promise<ToolResult> {
  if (text(input, "plan_id") !== "") return applyAdopt(input, context);
  if (text(input, "attempt") === "") throw new ToolError("invalid_argument", "Polecenie adopt wymaga pola attempt (podgląd) albo plan_id (wykonanie).");
  return planAdopt(input, context);
}

/**
 * Definicja narzędzia SessionRewind, które cofa rozmowę do wskazanej tury wraz z przywróceniem plików przestrzeni roboczej do punktu sprzed tej tury oraz zapisuje próbę cofnięcia w księdze. Błędy argumentów są zgłaszane jako `ToolError`, a efektem ubocznym jest zmiana plików i księgi prób.
 */
const sessionRewind = defineCommandTool({
  name: TOOL,
  description:
    "Ponowne wykonanie tury w inny sposób; uruchamia wyłącznie Operator. Polecenie retry cofa zmiany plików ostatniej tury do punktu kontrolnego sprzed niej i ponawia tę samą wiadomość Operatora ze wskazówką, polecenie change wraca do wcześniejszej tury ze zmienioną treścią polecenia i obcina rozmowę. Stan sprzed cofnięcia zostaje jako próba do porównania i przyjęcia. Każde cofnięcie przebiega w dwóch krokach: podgląd z identyfikatorem planu, potem wykonanie. Wynik jest doręczany samoczynnie.",
  sideEffects: "write",
  operator: true,
  parameter: "action",
  defaultCommand: "list",
  commands: {
    retry: {
      description: "powtarza ostatnią turę inaczej: z hint podgląd, z plan_id wykonanie",
      properties: { hint: { type: "string", minLength: 1, maxLength: 8000, description: "Wskazówka albo wariant podejścia dopisywany do wiadomości Operatora przy ponownym wykonaniu. Domyślnie brak (wymagany w podglądzie)." }, plan_id: PLAN_ID, confirm_external: CONFIRM },
      run: retry,
    },
    change: {
      description: "wraca do wybranej tury ze zmienioną treścią polecenia: z turn i message podgląd, z plan_id wykonanie",
      properties: { turn: TURN, message: { type: "string", minLength: 1, maxLength: 100_000, description: "Nowa treść polecenia Operatora dla tury. Domyślnie brak (wymagany w podglądzie)." }, plan_id: PLAN_ID, confirm_external: CONFIRM },
      run: change,
    },
    list: { description: "tury z punktami kontrolnymi i zachowanymi próbami", sideEffects: "read", control: true, run: list },
    compare: {
      description: "różnice plików i zestawienie między próbą a stanem bieżącym albo drugą próbą",
      sideEffects: "read",
      properties: { attempt: ATTEMPT, against: { type: "string", pattern: "^[0-9]+\\.[0-9]+$", description: "Druga próba porównania. Domyślnie bieżący stan plików." }, patch: { type: "boolean", description: "Dołącza różnice treści plików tekstowych. Domyślnie false." } },
      required: ["attempt"],
      run: compare,
    },
    adopt: { description: "przyjmuje zachowaną próbę jako obowiązującą: z attempt podgląd, z plan_id wykonanie", properties: { attempt: ATTEMPT, plan_id: PLAN_ID, confirm_external: CONFIRM }, run: adopt },
    preview: { description: "pokazuje, co cofnie powrót do tury: pliki, tury i zadania w tle do zatrzymania", sideEffects: "read", properties: { turn: TURN }, run: preview },
  },
});

export { TOOL, sessionRewind };
export type { RewindPayload };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
