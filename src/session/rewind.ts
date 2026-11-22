// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-rewind (sektor session Danaco Code).
// Odpowiedzialność: moduł realizuje przewijanie sesji do stanu sprzed wybranej tury. Przewijanie
//   rozmowy odbywa się przez sterowanie rozmową, a przywrócenie stanu plików przez narzędzia natywne
//   wykonywane w roli Operatora: narzędzie podglądu wyznacza punkt sprzed tury, a narzędzie planu i
//   wykonania przywrócenia stosuje ten punkt. Moduł obsługuje także żądania przewinięcia rozmowy wraz
//   z ich wygasaniem oraz udostępnia rejestr rozmowy odczytujący liść i gałęzie z pliku transkryptu.
// Zależności: typy trybu przewijania i sterowania rozmową, moduły odczytu transkryptu i jądra sesji,
//   typy sygnałów pętli, sterownika tur, sesji narzędzi natywnych oraz żądania zgody narzędzia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { RewindMode } from "../commands/types.ts";
import type { ConversationControl, ConversationLedger } from "../engine/conversation.ts";
import { loadEntries, readTranscriptFile } from "./transcript-reader.ts";
import type { LoadedTranscript, SessionStore } from "./types.ts";
import { undoTurns } from "./kernel.ts";
import type { LoopSignals } from "../engine/signals.ts";
import type { TurnDriver } from "../engine/turns.ts";
import type { NativeSession } from "../tools/bridge/session.ts";
import type { PermissionRequest } from "../tools/tool.ts";

interface NativeOutcome {
  ok: boolean;
  text: string;
  data: Record<string, unknown>;
}

/**
 * Sygnatura wywołania narzędzia natywnego: nazwa narzędzia i dane wejściowe, wynik
 * asynchroniczny.
 */
type NativeCall = (tool: string, input: Record<string, unknown>) => Promise<NativeOutcome>;

/** Wpis wskazany identyfikatorem: wiadomość Operatora tury albo wpis `user` z wynikami narzędzi. */
type RewindTarget = { kind: "prompt"; turn: number; text: string; precedingAssistantUuid: string | null } | { kind: "tool_result" };

type RewindRefusal = "turn_running" | "target_not_found" | "target_splits_tool_call" | "expired";

interface ConversationRewindRequest {
  target: string;
  expiresAt?: unknown;
  /** Chwila odczytu wiersza żądania w ms od epoki. */
  receivedAt: number;
}

interface ConversationRewindResponse {
  rewound: boolean;
  prefillText: string | null;
  precedingAssistantUuid: string | null;
  error?: string;
  reason?: RewindRefusal;
}

interface FilesRewindResult {
  canRewind: boolean;
  filesChanged: string[];
  error?: string;
}

interface TurnRewindOutcome {
  ok: boolean;
  text: string;
  /** Treść wiadomości odciętej tury do ponownej edycji. */
  prefill?: string;
}

/**
 * Zależności cofania rozmowy: wywołanie narzędzi natywnych, dostęp do rozmowy, rozstrzyganie
 * wpisów i stan pracy.
 */
interface RewinderOptions {
  call: NativeCall;
  conversation(): ConversationControl | undefined;
  resolve(uuid: string): RewindTarget | undefined;
  running(): boolean;
  now(): number;
  maxAgeMs: number;
}

/** Interfejs cofania sesji: wykaz tur, podgląd, cofnięcie tury oraz cofnięcie rozmowy. */
interface Rewinder {
  list(): Promise<string>;
  preview(turn: number): Promise<NativeOutcome>;
  turn(turn: number, mode: RewindMode): Promise<TurnRewindOutcome>;
  conversation(request: ConversationRewindRequest): Promise<ConversationRewindResponse>;
  files(messageId: string, dryRun: boolean): Promise<FilesRewindResult>;
}

/** Nazwa narzędzia natywnego podglądu i wyznaczania punktu przywrócenia sprzed tury. */
const REWIND_TOOL = "SessionRewind";
/** Nazwa narzędzia natywnego planu i wykonania przywrócenia stanu plików. */
const CHECKPOINT_TOOL = "SessionCheckpoint";
/** Identyfikator punktu stanu plików sprzed pierwszej tury. */
const BASE_POINT = "cp-0";
/** Komunikat zgłaszany, gdy wskazany punkt stanu plików nie został odnaleziony. */
const SNAPSHOT_MISSING = "The selected snapshot was not found";
const REFUSALS: Record<RewindRefusal, string> = {
  turn_running: "turn running",
  target_not_found: "target not found",
  target_splits_tool_call: "target splits a tool call",
  expired: "expired",
};

