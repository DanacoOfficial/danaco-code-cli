// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł serwera sterującego demona zadań w tle. Odpowiada za decyzje podejmowane dla każdego
// żądania: kolejność bramek (gotowość, wersja protokołu, poprawność), uwierzytelnienie kluczem
// sterującym oraz odpowiedzi na żądania dotyczące workerów, bez obsługi gniazd i terminala.

import { PROTOCOL_VERSION, parseDaemonOp, parseLeaseClient } from "./daemon-protocol.ts";
import type { DaemonOp, Dispatch, KillSignal, LeaseClient } from "./daemon-protocol.ts";
import type { Clock } from "../shared/index.ts";

// --- Odpowiedź i komunikaty ---
/** Odpowiedź serwera sterującego: znacznik powodzenia i pola zależne od żądania. */
interface ControlResponse {
  ok: boolean;
  [field: string]: unknown;
}

/** Komunikat dla zadania, którego serwer nie zna albo które już się zakończyło. */
const JOB_NOT_FOUND = "job not found — it may have already exited";

/** Określenie workera wstrzymanego w zastoju, używane w komunikatach o ponownym uruchomieniu. */
const STALLED_LABEL = "stalled";

/** Określenie zadania starego typu, które demon uruchamia ponownie z własnym terminalem. */
const LEGACY_LABEL = "legacy";

/** Określenie nowej wersji programu, na której zadanie jest uruchamiane ponownie. */
const UPDATED_BUILD_LABEL = "updated Danaco Code";

/** Komunikat po śmierci procesu terminala sesji. */
const SESSION_HOST_DEAD =
  "This session's terminal host process died (the conversation is saved)";

/** Komunikat po śmierci procesu terminala polecenia `exec`. */
const COMMAND_HOST_DEAD =
  "This command's terminal host process died — " +
  "its output is gone and the command was not run again";

/** Powód zapisywany przy zabiciu sesji, która wciąż wpada w zastój podczas startu. */
const STALL_GIVE_UP_DETAIL = "session keeps stalling at startup";

/** Flaga wznowienia, która każe workerowi odpowiedzieć zaraz po wznowieniu rozmowy. */
const REPLY_ON_RESUME = "--reply-on-resume";

/** Buduje odpowiedź odmowną z kodem błędu, komunikatem i polami dodatkowymi. */
function refuse(code: string, error: string, extra: Record<string, unknown> = {}): ControlResponse {
  return { ok: false, error, code, ...extra };
}

/** Buduje odpowiedź pozytywną dla żądania z polami dodatkowymi. */
function accept(op: string, extra: Record<string, unknown> = {}): ControlResponse {
  return { ok: true, op, ...extra };
}

// --- Uchwyt workera i kontekst serwera ---
/** Rekord workera widziany przez serwer: skrót, proces, wersja, stan i ewentualny wynik. */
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

/** Klient dołączony do terminala workera: rozmiar okna i opcjonalne odmalowanie. */
interface Attacher {
  cols: number;
  rows: number;
  repaint?: () => void;
  caps?: unknown;
}

/** Uchwyt workera prowadzony przez nadzorcę; serwer sterujący korzysta z niego przy żądaniach. */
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

/** Zapamiętane rozstrzygnięcie zlecenia: identyfikator jednorazowy i ewentualna odmowa. */
interface SettledDispatch {
  nonce?: string;
  refusal?: string;
}

/** Kontekst serwera sterującego: workery, znaczniki, wersja i operacje zależne od otoczenia. */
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

/** Worker jest żywy dla serwera, gdy nie ma wyniku i nie jest wycofywany ani zabijany. */
function isLiveHandle(handle: WorkerHandle): boolean {
  return !handle.record.outcome && !handle.isRetiring && !handle.isKilling;
}

// --- Klucz sterujący ---
/**
 * Porównuje przedstawiony klucz z kluczem sterującym. Pasuje tylko niepusty napis o tej samej
 * długości w bajtach; bajty porównuje bez wcześniejszego wyjścia, w stałym czasie.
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

// --- Ramka żądania ---
/** Wynik odczytu wiersza żądania: obiekt żądania albo gotowa odpowiedź odmowna. */
type ParsedLine =
  | { ok: true; request: Record<string, unknown> }
  | { ok: false; response: ControlResponse };

