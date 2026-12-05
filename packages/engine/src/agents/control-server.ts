// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/control-server.ts
// Responsibility:   moduł zawiera logikę serwera sterującego nadzorcy zadań pracujących w tle. Każde żądanie przechodzi kolejno przez sprawdzenie gotowości, wersji protokołu oraz poprawności, a operacje wymagające uwierzytelnienia są dodatkowo weryfikowane kluczem sterującym. Obsługa gniazd oraz pseudoterminala należy do innych modułów.
// Dependencies:     wersja protokołu oraz funkcje rozkładania z modułu agents/daemon-protocol; typ zegara z modułu shared.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { PROTOCOL_VERSION, parseDaemonOp, parseLeaseClient } from "./daemon-protocol.ts";
import type { DaemonOp, Dispatch, KillSignal, LeaseClient } from "./daemon-protocol.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";

/** To odpowiedź serwera sterującego z obowiązkowym znacznikiem powodzenia oraz dodatkowymi polami. */
interface ControlResponse {
  ok: boolean;
  [field: string]: unknown;
}

/** Komunikat błędu zwracany, gdy zadanie nie zostało odnalezione. */
const JOB_NOT_FOUND = "job not found — it may have already exited";

const STALLED_LABEL = "stalled";

const LEGACY_LABEL = "legacy";

const UPDATED_BUILD_LABEL = "updated Danaco Code";

const SESSION_HOST_DEAD =
  "This session's terminal host process died (the conversation is saved)";

const COMMAND_HOST_DEAD =
  "This command's terminal host process died — " +
  "its output is gone and the command was not run again";

/** Powód zakończenia sesji, która wielokrotnie zawiesza się podczas uruchamiania. */
const STALL_GIVE_UP_DETAIL = "session keeps stalling at startup";

/** Flaga wznowienia, po której proces roboczy odpowiada od razu po wznowieniu rozmowy. */
const REPLY_ON_RESUME = "--reply-on-resume";

function refuse(code: string, error: string, extra: Record<string, unknown> = {}): ControlResponse {
  return { ok: false, error, code, ...extra };
}

function accept(op: string, extra: Record<string, unknown> = {}): ControlResponse {
  return { ok: true, op, ...extra };
}

/** To rekord uchwytu procesu roboczego: identyfikatory, wersja, tempo, stan oraz opcjonalny wynik i znacznik starego typu. */
interface HandleRecord {
  short: string;
  pid: number;
  nonce?: string;
  messagingSock?: string;
  cliVersion?: string;
  tempo: string;
  state: string;
  outcome?: string;
  legacy?: boolean;
}

/** To odbiorca dołączony do procesu roboczego: wymiary, opcjonalne odrysowanie oraz możliwości klienta. */
interface Attacher {
  cols: number;
  rows: number;
  repaint?: () => void;
  caps?: unknown;
}

/** Stan procesu roboczego prowadzony przez nadzorcę; serwer sterujący tylko go odczytuje. */
interface WorkerHandle {
  record: HandleRecord;
  dispatch: Dispatch;
  via: string;
  isKilling: boolean;
  isRetiring: boolean;
  isBooting: boolean;
  isUpgrading: boolean;
  isUnverified: boolean;
  isSpawnPending: boolean;
  isReplyQueueOnly: boolean;
  heldOnSignIn?: boolean;
  attachers: Map<string, Attacher>;
  kill(signal: KillSignal, reason?: string, detail?: string): void;
  respawnIfIdleStale(): Promise<Record<string, unknown>>;
  resize(cols: number, rows: number): void;
  reply(text: string, options: { nextTurn: boolean }): Promise<boolean>;
  failIfHostExited(context: string): Promise<boolean>;
  tail(lines: number): string[];
}

/** To zapamiętane rozstrzygnięcie zlecenia: opcjonalny identyfikator jednorazowy oraz opcjonalny powód odmowy. */
interface SettledDispatch {
  nonce?: string;
  refusal?: string;
}

/** To kontekst serwera sterującego: uchwyty procesów, oczekujące ponowienia, zapamiętane rozstrzygnięcia oraz operacje nadzorcy. */
interface ServerContext {
  handles: Map<string, WorkerHandle>;
  stallRespawnPending: Set<string>;
  settledDispatches: Map<string, SettledDispatch>;
  version: string;
  serviceName: string;
  ready(): boolean;
  keyMatches(auth: string | undefined): boolean;
  evictFromRoster(short: string): void;
  holdsCredential(pin: string, fromSettings: string[] | undefined): Promise<boolean>;
}

/**
 * Ustala, czy uchwyt procesu roboczego opisuje proces żywy. Proces działa, dopóki nie ma wyniku
 * i nie jest wycofywany ani kończony.
 *
 * @param handle Uchwyt procesu roboczego.
 * @returns Wartość prawdziwa, gdy proces jest żywy; w przeciwnym razie wartość fałszywa.
 */