/** Zgody udzielone poleceniem Operatora na wykonanie jednego planu przywrócenia. */
const approvals = new Set<string>();

function approvalKey(tool: string, plan: string): string {
  return tool + "\u0000" + plan;
}

/**
 * Rozstrzyga, czy narzędzie otrzymało zgodę gospodarza na wykonanie wskazanego planu przywrócenia.
 * Zgoda udzielona na dany plan jest jednorazowa i zostaje usunięta przy pierwszym rozpatrzeniu pytania.
 *
 * @param request Żądanie zgody narzędzia zawierające identyfikator planu.
 * @returns Wartość logiczna prawda, gdy dla danego planu istniała zgoda gospodarza.
 */
function hostApproved(request: PermissionRequest): boolean {
  const plan = request.input["plan_id"];
  return typeof plan === "string" && approvals.delete(approvalKey(request.tool, plan));
}

function dataOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Tworzy funkcję wywołującą narzędzie natywne w roli Operatora i oczekującą na zdarzenie wyniku.
 *
 * Funkcja subskrybuje zdarzenia Operatora przed zleceniem wywołania, buforuje zdarzenia napływające
 * przed poznaniem identyfikatora wywołania, a po jego poznaniu rozstrzyga oczekiwanie na podstawie
 * zdarzenia wyniku o zgodnym identyfikatorze. Odrzucenie zlecenia kończy oczekiwanie wynikiem błędu.
 *
 * @param session Dostęp do bieżącej sesji narzędzi natywnych.
 * @returns Funkcja wykonująca pojedyncze wywołanie narzędzia i zwracająca jego wynik.
 */
function nativeCall(session: () => NativeSession): NativeCall {
  return (tool, input) =>
    new Promise((resolve) => {
      const target = session();
      let id: string | null | undefined;
      const early: Parameters<Parameters<NativeSession["subscribeOperator"]>[0]>[0][] = [];
      const settle = (delivered: (typeof early)[number]): void => {
        const event = delivered.event;
        if (event.type !== "result" || event.id !== id) return;
        stop();
        resolve({ ok: !event.isError, text: event.text, data: dataOf(event.data) });
      };
      const stop = target.subscribeOperator((delivered) => (id === undefined ? void early.push(delivered) : settle(delivered)));
      const receipt = target.native.operator(tool, input);
      if (!receipt.accepted || receipt.id === null) {
        stop();
        resolve({ ok: false, text: receipt.error?.message ?? receipt.text, data: {} });
        return;
      }
      id = receipt.id;
      for (const delivered of early.splice(0)) settle(delivered);
    });
}