/** Odczytuje wiersz żądania; tekst, który nie jest obiektem JSON, odrzuca jako `bad json`. */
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

/** Odmawia żądaniu dłuższemu niż limit, w którym nie nadszedł jeszcze znak końca wiersza. */
function oversizeRequest(bufferedBytes: number, maxBytes: number): ControlResponse | undefined {
  if (bufferedBytes <= maxBytes) return undefined;
  const megabytes = maxBytes >> 20;
  const error = "request exceeds " + megabytes + "MB — shorten the prompt or send in parts";
  return refuse("ETOOLARGE", error);
}

// --- Żądania obsługiwane przed bramkami ---
/** Operacje otoczenia potrzebne żądaniom obsługiwanym przed sprawdzeniem gotowości i protokołu. */
interface EarlyHooks {
  onNudge(): Promise<{ restarting: boolean; upgradePending: boolean }>;
  onYield(): boolean;
  onShutdown(reapWorkers: boolean): number;
  listLeases(): LeaseClient[];
  processWrapper: string;
  carriedPromptsFormat: number;
  signInPinFormat: number;
}

/** Wynik wczesnej obsługi: odpowiedź, dzierżawa do zarejestrowania albo brak wczesnej obsługi. */
type EarlyResult =
  | { kind: "response"; response: ControlResponse }
  | { kind: "lease"; client: LeaseClient | null; response: ControlResponse }
  | { kind: "none" };

/**
 * Obsługuje żądania `ping`, `nudge`, `yield`, `lease`, `leases` i `shutdown`, które działają bez
 * względu na gotowość demona i wersję protokołu. Dzierżawa z błędnym klientem rejestruje `null`,
 * a `shutdown` zbiera workery, o ile `reapWorkers` nie jest jawnie fałszem.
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

// --- Bramki: gotowość, protokół, poprawność ---
/** Wynik bramek: poprawne żądanie albo odpowiedź odmowna. */
type GateResult = { ok: true; op: DaemonOp } | { ok: false; response: ControlResponse };

/**
 * Przeprowadza żądanie przez bramki w kolejności: gotowość demona (`ESTARTING`), wersja protokołu
 * (`EPROTO` z wersją serwera) i poprawność żądania (`EUNKNOWN` z opisem błędu).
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

// --- Żądania o stanie i sterowaniu workerem ---
/** Odpowiada na `list`: rekordy wszystkich workerów; zabijany albo wycofywany dostaje `dying`. */
function listOp(context: ServerContext): ControlResponse {
  const jobs = Array.from(context.handles.values()).map((handle) =>
    handle.isKilling || handle.isRetiring ? { ...handle.record, dying: true } : handle.record,
  );
  return accept("list", { jobs });
}

/**
 * Odpowiada na `has`: worker żyje, gdy żyje jego uchwyt albo czeka ponowne uruchomienie po
 * zastoju; jest obecny, gdy istnieje uchwyt albo takie oczekiwanie; jest gotowy, gdy nie startuje.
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
 * Obsługuje `kill`. Zawsze zdejmuje znacznik oczekującego ponownego uruchomienia, a przy `evict`
 * usuwa workera z rejestru. Zadanie `exec` z wynikiem tylko zapomina; pozostałe zabija sygnałem
 * (domyślnie `SIGTERM`) z powodem `handoff` albo `killed`.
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

/** Obsługuje `respawn-stale`: bez workera odmawia, inaczej zwraca wynik próby ponownego startu. */
async function respawnStaleOp(short: string, context: ServerContext): Promise<ControlResponse> {
  const handle = context.handles.get(short);
  if (!handle) return refuse("ENOJOB", JOB_NOT_FOUND);
  return accept("respawn-stale", await handle.respawnIfIdleStale());
}

/**
 * Obsługuje `resize`. Dla nieznanego identyfikatora dołączenia odpowiada bez zmiany rozmiaru;
 * znanemu klientowi zapisuje rozmiar i odmalowuje go, jeśli potrafi; w pozostałych razach zmienia
 * rozmiar terminala workera.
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

// --- Żądanie reply ---
/** Fakty o zadaniu potrzebne do oceny, czy tekst da się zakolejkować: tempo i liczba pytań. */
interface PromptState {
  tempo: string;
  questions: number;
}