function isLiveHandle(handle: WorkerHandle): boolean {
  return !handle.record.outcome && !handle.isRetiring && !handle.isKilling;
}

/**
 * Porównuje przedstawiony klucz sterujący z kluczem oczekiwanym w czasie stałym. Porównanie trwa
 * tyle samo bez względu na miejsce pierwszej różnicy, aby czas odpowiedzi nie ujawniał treści klucza;
 * pusty klucz nigdy nie pasuje.
 *
 * @param presented Przedstawiona wartość klucza.
 * @param key Oczekiwany klucz albo wartość niezdefiniowana.
 * @returns Wartość prawdziwa, gdy klucze są zgodne; w przeciwnym razie wartość fałszywa.
 */
function controlKeyMatches(presented: unknown, key: string | undefined): boolean {
  if (typeof presented !== "string" || !key || presented.length === 0) return false;
  const left = new TextEncoder().encode(presented);
  const right = new TextEncoder().encode(key);
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= (left[index] as number) ^ (right[index] as number);
  }
  return difference === 0;
}

/** To wynik rozkładania wiersza żądania: powodzenie z rekordem albo niepowodzenie z odpowiedzią błędu. */
type ParsedLine =
  | { ok: true; request: Record<string, unknown> }
  | { ok: false; response: ControlResponse };

/**
 * Rozkłada wiersz żądania w formacie JSON na rekord żądania.
 *
 * @param line Wiersz żądania.
 * @returns Rozkład pomyślny z rekordem żądania albo rozkład nieudany z odpowiedzią błędu.
 */
function parseRequestLine(line: string): ParsedLine {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return { ok: false, response: refuse("EUNKNOWN", "bad json") };
  }
  if (value === null || typeof value !== "object") {
    return { ok: false, response: refuse("EUNKNOWN", "bad json") };
  }
  return { ok: true, request: value as Record<string, unknown> };
}

/**
 * Ustala, czy żądanie przekracza dopuszczalny rozmiar. Żądanie dłuższe niż limit, bez końca wiersza,
 * jest odrzucane bez oczekiwania na pozostałe dane.
 *
 * @param bufferedBytes Liczba zbuforowanych bajtów żądania.
 * @param maxBytes Maksymalny dopuszczalny rozmiar żądania w bajtach.
 * @returns Odpowiedź odmowy albo wartość undefined, gdy rozmiar mieści się w limicie.
 */
function oversizeRequest(bufferedBytes: number, maxBytes: number): ControlResponse | undefined {
  if (bufferedBytes <= maxBytes) return undefined;
  const megabytes = maxBytes >> 20;
  const error = "request exceeds " + megabytes + "MB — shorten the prompt or send in parts";
  return refuse("ETOOLARGE", error);
}

/** To hooki operacji wczesnych udostępniające reakcje na żądania niezależne od gotowości oraz metadane serwera. */
interface EarlyHooks {
  onNudge(): Promise<{ restarting: boolean; upgradePending: boolean }>;
  onYield(): boolean;
  onShutdown(reapWorkers: boolean): number;
  listLeases(): LeaseClient[];
  processWrapper: string;
  carriedPromptsFormat: number;
  signInPinFormat: number;
}

/** To wynik operacji wczesnej: odpowiedź, rejestracja dzierżawy albo brak obsługi wczesnej. */
type EarlyResult =
  | { kind: "response"; response: ControlResponse }
  | { kind: "lease"; client: LeaseClient | null; response: ControlResponse }
  | { kind: "none" };

/**
 * Obsługuje operacje wczesne, które działają niezależnie od gotowości nadzorcy i wersji protokołu.
 * Dzierżawa z błędnym klientem jest rejestrowana z wartością pustą.
 *
 * @param request Rekord żądania.
 * @param context Kontekst serwera sterującego.
 * @param hooks Hooki operacji wczesnych.
 * @returns Wynik operacji wczesnej: odpowiedź, rejestracja dzierżawy albo brak obsługi wczesnej.
 */
async function earlyOp(
  request: Record<string, unknown>,
  context: ServerContext,
  hooks: EarlyHooks,
): Promise<EarlyResult> {
  const op = request.op;
  const version = context.version;
  if (op === "ping") {
    const formats = {
      carriedPromptsFormat: hooks.carriedPromptsFormat,
      signInPinFormat: hooks.signInPinFormat,
    };
    const response = accept("ping", { version, proto: PROTOCOL_VERSION, ...formats });
    return { kind: "response", response };
  }
  if (op === "nudge") {
    const nudge = await hooks.onNudge();
    const fields = { ...nudge, version, processWrapper: hooks.processWrapper };
    return { kind: "response", response: accept("nudge", fields) };
  }
  if (op === "yield") {
    return { kind: "response", response: accept("yield", { yielding: hooks.onYield() }) };
  }
  if (op === "lease") {
    const client = parseLeaseClient(request.client) ?? null;
    return { kind: "lease", client, response: accept("lease") };
  }
  if (op === "leases") {
    return { kind: "response", response: accept("leases", { clients: hooks.listLeases() }) };
  }
  if (op === "shutdown") {
    const reaped = hooks.onShutdown(request.reapWorkers !== false);
    return { kind: "response", response: accept("shutdown", { reaped }) };
  }
  return { kind: "none" };
}