/** Termin `expires_at`: liczba ms od epoki albo data ISO 8601; wartość nieczytelna jest pomijana. */
function deadlineOf(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * Rozstrzyga, czy żądanie przewinięcia rozmowy wygasło. Żądanie wygasa po przekroczeniu własnego
 * terminu, a także po przekroczeniu dopuszczalnego wieku liczonego od chwili odczytu żądania.
 *
 * @param request Żądanie przewinięcia rozmowy wraz z terminem i chwilą odczytu.
 * @param now Chwila bieżąca w milisekundach od epoki.
 * @param maxAgeMs Dopuszczalny wiek żądania w milisekundach; wartość niedodatnia wyłącza kontrolę wieku.
 * @returns Wartość logiczna prawda, gdy żądanie uznaje się za wygasłe.
 */
function isExpired(request: ConversationRewindRequest, now: number, maxAgeMs: number): boolean {
  const deadline = deadlineOf(request.expiresAt);
  if (deadline !== undefined && now > deadline) return true;
  return maxAgeMs > 0 && now - request.receivedAt > maxAgeMs;
}

function refused(reason: RewindRefusal): ConversationRewindResponse {
  return { rewound: false, prefillText: null, precedingAssistantUuid: null, error: REFUSALS[reason], reason };
}

function stepPaths(data: Record<string, unknown>): string[] {
  const steps = Array.isArray(data["steps"]) ? data["steps"] : [];
  return steps.map((step) => String(dataOf(step)["path"] ?? "")).filter((path) => path !== "");
}

function failedRestore(applied: NativeOutcome, files: readonly string[]): string | undefined {
  const operations = Array.isArray(applied.data["operations"]) ? applied.data["operations"].length : 0;
  if (applied.ok || operations > 0) return undefined;
  const failed = typeof applied.data["remaining"] === "number" && applied.data["remaining"] > 0 ? applied.data["remaining"] : files.length;
  return "No files were restored: " + String(failed) + (failed === 1 ? " file" : " files") + " failed (backup missing, or the file could not be updated)";
}

/** Pliki do stanu sprzed tury: punkt z podglądu SessionRewind, plan i wykonanie SessionCheckpoint. */
async function restoreFiles(call: NativeCall, turn: number, dryRun: boolean): Promise<FilesRewindResult> {
  const preview = await call(REWIND_TOOL, { action: "preview", turn });
  const point = preview.data["point"];
  if (!preview.ok || typeof point !== "string") return { canRewind: false, filesChanged: [], error: SNAPSHOT_MISSING };
  const plan = await call(CHECKPOINT_TOOL, { action: "restore", checkpoint_id: point });
  const planId = plan.data["plan_id"];
  if (!plan.ok) return { canRewind: false, filesChanged: [], error: SNAPSHOT_MISSING };
  const files = stepPaths(plan.data);
  if (dryRun || typeof planId !== "string") return { canRewind: true, filesChanged: files };
  const key = approvalKey(CHECKPOINT_TOOL, planId);
  approvals.add(key);
  try {
    const applied = await call(CHECKPOINT_TOOL, { action: "restore", plan_id: planId, confirm_external: true });
    const error = failedRestore(applied, files);
    return error === undefined ? { canRewind: true, filesChanged: files } : { canRewind: false, filesChanged: [], error };
  } finally {
    approvals.delete(key);
  }
}

function firstLine(text: string): string {
  const line = text.split("\n").find((part) => part.trim() !== "") ?? "";
  return line.length > 80 ? line.slice(0, 80) + "…" : line;
}

/** Punkt sprzed tury: `cp-0` dla tury 1, dalej najnowszy punkt automatyczny tury poprzedniej. */
function pointBefore(turn: number, points: readonly Record<string, unknown>[]): string {
  if (turn === 1) return BASE_POINT;
  const point = [...points].find((item) => item["kind"] === "auto" && item["turn"] === turn - 1);
  return typeof point?.["id"] === "string" ? point["id"] : "no checkpoint";
}

async function listTurns(options: RewinderOptions): Promise<string> {
  const turns = options.conversation()?.turns() ?? [];
  if (turns.length === 0) return "No turns to rewind.";
  const listed = await options.call(CHECKPOINT_TOOL, { action: "list", limit: 1000 });
  const points = (Array.isArray(listed.data["points"]) ? listed.data["points"] : []).map(dataOf);
  const lines = turns.map((turn) => "  " + String(turn.number) + ". " + new Date(turn.startedAt).toISOString() + " · before: " + pointBefore(turn.number, points) + " · " + firstLine(turn.message));
  return ["Turns (rewind with /rewind <turn> [both|conversation|code]):", ...lines].join("\n");
}

async function cutConversation(control: ConversationControl, turn: number): Promise<{ removed: number; prefill: string | undefined }> {
  const message = control.turns().find((item) => item.number === turn)?.message;
  const cut = await control.truncate(turn);
  return { removed: cut.removed, prefill: cut.removed > 0 ? message : undefined };
}

async function rewindTurn(options: RewinderOptions, turn: number, mode: RewindMode): Promise<TurnRewindOutcome> {
  const control = options.conversation();
  if (control === undefined) return { ok: false, text: "Conversation control is not available in this session." };
  if (!control.turns().some((item) => item.number === turn)) return { ok: false, text: "Turn " + String(turn) + " does not exist in this conversation." };
  const lines: string[] = [];
  if (mode !== "conversation") {
    const files = await restoreFiles(options.call, turn, false);
    if (files.error !== undefined) return { ok: false, text: "Files not rewound: " + files.error + "." };
    lines.push("Files restored to the state before turn " + String(turn) + ": " + String(files.filesChanged.length) + " changed.");
  }
  if (mode === "code") return { ok: true, text: lines.join("\n") };
  const cut = await cutConversation(control, turn);
  if (cut.removed === 0) return { ok: false, text: [...lines, "Conversation not rewound: turn " + String(turn) + " was compacted."].join("\n") };
  lines.push("Conversation rewound to before turn " + String(turn) + " (" + String(cut.removed) + " turn(s) removed).");
  return { ok: true, text: lines.join("\n"), ...(cut.prefill === undefined ? {} : { prefill: cut.prefill }) };
}

async function rewindConversation(options: RewinderOptions, request: ConversationRewindRequest): Promise<ConversationRewindResponse> {
  if (isExpired(request, options.now(), options.maxAgeMs)) return refused("expired");
  if (options.running()) return refused("turn_running");
  const target = options.resolve(request.target);
  const control = options.conversation();
  if (target === undefined || control === undefined) return refused("target_not_found");
  if (target.kind === "tool_result") return refused("target_splits_tool_call");
  const cut = await control.truncate(target.turn);
  if (cut.removed === 0) return refused("target_not_found");
  return { rewound: true, prefillText: target.text, precedingAssistantUuid: target.precedingAssistantUuid };
}

async function rewindFiles(options: RewinderOptions, messageId: string, dryRun: boolean): Promise<FilesRewindResult> {
  const target = options.resolve(messageId);
  if (target?.kind !== "prompt") return { canRewind: false, filesChanged: [], error: SNAPSHOT_MISSING };
  return restoreFiles(options.call, target.turn, dryRun);
}

/** Wpis rozmowy łańcucha w kształcie transkryptu; wyszukanie celu korzysta wyłącznie z tych pól. */
interface TargetEntry {
  type: string;
  uuid: string;
  turn?: number;
  origin?: { kind?: string };
  message?: { content?: unknown };
}

function fromOperator(entry: TargetEntry | undefined): boolean {
  return entry?.type === "user" && entry.origin?.kind === "human";
}

function hasToolResults(entry: TargetEntry): boolean {
  const content = entry.message?.content;
  return Array.isArray(content) && content.some((block) => dataOf(block)["type"] === "tool_result");
}

function precedingAssistant(entries: readonly TargetEntry[], entry: TargetEntry | undefined): string | null {
  const index = entry === undefined ? -1 : entries.indexOf(entry);
  return entries.slice(0, Math.max(0, index)).findLast((item) => item.type === "assistant")?.uuid ?? null;
}

/**
 * Cel przewinięcia: identyfikator wiersza klienta usługi wskazuje turę `rowTurn`, identyfikator wpisu łańcucha
 * wskazuje wiadomość Operatora albo wpis z wynikami narzędzi.
 */
function rewindTarget(entries: readonly TargetEntry[], turns: readonly { number: number; message: string }[], uuid: string, rowTurn: number | undefined): RewindTarget | undefined {
  const entry = rowTurn === undefined ? entries.find((item) => item.uuid === uuid) : entries.find((item) => item.turn === rowTurn && fromOperator(item));
  if (rowTurn === undefined && entry !== undefined && entry.type === "user" && hasToolResults(entry)) return { kind: "tool_result" };
  const turn = rowTurn ?? (fromOperator(entry) ? entry?.turn : undefined);
  const record = turns.find((item) => item.number === turn);
  if (turn === undefined || record === undefined) return undefined;
  return { kind: "prompt", turn, text: record.message, precedingAssistantUuid: precedingAssistant(entries, entry) };
}

/**
 * Składa obiekt przewijania sesji udostępniający wykaz tur, podgląd punktu sprzed tury, przewinięcie
 * tury w wybranym trybie, obsługę żądania przewinięcia rozmowy oraz przywrócenie plików.
 *
 * @param options Zależności przewijania: wywołanie narzędzi, dostęp do sterowania rozmową, wyszukanie
 *   celu, stan tury w toku, źródło czasu oraz dopuszczalny wiek żądań.
 * @returns Obiekt przewijania sesji.
 */
function createRewinder(options: RewinderOptions): Rewinder {
  return {
    list: () => listTurns(options),
    preview: (turn) => options.call(REWIND_TOOL, { action: "preview", turn }),
    turn: (turn, mode) => rewindTurn(options, turn, mode),
    conversation: (request) => rewindConversation(options, request),
    files: (messageId, dryRun) => rewindFiles(options, messageId, dryRun),
  };
}

/**
 * Odczytuje łańcuch transkryptu sesji do wskazanego liścia, a przy jego pominięciu do liścia bieżącego.
 *
 * @param store Fragment magazynu sesji wskazujący, czy sesja jest utrwalana, oraz ścieżkę transkryptu.
 * @param leaf Identyfikator liścia docelowego; pominięcie oznacza liść bieżący.
 * @returns Wczytany łańcuch transkryptu albo wartość `undefined`, gdy sesja nie jest utrwalana lub
 *   liścia nie da się odczytać.
 */
function readChain(store: Pick<SessionStore, "persist" | "transcriptPath">, leaf?: string): LoadedTranscript | undefined {
  if (!store.persist) return undefined;
  try {
    return loadEntries(readTranscriptFile(store.transcriptPath), store.transcriptPath, leaf);
  } catch {
    return undefined;
  }
}

/**
 * Rejestr rozmowy na transkrypcie: liść i gałęzie z pliku po zapisie historii (`sync`), odcięcie zapisuje
 * synchronizacja historii (wpis `last-prompt`) i jądro sesji, a przywrócenie przestawia liść magazynu sesji.
 */
function transcriptLedger(store: Pick<SessionStore, "persist" | "transcriptPath" | "kernel" | "restore">, sync: () => void): ConversationLedger {
  return {
    leaf() {
      sync();
      return readChain(store)?.leafUuid ?? null;
    },
    cut(cut) {
      sync();
      undoTurns(store.kernel, cut.turns.length);
    },
    chain(leaf) {
      const loaded = readChain(store, leaf);
      return loaded === undefined ? undefined : { messages: loaded.messages, turns: loaded.turns };
    },
    restore: (leaf, messages) => store.restore(leaf, messages),
  };
}

interface SessionPortsOptions {
  signals: Pick<LoopSignals, "on">;
  driver: Pick<TurnDriver, "turns">;
  conversation(): ConversationControl | undefined;
  call: NativeCall;
  /** Łańcuch wpisów rozmowy z transkryptu; pusty bez zapisu sesji. */
  entries(): readonly TargetEntry[];
  maxAgeMs: number;
}

/**
 * Składa porty przewijania sesji, w których tury są wskazywane wierszami klienta usługi, a stan tury
 * w toku pochodzi z sygnałów pętli rozmowy.
 *
 * Zwracana funkcja rejestrująca wiąże identyfikator wiersza z numerem najbliższej tury Operatora i
 * zwraca funkcję wyrejestrowania tego powiązania.
 *
 * @param options Zależności portów: sygnały pętli, sterownik tur, dostęp do sterowania rozmową,
 *   wywołanie narzędzi, źródło wpisów rozmowy oraz dopuszczalny wiek żądań.
 * @returns Obiekt przewijania sesji wraz z funkcją rejestrującą powiązanie wiersza z turą.
 */
function sessionPorts(options: SessionPortsOptions): { rewind: Rewinder; rowTurn(uuid: string): () => void } {
  const rowTurns = new Map<string, number>();
  let running = false;
  options.signals.on("turn_start", () => void (running = true));
  options.signals.on("turn_end", () => void (running = false));
  const rowTurn = (uuid: string): (() => void) => {
    const release = options.signals.on("turn_start", (signal) => {
      if (signal.origin !== "operator") return;
      rowTurns.set(uuid, signal.turn);
      release();
    });
    return release;
  };
  const rewind = createRewinder({
    call: options.call,
    conversation: options.conversation,
    resolve: (uuid) => rewindTarget(options.entries(), options.driver.turns(), uuid, rowTurns.get(uuid)),
    running: () => running,
    now: () => Date.now(),
    maxAgeMs: options.maxAgeMs,
  });
  return { rewind, rowTurn };
}

export { SNAPSHOT_MISSING, createRewinder, hostApproved, isExpired, nativeCall, readChain, rewindTarget, sessionPorts, transcriptLedger };
export type { NativeCall, Rewinder, RewinderOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