/** Operacje otoczenia potrzebne żądaniu `reply`: rodzaj wejścia i odczyt stanu zadania. */
interface ReplyPorts {
  inputKind(text: string): string;
  readState(short: string): Promise<PromptState | "absent" | null>;
}

/**
 * Tekstu nie da się zakolejkować jako promptu, gdy nie jest zwykłym promptem, zaczyna się od
 * ukośnika albo zadanie jest zablokowane i czeka na odpowiedzi na pytania.
 */
function notQueueable(text: string, state: PromptState | null, ports: ReplyPorts): boolean {
  const trimmed = text.trimStart();
  if (ports.inputKind(trimmed) !== "prompt" || trimmed.startsWith("/")) return true;
  return state !== null && state.tempo === "blocked" && state.questions > 0;
}

/** Odmowa `reply` z powodu klucza: inny komunikat dla braku klucza, inny dla błędnego klucza. */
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

/** Wybiera kod odmowy dla odpowiedzi, której worker nie przyjął podczas startu sesji. */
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
 * Obsługuje `reply`. Wymaga klucza sterującego; odmawia przy oczekującym ponownym uruchomieniu,
 * braku żywego workera, trwającej aktualizacji i niezgodnej wersji przy `nextTurn`. Odpowiedź
 * nieprzyjętą przez workera odrzuca kodem zależnym od tego, czy sesja dopiero startuje.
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

// --- Żądanie attach ---
/** Wynik bramek `attach`: odmowa, zadanie starego typu do ponownego uruchomienia albo zgoda. */
type AttachGate =
  | { kind: "refuse"; response: ControlResponse }
  | { kind: "legacy"; handle: WorkerHandle; response: ControlResponse }
  | { kind: "proceed"; handle: WorkerHandle; opening: ControlResponse };

/** Zwraca, czy zadania nie da się już dołączyć: brak uchwytu, zabijanie albo wynik poza `exec`. */
function unattachable(handle: WorkerHandle | undefined): boolean {
  if (!handle || handle.isKilling) return true;
  return Boolean(handle.record.outcome) && handle.dispatch.launch.mode !== "exec";
}

/** Odmowa z powodu workera w zastoju, który demon właśnie uruchamia ponownie. */
function stalledRefusal(action: string): ControlResponse {
  const error = "worker " + STALLED_LABEL + " — restarting it; retry " + action;
  return refuse("ERESPAWNING", error);
}

/**
 * Przeprowadza `attach` przez bramki w kolejności pierwowzoru: klucz (brak klucza dopuszcza
 * klienta starego typu), oczekujące ponowne uruchomienie, brak zadania, niezweryfikowana
 * tożsamość, wycofywanie, zadanie starego typu, aktualizacja i śmierć procesu terminala; po
 * sprawdzeniu terminala ponawia kontrolę oczekiwania i tożsamości uchwytu.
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

// --- Żądanie subscribe ---
/** Otwarcie subskrypcji: odmowa albo ramki początkowe z informacją, czy strumień się kończy. */
type SubscribeOpening =
  | { ok: false; response: ControlResponse }
  | { ok: true; handle: WorkerHandle; frames: Record<string, unknown>[]; end: boolean };

/**
 * Otwiera `subscribe`. Bez workera odmawia; inaczej wysyła migawkę z końcówką strumienia, a dla
 * zakończonego zadania dokłada ramkę rozliczenia i kończy strumień.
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

// --- Rozdzielenie pozostałych żądań ---
/**
 * Obsługuje żądania bez strumienia: `list`, `check-credential`, `has`, `kill`, `respawn-stale`,
 * `resize`, `ensure-spare` i `permission-response`. Dla żądań obsługiwanych gdzie indziej
 * (wczesnych, `reply`, `attach`, `subscribe`, `dispatch`, `await-ack`) zwraca `undefined`.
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

/** Odmowa `dispatch` klientowi, który nie przedstawił klucza sterującego. */
function dispatchAuthRefusal(): ControlResponse {
  const error = "dispatch rejected: this client didn't present the daemon control key";
  return refuse("EAUTH", error);
}