/** To wynik bramy żądania: powodzenie z operacją albo niepowodzenie z odpowiedzią błędu. */
type GateResult = { ok: true; op: DaemonOp } | { ok: false; response: ControlResponse };

/**
 * Sprawdza żądanie przed obsługą operacji. Kolejność sprawdzeń obejmuje gotowość, zgodność wersji
 * protokołu oraz poprawność żądania.
 *
 * @param request Rekord żądania.
 * @param context Kontekst serwera sterującego.
 * @param maxCells Maksymalna liczba komórek dopuszczana przy rozkładaniu operacji.
 * @returns Wynik bramy żądania: operacja albo odpowiedź błędu.
 */
function gateOp(
  request: Record<string, unknown>,
  context: ServerContext,
  maxCells: number,
): GateResult {
  if (!context.ready()) {
    const error = context.serviceName + " starting (adoption in progress)";
    return { ok: false, response: refuse("ESTARTING", error) };
  }
  const proto = request.proto;
  const supported =
    typeof proto === "number" && Number.isInteger(proto) && proto === PROTOCOL_VERSION;
  if (!supported) {
    const error =
      "proto mismatch (server=" +
      PROTOCOL_VERSION +
      ", client=" +
      String(proto) +
      ") — " +
      context.serviceName +
      " and CLI versions differ; restart danaco-code";
    const extra = { serverProto: PROTOCOL_VERSION, serverVersion: context.version };
    return { ok: false, response: refuse("EPROTO", error, extra) };
  }
  const parsed = parseDaemonOp(request, maxCells);
  if (!parsed.ok) {
    const error = "malformed request: " + parsed.error.message;
    return { ok: false, response: refuse("EUNKNOWN", error) };
  }
  return { ok: true, op: parsed.value };
}

/**
 * Buduje odpowiedź na żądanie wykazu zadań. Proces roboczy kończony lub wycofywany jest w odpowiedzi
 * oznaczony znacznikiem zamykania.
 *
 * @param context Kontekst serwera sterującego.
 * @returns Odpowiedź z wykazem zadań.
 */
function listOp(context: ServerContext): ControlResponse {
  const jobs = Array.from(context.handles.values()).map((handle) =>
    handle.isKilling || handle.isRetiring ? { ...handle.record, dying: true } : handle.record,
  );
  return accept("list", { jobs });
}

/**
 * Buduje odpowiedź na żądanie sprawdzenia obecności zadania. Proces oczekujący na ponowne uruchomienie
 * po zawieszeniu liczony jest jako obecny i działający, choć jego uchwyt już nie istnieje.
 *
 * @param short Krótki identyfikator zadania.
 * @param context Kontekst serwera sterującego.
 * @returns Odpowiedź opisująca obecność, żywotność oraz gotowość zadania.
 */
function hasOp(short: string, context: ServerContext): ControlResponse {
  const handle = context.handles.get(short);
  const pending = context.stallRespawnPending.has(short);
  return accept("has", {
    alive: (handle !== undefined && isLiveHandle(handle)) || pending,
    present: handle !== undefined || pending,
    ready: handle !== undefined && !handle.isBooting,
  });
}

/**
 * Obsługuje żądanie zakończenia zadania. Zadanie wykonania polecenia z zapisanym wynikiem jest jedynie
 * usuwane z rejestru, a pozostałe kończone są sygnałem, domyślnie sygnałem zakończenia łagodnego,
 * z powodem przekazania albo zakończenia.
 *
 * @param op Operacja zakończenia.
 * @param context Kontekst serwera sterującego.
 * @returns Odpowiedź serwera sterującego.
 */
function killOp(op: Extract<DaemonOp, { op: "kill" }>, context: ServerContext): ControlResponse {
  context.stallRespawnPending.delete(op.short);
  if (op.evict) context.evictFromRoster(op.short);
  const handle = context.handles.get(op.short);
  if (!handle) return refuse("ENOJOB", JOB_NOT_FOUND);
  if (handle.dispatch.launch.mode === "exec" && handle.record.outcome) {
    context.handles.delete(op.short);
    return accept("kill");
  }
  handle.kill(op.signal ?? "SIGTERM", op.handoff ? "handoff" : "killed");
  return accept("kill");
}

/**
 * Obsługuje żądanie ponownego uruchomienia przestarzałego procesu roboczego.
 *
 * @param short Krótki identyfikator zadania.
 * @param context Kontekst serwera sterującego.
 * @returns Odpowiedź serwera sterującego.
 */
async function respawnStaleOp(short: string, context: ServerContext): Promise<ControlResponse> {
  const handle = context.handles.get(short);
  if (!handle) return refuse("ENOJOB", JOB_NOT_FOUND);
  return accept("respawn-stale", await handle.respawnIfIdleStale());
}

/**
 * Obsługuje żądanie zmiany rozmiaru. Nieznany identyfikator dołączenia nie zmienia rozmiaru; klient
 * potrafiący odrysować okno zapisuje nowy rozmiar, a pozostali zmieniają rozmiar pseudoterminala
 * procesu roboczego.
 *
 * @param op Operacja zmiany rozmiaru.
 * @param context Kontekst serwera sterującego.
 * @returns Odpowiedź serwera sterującego.
 */
function resizeOp(
  op: Extract<DaemonOp, { op: "resize" }>,
  context: ServerContext,
): ControlResponse {
  const handle = context.handles.get(op.short);
  if (!handle) return refuse("ENOJOB", JOB_NOT_FOUND);
  if (op.attachId) {
    const attacher = handle.attachers.get(op.attachId);
    if (!attacher) return accept("resize");
    attacher.cols = op.cols;
    attacher.rows = op.rows;
    if (attacher.repaint) {
      attacher.repaint();
      return accept("resize");
    }
  }
  handle.resize(op.cols, op.rows);
  return accept("resize");
}

/** To stan oczekiwania na treść: tempo oraz liczba otwartych pytań. */
interface PromptState {
  tempo: string;
  questions: number;
}

/** To porty obsługi odpowiedzi: rozpoznanie rodzaju wejścia oraz odczyt stanu oczekiwania na treść. */
interface ReplyPorts {
  inputKind(text: string): string;
  readState(short: string): Promise<PromptState | "absent" | null>;
}

/**
 * Ustala, czy tekst nie może trafić do kolejki. Tekst jest wykluczany z kolejki, gdy nie jest zwykłym
 * poleceniem, rozpoczyna się od ukośnika albo zadanie oczekuje na odpowiedź.
 *
 * @param text Tekst wejściowy.
 * @param state Stan oczekiwania na treść albo wartość pusta.
 * @param ports Porty obsługi odpowiedzi.
 * @returns Wartość prawdziwa, gdy tekst nie może trafić do kolejki; w przeciwnym razie fałszywa.
 */
function notQueueable(text: string, state: PromptState | null, ports: ReplyPorts): boolean {
  const trimmed = text.trimStart();
  if (ports.inputKind(trimmed) !== "prompt" || trimmed.startsWith("/")) return true;
  return state !== null && state.tempo === "blocked" && state.questions > 0;
}

function replyAuthRefusal(auth: string | undefined): ControlResponse {
  const missing =
    "reply rejected: this window didn't present the daemon control key — it is likely running " +
    "a Danaco Code older than the daemon (left open across an update?); restart this window " +
    "and retry, or stop driving the control socket directly";
  const mismatch =
    "reply rejected: the presented daemon control key doesn't match — retry, and restart the " +
    "Danaco Code daemon if this persists";
  return refuse("EAUTH", auth === undefined ? missing : mismatch);
}

async function startingReplyCode(
  op: Extract<DaemonOp, { op: "reply" }>,
  handle: WorkerHandle,
  ports: ReplyPorts,
): Promise<string> {
  if (handle.isBooting || op.nextTurn === true) return "ERESPAWNING";
  let blocked = notQueueable(op.text, null, ports);
  if (!blocked) {
    const state = await ports.readState(op.short).catch(() => null);
    if (state === "absent") blocked = handle.dispatch.source === "spare";
    else blocked = state !== null && notQueueable(op.text, state, ports);
  }
  return blocked && !handle.isBooting ? "ENOREPLY" : "ERESPAWNING";
}

/**
 * Obsługuje żądanie przekazania odpowiedzi. Żądanie wymaga klucza sterującego, a kod odmowy zależy
 * od tego, czy sesja dopiero się uruchamia, ponieważ wówczas proces roboczy może jeszcze przyjąć
 * odpowiedź po ponownej próbie.
 *
 * @param op Operacja przekazania odpowiedzi.
 * @param context Kontekst serwera sterującego.
 * @param ports Porty obsługi odpowiedzi.
 * @returns Odpowiedź serwera sterującego.
 */