// --- Oczekiwanie na potwierdzenie zlecenia ---
/** Zależności oczekiwania na potwierdzenie: zegar, usypianie i stan gniazda klienta. */
interface AckDeps {
  now(): number;
  sleep(ms: number): Promise<void>;
  destroyed(): boolean;
}

/** Limity oczekiwania na potwierdzenie: górna granica czasu i odstęp sprawdzania. */
interface AckLimits {
  maxWaitMs: number;
  pollMs: number;
}

/** Rozstrzygnięcia zlecenia, po których dalsze czekanie na potwierdzenie nie ma sensu. */
const FINAL_SETTLEMENTS: readonly string[] = ["dup-live", "dropped", "refused", "closed"];

/** Buduje potwierdzenie z danymi workera: skrót, pid, gniazdo wiadomości i droga uruchomienia. */
function acknowledgement(op: string, short: string, handle: WorkerHandle): ControlResponse {
  const record = handle.record;
  const messagingSock = record.messagingSock ?? "";
  return accept(op, { short, pid: record.pid, messagingSock, via: handle.via });
}

/**
 * Czeka na potwierdzenie zlecenia. Odpowiada z pamięci rozstrzygnięć, gdy zgadza się identyfikator
 * jednorazowy (odmowa daje `ECWDGONE`, inaczej potwierdzenie „na zimno”); potwierdza, gdy pojawi
 * się worker z tym identyfikatorem. Uchwyt poprzedniego zlecenia o tym samym skrócie wydłuża
 * czekanie jeden raz; po terminie daje `ESTALE`, a brak jakiegokolwiek workera `ETIMEOUT`.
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

// --- Pamięć rozstrzygniętych zleceń ---
/**
 * Zapamiętuje rozstrzygnięcie zlecenia pod skrótem workera i zapomina je po podanym czasie, o ile
 * w międzyczasie nie zostało zastąpione rozstrzygnięciem z innym identyfikatorem jednorazowym.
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

// --- Ponowne uruchomienie workera ---
/** Fakty ustalone przed ponownym uruchomieniem: sesja, katalog, transkrypt, flagi i tempo. */
interface RespawnFacts {
  sessionId: string;
  cwd: string;
  hasMessages: boolean;
  transcriptPath: string;
  respawnFlags: string[];
  wasActive: boolean;
  countStall: boolean;
}

/** Flagi wznowienia: po tempie aktywnym dokłada flagę odpowiedzi po wznowieniu, inaczej usuwa. */
function resumeFlags(flags: readonly string[], wasActive: boolean): string[] {
  if (!wasActive) return flags.filter((flag) => flag !== REPLY_ON_RESUME);
  return flags.includes(REPLY_ON_RESUME) ? [...flags] : [...flags, REPLY_ON_RESUME];
}

/**
 * Buduje zlecenie ponownego uruchomienia workera ze źródłem `respawn`. Transkrypt z wiadomościami
 * wznawia; zmieniony identyfikator sesji uruchamia prompt z tym identyfikatorem; w pozostałych
 * razach powtarza pierwotny sposób uruchomienia. Restart po zastoju zwiększa licznik zastojów.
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

// --- Zastój podczas dołączania ---
/** Próg zastoju dołączania: zero wyłącza, inaczej nie mniej niż minimum zależne od opakowania. */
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
 * Zwraca, czy zastój dołączania wymaga reakcji: licznik osiągnął próg, a worker nie jest zabijany,
 * wycofywany, w trakcie startu, wstrzymany na logowaniu ani nie wykonuje polecenia `exec`.
 */
function stallActionable(handle: WorkerHandle, ticks: number, thresholdTicks: number): boolean {
  if (thresholdTicks <= 0 || ticks < thresholdTicks) return false;
  if (handle.isKilling || handle.isRetiring || handle.isBooting) return false;
  return handle.heldOnSignIn !== true && handle.dispatch.launch.mode !== "exec";
}

/** Decyzja po zastoju: po osiągnięciu limitu restartów rezygnuje, wcześniej uruchamia ponownie. */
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