async function replyOp(
  op: Extract<DaemonOp, { op: "reply" }>,
  context: ServerContext,
  ports: ReplyPorts,
): Promise<ControlResponse> {
  if (!context.keyMatches(op.auth)) return replyAuthRefusal(op.auth);
  const handle = context.handles.get(op.short);
  if (context.stallRespawnPending.has(op.short) && (!handle || !isLiveHandle(handle))) {
    const error = "worker " + STALLED_LABEL + " — restarting it; retry reply";
    return refuse("ERESPAWNING", error);
  }
  if (!handle || handle.isRetiring || handle.isKilling || handle.record.outcome) {
    return refuse("ENOJOB", JOB_NOT_FOUND);
  }
  if (handle.isUpgrading) {
    const error = "job is restarting on the " + UPDATED_BUILD_LABEL + "; retry reply";
    return refuse("ERESPAWNING", error);
  }
  if (op.nextTurn === true && handle.record.cliVersion !== context.version) {
    return refuse("ESKEW", "it runs a different Danaco Code build");
  }
  if (await handle.reply(op.text, { nextTurn: op.nextTurn === true })) return accept("reply");
  const starting = handle.isBooting || (handle.isSpawnPending && handle.isReplyQueueOnly);
  if (starting && !handle.isUnverified && !handle.record.legacy) {
    const code = await startingReplyCode(op, handle, ports);
    return refuse(code, "the session is still starting");
  }
  const error = "job isn't accepting replies — it may be in a non-interactive state";
  return refuse("ENOREPLY", error);
}

/** To wynik bramy dołączenia: odmowa, obsługa klienta starego typu albo zgoda na dołączenie. */
type AttachGate =
  | { kind: "refuse"; response: ControlResponse }
  | { kind: "legacy"; handle: WorkerHandle; response: ControlResponse }
  | { kind: "proceed"; handle: WorkerHandle; opening: ControlResponse };

function unattachable(handle: WorkerHandle | undefined): boolean {
  if (!handle || handle.isKilling) return true;
  return Boolean(handle.record.outcome) && handle.dispatch.launch.mode !== "exec";
}

function stalledRefusal(action: string): ControlResponse {
  const error = "worker " + STALLED_LABEL + " — restarting it; retry " + action;
  return refuse("ERESPAWNING", error);
}

/**
 * Sprawdza warunki dołączenia do procesu roboczego. Kolejność sprawdzeń jest istotna, a brak klucza
 * dopuszcza klienta starego typu; po sprawdzeniu pseudoterminala kontrola oczekiwania i tożsamości
 * jest ponawiana, ponieważ stan mógł się zmienić.
 *
 * @param op Operacja dołączenia.
 * @param context Kontekst serwera sterującego.
 * @returns Wynik bramy dołączenia.
 */
async function attachGate(
  op: Extract<DaemonOp, { op: "attach" }>,
  context: ServerContext,
): Promise<AttachGate> {
  if (op.auth !== undefined && !context.keyMatches(op.auth)) {
    const error =
      "attach rejected: the presented daemon control key doesn't match — retry, and restart " +
      "the Danaco Code daemon if this persists";
    return { kind: "refuse", response: refuse("EAUTH", error) };
  }
  const handle = context.handles.get(op.short);
  const pending = (): boolean => context.stallRespawnPending.has(op.short);
  if (pending() && (!handle || !isLiveHandle(handle))) {
    return { kind: "refuse", response: stalledRefusal("attach") };
  }
  if (!handle || unattachable(handle)) {
    return { kind: "refuse", response: refuse("ENOJOB", JOB_NOT_FOUND) };
  }
  if (handle.isUnverified) {
    const error =
      "worker is live but supervisor could not verify its identity — try restarting the " +
      "supervisor to re-adopt";
    return { kind: "refuse", response: refuse("EUNVERIFIED", error) };
  }
  if (handle.isRetiring) {
    const response = refuse("ERESPAWNING", "job is retiring; retry attach");
    return { kind: "refuse", response };
  }
  if (handle.record.legacy) {
    const error = LEGACY_LABEL + " job respawning with worker-owned PTY; retry attach";
    return { kind: "legacy", handle, response: refuse("ERESPAWNING", error) };
  }
  if (handle.isUpgrading) {
    const error = "job is restarting on the " + UPDATED_BUILD_LABEL + "; retry attach";
    return { kind: "refuse", response: refuse("ERESPAWNING", error) };
  }
  if (await handle.failIfHostExited("attach")) {
    const exec = handle.dispatch.launch.mode === "exec";
    const error = exec ? COMMAND_HOST_DEAD : SESSION_HOST_DEAD;
    return { kind: "refuse", response: refuse("EHOSTDEAD", error) };
  }
  const current = context.handles.get(op.short);
  if (pending() && (current !== handle || !isLiveHandle(handle))) {
    return { kind: "refuse", response: stalledRefusal("attach") };
  }
  if (current !== handle || unattachable(handle)) {
    return { kind: "refuse", response: refuse("ENOJOB", JOB_NOT_FOUND) };
  }
  const workerVersion = handle.record.cliVersion;
  const opening = accept("attach", {
    via: handle.via,
    tempo: handle.record.tempo,
    state: handle.record.state,
    stale: Boolean(workerVersion && workerVersion !== context.version),
    workerCliVersion: workerVersion,
  });
  return { kind: "proceed", handle, opening };
}

/** To wynik otwarcia subskrypcji: niepowodzenie z odpowiedzią błędu albo powodzenie z uchwytem, ramkami oraz znacznikiem zamknięcia. */
type SubscribeOpening =
  | { ok: false; response: ControlResponse }
  | { ok: true; handle: WorkerHandle; frames: Record<string, unknown>[]; end: boolean };

/**
 * Otwiera subskrypcję strumienia zadania. Dla zadania zakończonego po ramce migawki wysyłana jest
 * ramka rozliczenia, a strumień zostaje zamknięty.
 *
 * @param op Operacja subskrypcji.
 * @param context Kontekst serwera sterującego.
 * @param defaultTailLines Domyślna liczba końcowych wierszy strumienia.
 * @returns Wynik otwarcia subskrypcji.
 */
function subscribeOpening(
  op: Extract<DaemonOp, { op: "subscribe" }>,
  context: ServerContext,
  defaultTailLines: number,
): SubscribeOpening {
  const handle = context.handles.get(op.short);
  if (!handle) return { ok: false, response: refuse("ENOJOB", JOB_NOT_FOUND) };
  const streamTail = handle.tail(op.tail ?? defaultTailLines);
  const frames: Record<string, unknown>[] = [
    { type: "snapshot", record: handle.record, streamTail },
  ];
  const outcome = handle.record.outcome;
  if (outcome) frames.push({ type: "settled", outcome });
  return { ok: true, handle, frames, end: Boolean(outcome) };
}

/**
 * Obsługuje operację protokołu nadzorcy niewymagającą strumieniowania. Dla żądań obsługiwanych gdzie
 * indziej, to jest strumieniowych oraz wczesnych, zwraca wartość undefined.
 *
 * @param op Operacja protokołu nadzorcy.
 * @param context Kontekst serwera sterującego.
 * @returns Odpowiedź serwera sterującego albo wartość undefined dla żądań obsługiwanych gdzie indziej.
 */
async function handleOp(
  op: DaemonOp,
  context: ServerContext,
): Promise<ControlResponse | undefined> {
  switch (op.op) {
    case "list":
      return listOp(context);
    case "check-credential": {
      if (!context.keyMatches(op.auth)) {
        const error =
          "check-credential rejected: this client didn't present the daemon control key";
        return refuse("EAUTH", error);
      }
      const held = await context.holdsCredential(op.pin, op.fromSettings);
      return accept("check-credential", { held });
    }
    case "has":
      return hasOp(op.short, context);
    case "kill":
      return killOp(op, context);
    case "respawn-stale":
      return respawnStaleOp(op.short, context);
    case "resize":
      return resizeOp(op, context);
    case "ensure-spare":
      return accept("ensure-spare");
    case "permission-response": {
      if (context.keyMatches(op.auth)) return accept("permission-response");
      const error =
        "permission-response rejected: this client didn't present the daemon control key";
      return refuse("EAUTH", error);
    }
    default:
      return undefined;
  }
}

/**
 * Buduje odpowiedź odmowy zlecenia z powodu braku klucza sterującego.
 *
 * @returns Odpowiedź odmowy uwierzytelnienia zlecenia.
 */
function dispatchAuthRefusal(): ControlResponse {
  const error = "dispatch rejected: this client didn't present the daemon control key";
  return refuse("EAUTH", error);
}

/** To zależności oczekiwania na potwierdzenie: odczyt czasu, uśpienie oraz sprawdzenie zniszczenia gniazda. */
interface AckDeps {
  now(): number;
  sleep(ms: number): Promise<void>;
  destroyed(): boolean;
}

/** To limity oczekiwania na potwierdzenie: maksymalny czas oczekiwania oraz odstęp odpytywania. */
interface AckLimits {
  maxWaitMs: number;
  pollMs: number;
}

const FINAL_SETTLEMENTS: readonly string[] = ["dup-live", "dropped", "refused", "closed"];

function acknowledgement(op: string, short: string, handle: WorkerHandle): ControlResponse {
  const record = handle.record;
  const messagingSock = record.messagingSock ?? "";
  return accept(op, { short, pid: record.pid, messagingSock, via: handle.via });
}

/**
 * Oczekuje na potwierdzenie operacji przez proces roboczy. Gdy identyfikator jednorazowy zgadza się
 * z zapamiętanym rozstrzygnięciem, odpowiedź pochodzi z pamięci; poprzednie zlecenie o tym samym
 * skrócie wydłuża oczekiwanie jednorazowo. Po upływie czasu wynikiem jest błąd przeterminowania
 * zlecenia, a przy braku jakiegokolwiek procesu roboczego błąd braku potwierdzenia.
 *
 * @param context Kontekst serwera sterującego.
 * @param op Nazwa operacji.
 * @param short Krótki identyfikator zadania.
 * @param nonce Opcjonalny identyfikator jednorazowy.
 * @param timeoutMs Żądany limit czasu w milisekundach.
 * @param limits Limity oczekiwania na potwierdzenie.
 * @param deps Zależności oczekiwania na potwierdzenie.
 * @param dispatching Opcjonalna obietnica rozstrzygnięcia zlecenia.
 * @returns Odpowiedź serwera sterującego albo wartość undefined, gdy gniazdo zostało zniszczone.
 */
async function awaitAck(
  context: ServerContext,
  op: string,
  short: string,
  nonce: string | undefined,
  timeoutMs: number,
  limits: AckLimits,
  deps: AckDeps,
  dispatching?: Promise<string>,
): Promise<ControlResponse | undefined> {
  const budget = Math.min(timeoutMs, limits.maxWaitMs);
  let deadline = deps.now() + budget;
  let extended = false;
  let sawOther = false;
  let candidate: WorkerHandle | undefined;
  let settlement: string | undefined;
  const tracked = dispatching?.then(
    (value) => {
      settlement = value;
    },
    () => {
      settlement = "dropped";
    },
  );
  const pause = (): Promise<unknown> =>
    tracked !== undefined && settlement === undefined
      ? Promise.race([tracked, deps.sleep(limits.pollMs)])
      : deps.sleep(limits.pollMs);
  while (deps.now() < deadline) {
    if (deps.destroyed()) return undefined;
    const finished = settlement !== undefined && FINAL_SETTLEMENTS.includes(settlement);
    const handle = context.handles.get(short);
    const otherNonce = nonce !== undefined && handle?.record.nonce !== nonce;
    const settled = otherNonce ? context.settledDispatches.get(short) : undefined;
    if (settled !== undefined && settled.nonce === nonce) {
      if (settled.refusal !== undefined) return refuse("ECWDGONE", settled.refusal);
      return accept(op, { short, pid: 0, messagingSock: "", via: "cold" });
    }
    if (handle) {
      if (!(nonce && handle.record.nonce !== nonce)) return acknowledgement(op, short, handle);
      sawOther = true;
      candidate = isLiveHandle(handle) ? handle : undefined;
      if (finished) break;
      if (!candidate && !extended) {
        extended = true;
        deadline += budget;
      }
      await pause();
      continue;
    }
    candidate = undefined;
    if (finished) break;
    await pause();
  }
  if (sawOther) {
    if (candidate && context.handles.get(short) === candidate && isLiveHandle(candidate)) {
      return acknowledgement(op, short, candidate);
    }
    const error = "a previous dispatch with this id is still being cleaned up — retry in a moment";
    return refuse("ESTALE", error);
  }
  return refuse("ETIMEOUT", context.serviceName + " didn't acknowledge in time — retry");
}

/**
 * Zapamiętuje rozstrzygnięcie zlecenia na potrzeby późniejszych potwierdzeń. Wpis wygasa po podanym
 * czasie, o ile nie zastąpiło go rozstrzygnięcie z innym identyfikatorem jednorazowym.
 *
 * @param context Kontekst serwera sterującego.
 * @param short Krótki identyfikator zadania.
 * @param settled Zapamiętane rozstrzygnięcie zlecenia.
 * @param ttlMs Czas życia wpisu w milisekundach.
 * @param clock Zegar planujący wygaśnięcie wpisu.
 * @remarks Metoda modyfikuje zapamiętane rozstrzygnięcia i planuje ich usunięcie.
 */
function noteSettledDispatch(
  context: ServerContext,
  short: string,
  settled: SettledDispatch,
  ttlMs: number,
  clock: Clock,
): void {
  context.settledDispatches.set(short, settled);
  const forget = (): void => {
    if (context.settledDispatches.get(short)?.nonce === settled.nonce) {
      context.settledDispatches.delete(short);
    }
  };
  clock.setTimeout(forget, ttlMs, { unref: true });
}

/** To fakty ponownego uruchomienia: sesja, katalog, obecność wiadomości, transkrypt, flagi oraz znaczniki aktywności i zawieszenia. */
interface RespawnFacts {
  sessionId: string;
  cwd: string;
  hasMessages: boolean;
  transcriptPath: string;
  respawnFlags: string[];
  wasActive: boolean;
  countStall: boolean;
}

/**
 * Dostosowuje flagi wznowienia. Flaga odpowiedzi po wznowieniu dodawana jest wyłącznie dla zadania
 * w tempie aktywnym, a w pozostałych przypadkach usuwana.
 *
 * @param flags Wejściowa lista flag.
 * @param wasActive Znacznik, czy zadanie było w tempie aktywnym.
 * @returns Dostosowana lista flag wznowienia.
 */
function resumeFlags(flags: readonly string[], wasActive: boolean): string[] {
  if (!wasActive) return flags.filter((flag) => flag !== REPLY_ON_RESUME);
  return flags.includes(REPLY_ON_RESUME) ? [...flags] : [...flags, REPLY_ON_RESUME];
}

/**
 * Buduje zlecenie ponownego uruchomienia o źródle oznaczającym ponowne uruchomienie. Istniejący
 * transkrypt z wiadomościami wznawia rozmowę, a w innym razie powtarzany jest pierwotny sposób
 * uruchomienia; ponowne uruchomienie po zawieszeniu zwiększa licznik zawieszeń.
 *
 * @param dispatch Pierwotne zlecenie uruchomienia.
 * @param facts Fakty ponownego uruchomienia.
 * @returns Zlecenie ponownego uruchomienia.
 */
function respawnDispatch(dispatch: Dispatch, facts: RespawnFacts): Dispatch {
  const launch: Dispatch["launch"] = facts.hasMessages
    ? {
        mode: "resume",
        sessionId: facts.sessionId,
        transcriptPath: facts.transcriptPath,
        fork: false,
        flagArgs: resumeFlags(facts.respawnFlags, facts.wasActive),
      }
    : facts.sessionId !== dispatch.sessionId
      ? { mode: "prompt", args: ["--session-id", facts.sessionId, ...facts.respawnFlags] }
      : dispatch.launch;
  const stalls = facts.countStall
    ? { attachStallRespawns: (dispatch.attachStallRespawns ?? 0) + 1 }
    : {};
  return { ...dispatch, cwd: facts.cwd, source: "respawn", launch, ...stalls };
}

/**
 * Wyznacza próg czasowy wykrywania zawieszenia dołączenia. Wartość zero wyłącza wykrywanie zawieszenia,
 * a w innym razie próg nie jest niższy od minimum właściwego dla danego trybu.
 *
 * @param configuredMs Skonfigurowany próg w milisekundach.
 * @param wrapped Znacznik uruchomienia przez wrapper.
 * @param minimumMs Minimalny próg dla uruchomienia bez wrappera.
 * @param wrappedMinimumMs Minimalny próg dla uruchomienia przez wrapper.
 * @returns Próg czasowy wykrywania zawieszenia w milisekundach.
 */
function attachStallThresholdMs(
  configuredMs: number,
  wrapped: boolean,
  minimumMs: number,
  wrappedMinimumMs: number,
): number {
  if (configuredMs === 0) return 0;
  return Math.max(wrapped ? wrappedMinimumMs : minimumMs, configuredMs);
}

/**
 * Ustala, czy po osiągnięciu progu zawieszenia potrzebna jest reakcja. Reakcja jest potrzebna, o ile
 * proces roboczy nie jest kończony, wycofywany, uruchamiany ani wstrzymany na logowaniu i nie wykonuje
 * polecenia.
 *
 * @param handle Uchwyt procesu roboczego.
 * @param ticks Liczba taktów od ostatniej aktywności.
 * @param thresholdTicks Próg liczby taktów wyzwalający reakcję.
 * @returns Wartość prawdziwa, gdy reakcja jest potrzebna; w przeciwnym razie wartość fałszywa.
 */
function stallActionable(handle: WorkerHandle, ticks: number, thresholdTicks: number): boolean {
  if (thresholdTicks <= 0 || ticks < thresholdTicks) return false;
  if (handle.isKilling || handle.isRetiring || handle.isBooting) return false;
  return handle.heldOnSignIn !== true && handle.dispatch.launch.mode !== "exec";
}

/**
 * Rozstrzyga reakcję na zawieszenie procesu roboczego. Po wyczerpaniu limitu ponownych uruchomień
 * dalsze próby są zaniechane, a wcześniej proces jest uruchamiany ponownie.
 *
 * @param handle Uchwyt procesu roboczego.
 * @param respawnLimit Limit ponownych uruchomień.
 * @returns Wartość oznaczająca zaniechanie albo ponowne uruchomienie.
 */
function stallDecision(handle: WorkerHandle, respawnLimit: number): "give-up" | "respawn" {
  return (handle.dispatch.attachStallRespawns ?? 0) >= respawnLimit ? "give-up" : "respawn";
}

export {
  JOB_NOT_FOUND,
  STALL_GIVE_UP_DETAIL,
  REPLY_ON_RESUME,
  isLiveHandle,
  controlKeyMatches,
  parseRequestLine,
  oversizeRequest,
  earlyOp,
  gateOp,
  listOp,
  hasOp,
  killOp,
  respawnStaleOp,
  resizeOp,
  notQueueable,
  replyOp,
  attachGate,
  subscribeOpening,
  handleOp,
  dispatchAuthRefusal,
  awaitAck,
  noteSettledDispatch,
  resumeFlags,
  respawnDispatch,
  attachStallThresholdMs,
  stallActionable,
  stallDecision,
};
export type {
  ControlResponse,
  HandleRecord,
  Attacher,
  WorkerHandle,
  SettledDispatch,
  ServerContext,
  ParsedLine,
  EarlyHooks,
  EarlyResult,
  GateResult,
  PromptState,
  ReplyPorts,
  AttachGate,
  SubscribeOpening,
  AckDeps,
  AckLimits,
  RespawnFacts,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
