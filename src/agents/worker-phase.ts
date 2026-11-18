// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł faz i decyzji uchwytu workera. Odpowiada za fazy życia workera i dozwolone przejścia między
// nimi oraz za decyzje uchwytu: zabicie, zatrzymanie, ponowne uruchomienie przestarzałej wersji,
// drogę przekazania odpowiedzi i reakcję na śmierć procesu terminala.

import { SESSION_CRON, isSettled } from "./job-state.ts";
import type { JobState } from "./job-state.ts";
import type { KillSignal } from "./daemon-protocol.ts";

// --- Fazy workera ---
/** Powód wycofywania workera: zebranie po zabiciu, łagodne wycofanie albo zatrzymanie nadzorcy. */
type RetireReason = "reap" | "grace" | "stop";

/** Faza życia workera prowadzona przez uchwyt. */
type WorkerPhase =
  | { kind: "spawning" }
  | { kind: "running" }
  | { kind: "upgrading" }
  | { kind: "retiring"; reason: RetireReason }
  | { kind: "retired"; outcome: string };

/** Opisuje fazę do dziennika: wycofywanie z powodem, wycofany z wynikiem, pozostałe nazwą fazy. */
function describePhase(phase: WorkerPhase): string {
  if (phase.kind === "retiring") return "retiring:" + phase.reason;
  if (phase.kind === "retired") return "retired:" + phase.outcome;
  return phase.kind;
}

/**
 * Zwraca, czy przejście między fazami jest dozwolone. Z fazy wycofanej nie ma wyjścia; start
 * następuje tylko po aktualizacji albo pracy, praca tylko po starcie, aktualizacja tylko z pracy,
 * a wycofywanie i wycofanie z każdej fazy żywej.
 */
function canEnterPhase(from: WorkerPhase, to: WorkerPhase): boolean {
  if (from.kind === "retired") return false;
  switch (to.kind) {
    case "spawning":
      return from.kind === "upgrading" || from.kind === "running";
    case "running":
      return from.kind === "spawning";
    case "upgrading":
      return from.kind === "running";
    case "retiring":
    case "retired":
      return true;
  }
}

// --- Cechy wyprowadzane z fazy ---
/** Worker jest zabijany, gdy wycofuje się z powodu zebrania. */
function isKillingPhase(phase: WorkerPhase): boolean {
  return phase.kind === "retiring" && phase.reason === "reap";
}

/** Worker jest wycofywany łagodnie, gdy wycofuje się z powodu łaski. */
function isRetiringPhase(phase: WorkerPhase): boolean {
  return phase.kind === "retiring" && phase.reason === "grace";
}

/** Worker jest odłączony, gdy wycofuje się z powodu zatrzymania nadzorcy. */
function isDetachedPhase(phase: WorkerPhase): boolean {
  return phase.kind === "retiring" && phase.reason === "stop";
}

/** Worker startuje, gdy nie ma wyniku i albo się aktualizuje, albo nie zgłosił gotowości. */
function isBootingWorker(phase: WorkerPhase, hasOutcome: boolean, workerReady: boolean): boolean {
  return !hasOutcome && (phase.kind === "upgrading" || !workerReady);
}

/** Worker jest w trakcie zmiany, o ile nie pracuje z terminalem i niezerowym pid. */
function isTransitioningWorker(phase: WorkerPhase, hasTerminal: boolean, pid: number): boolean {
  return phase.kind !== "running" || !hasTerminal || pid === 0;
}

// --- Zabicie i zatrzymanie ---
/** Sposób dostarczenia sygnału przy zabiciu workera. */
type KillDelivery = "cleanup-unverified" | "terminal" | "process-group" | "none";

/** Plan zabicia: wynik do zapisania, zatrzask przekazania, sposób dostarczenia i rozliczenie. */
interface KillPlan {
  outcome: "failed" | "killed";
  handoff: boolean;
  nextPhase: WorkerPhase;
  delivery: KillDelivery;
  signal: KillSignal;
  settleNow: boolean;
}

/** Fakty o workerze potrzebne do zaplanowania zabicia. */
interface KillFacts {
  phase: WorkerPhase;
  unverified: boolean;
  hasTerminal: boolean;
  pid: number;
  pidRecycled: boolean;
  handoffLatched: boolean;
}

/**
 * Planuje zabicie workera. Dla wycofanego zwraca `undefined`. Powód `failed` daje wynik `failed`,
 * każdy inny `killed`; powód `handoff` zatrzaskuje przekazanie. Worker niezweryfikowany sprząta
 * gniazdo i dopiero wtedy się rozlicza; z terminalem sygnał idzie do terminala; bez terminala do
 * grupy procesów, o ile pid nie został przejęty, a rozliczenie następuje od razu.
 */
function planKill(
  facts: KillFacts,
  signal: KillSignal = "SIGTERM",
  reason = "killed",
): KillPlan | undefined {
  if (facts.phase.kind === "retired") return undefined;
  const outcome = reason === "failed" ? "failed" : "killed";
  const handoff = facts.handoffLatched || reason === "handoff";
  const nextPhase: WorkerPhase = { kind: "retiring", reason: "reap" };
  const base = { outcome, handoff, nextPhase, signal } as const;
  if (facts.unverified) return { ...base, delivery: "cleanup-unverified", settleNow: false };
  if (facts.hasTerminal) return { ...base, delivery: "terminal", settleNow: false };
  const reachable = facts.pid !== 0 && !facts.pidRecycled;
  return { ...base, delivery: reachable ? "process-group" : "none", settleNow: true };
}

/** Plan zatrzymania: rozliczenie z wynikiem albo przejście do wycofywania z powodu zatrzymania. */
type StopPlan = { settle: string } | { nextPhase: WorkerPhase } | { nothing: true };

/**
 * Planuje zatrzymanie workera przez nadzorcę. Zbierany worker rozlicza się wynikiem zabicia,
 * wycofywany łagodnie jako `done`, a żywy przechodzi do wycofywania z powodu zatrzymania.
 */
function planStop(phase: WorkerPhase, killOutcome: string): StopPlan {
  if (isKillingPhase(phase)) return { settle: killOutcome };
  if (isRetiringPhase(phase)) return { settle: "done" };
  if (phase.kind !== "retired") return { nextPhase: { kind: "retiring", reason: "stop" } };
  return { nothing: true };
}

/** Po okresie łaski worker dostaje SIGTERM, gdy nadal się aktualizuje albo wycofuje bez wyniku. */
function needsSigtermAfterGrace(phase: WorkerPhase, hasOutcome: boolean): boolean {
  return (phase.kind === "upgrading" || isRetiringPhase(phase)) && !hasOutcome;
}

// --- Praca w toku ---
/** Rodzaje pracy, które nie wstrzymują rozliczonego zadania. */
const NON_BLOCKING_KINDS: readonly string[] = [
  "local_bash",
  "in_process_teammate",
  "dream",
  "auto_mode_scan",
  "local_memory_import",
  "post_turn_memory",
];

/** Rodzaj pracy pomijany, gdy zadanie ma obserwacje, które da się opróżnić. */
const ARTIFACT_WATCH = "artifact_watch";

/**
 * Zwraca, czy zadanie ma pracę w toku: kolejkę, harmonogram sesji albo pozostałe zadania, które
 * nie są wyłącznie niewstrzymującymi rodzajami pracy rozliczonego zadania. Obserwacje artefaktów
 * dające się opróżnić nie liczą się do zadań ani do rodzajów pracy.
 */
function hasInFlightWork(job: JobState): boolean {
  const drainable = job.inFlight?.drainableMonitors ?? 0;
  const kinds = (job.inFlight?.kinds ?? []).filter((kind) => kind !== ARTIFACT_WATCH || !drainable);
  const onlyNonBlocking =
    isSettled(job) && kinds.length > 0 && kinds.every((kind) => NON_BLOCKING_KINDS.includes(kind));
  const remaining = (job.inFlight?.tasks ?? 0) - drainable;
  const queued = (job.inFlight?.queued ?? 0) > 0;
  return queued || (remaining > 0 && !onlyNonBlocking) || kinds.includes(SESSION_CRON);
}

// --- Ponowne uruchomienie przestarzałej wersji ---
/** Powód odmowy ponownego uruchomienia przestarzałego workera. */
type StaleRefusal =
  | "not-stale"
  | "in-progress"
  | "no-state"
  | "attached"
  | "busy"
  | "settled"
  | "inflight";

/** Co wywołało próbę ponownego uruchomienia: przegląd okresowy (także żądanie) albo dołączenie. */
type StaleTrigger = "sweep" | "attach";

/** Fakty o workerze sprawdzane przed odczytem stanu zadania. */
interface StaleFacts {
  exec: boolean;
  transitioning: boolean;
  hasOutcome: boolean;
  workerNewerThanDaemon: boolean;
  otherChannel: boolean;
  heldOnGateway: boolean;
  heldOnSignIn: boolean;
  attachers: number;
  versionStale: boolean;
  lastInputAt: number | undefined;
  adoptedAt: number | undefined;
  now: number;
}

/** Progi czasowe ponownego uruchomienia: okno świeżego wejścia i okno po adopcji. */
interface StaleWindows {
  recentInputMs: number;
  adoptBusyMs: number;
}

/**
 * Sprawdza worker przed odczytem stanu, w kolejności pierwowzoru. Zwraca powód odmowy albo
 * `undefined`, gdy można czytać stan. Świeże wejście blokuje, o ile próby nie wywołało dołączenie.
 */
function staleRespawnPrecheck(
  facts: StaleFacts,
  trigger: StaleTrigger,
  windows: StaleWindows,
): StaleRefusal | undefined {
  if (facts.exec) return "not-stale";
  if (facts.transitioning) return "in-progress";
  if (facts.hasOutcome) return "no-state";
  if (facts.workerNewerThanDaemon || facts.otherChannel) return "not-stale";
  if (facts.heldOnGateway || facts.heldOnSignIn) return "not-stale";
  if (facts.attachers > 0) return "attached";
  if (!facts.versionStale) return "not-stale";
  const sinceInput = facts.lastInputAt === undefined ? undefined : facts.now - facts.lastInputAt;
  if (trigger !== "attach" && sinceInput !== undefined && sinceInput < windows.recentInputMs) {
    return "busy";
  }
  return undefined;
}

/** Fakty ustalone po odczycie stanu zadania. */
interface StaleAfterRead {
  readStartedAt: number;
  job: JobState | null;
  pinned: boolean;
  parkedIdleFork: boolean;
}

/**
 * Sprawdza worker po odczycie stanu, w kolejności pierwowzoru. Zwraca powód odmowy albo
 * `undefined`, gdy worker ma przejść do aktualizacji. Rozliczone zadanie bez przypięcia odpada przy
 * przeglądzie okresowym, a nierozliczone musi być bezczynne albo być zaparkowanym forkiem.
 */
function staleRespawnAfterRead(
  facts: StaleFacts,
  read: StaleAfterRead,
  trigger: StaleTrigger,
  windows: StaleWindows,
): StaleRefusal | undefined {
  if (facts.transitioning) return "in-progress";
  if (facts.hasOutcome) return "no-state";
  if (facts.attachers > 0) return "attached";
  if (facts.lastInputAt !== undefined && facts.lastInputAt >= read.readStartedAt) return "busy";
  const job = read.job;
  if (!job) return "no-state";
  const settled = isSettled(job);
  const sinceAdopt = facts.adoptedAt === undefined ? undefined : facts.now - facts.adoptedAt;
  const justAdopted = sinceAdopt !== undefined && sinceAdopt < windows.adoptBusyMs;
  if (trigger !== "attach" && !settled && justAdopted) return "busy";
  if (settled && trigger === "sweep" && !read.pinned) return "settled";
  const parked = read.parkedIdleFork && job.inFlight !== undefined;
  if (!settled && job.tempo !== "idle" && !parked) return "busy";
  if (hasInFlightWork(job)) return "inflight";
  return undefined;
}

// --- Droga przekazania odpowiedzi ---
/** Krok przekazania odpowiedzi: rendezvous, wklejenie do terminala albo odmowa. */
type ReplyStep = "rendezvous" | "terminal-paste" | "terminal-raw" | "refuse";

/** Fakty potrzebne do wyboru drogi odpowiedzi dla workera, który nie jest tylko kolejką. */
interface ReplyFacts {
  hasState: boolean;
  blocked: boolean;
  nextTurn: boolean;
  exec: boolean;
  hasTerminal: boolean;
}

/**
 * Wyznacza kolejne próby przekazania odpowiedzi. Bez zapisanego stanu, przy zablokowanym zadaniu
 * albo dla następnej tury najpierw idzie rendezvous; gdy to zawiedzie, następna tura i zablokowana
 * sesja kończą odmową. W pozostałych razach odpowiedź jest wklejana do terminala, a bez terminala
 * wraca na rendezvous.
 */
function replySteps(facts: ReplyFacts): ReplyStep[] {
  const steps: ReplyStep[] = [];
  if (!facts.hasState || facts.blocked || facts.nextTurn) steps.push("rendezvous");
  if (facts.nextTurn || (facts.blocked && !facts.exec)) return [...steps, "refuse"];
  if (!facts.hasTerminal) return [...steps, "rendezvous"];
  return [...steps, facts.exec ? "terminal-raw" : "terminal-paste"];
}

/** Powód odmowy odpowiedzi dla workera przyjmującego tylko kolejkę; `undefined` przy zgodzie. */
function queueOnlyRefusal(
  tokenRejected: boolean,
  hasClient: boolean,
  sent: boolean,
): string | undefined {
  if (tokenRejected) return "the worker rejected the rendezvous token";
  if (!hasClient) return "no rendezvous client";
  return sent ? undefined : "the rendezvous is not connected";
}

/** Treść wklejana do terminala: sesja dostaje wklejenie w nawiasach, polecenie tekst wprost. */
function terminalPayload(text: string, exec: boolean): string {
  return exec ? text : "\x1B[200~" + text + "\x1B[201~";
}

// --- Śmierć procesu terminala ---
/** Opis zapisywany sesji, której proces terminala umarł. */
const SESSION_HOST_DIED = "terminal host process died — press Enter to restart";

/** Opis zapisywany poleceniu, którego proces terminala umarł. */
const COMMAND_HOST_DIED =
  "terminal host process died — its output is gone; the command was not run again";

/** Kontrola terminala dotyczy workera z pid i terminalem, bez wyniku i poza zabijaniem. */
function hostCheckApplies(
  pid: number,
  hasOutcome: boolean,
  killing: boolean,
  hasTerminal: boolean,
): boolean {
  return pid !== 0 && !hasOutcome && !killing && hasTerminal;
}

/** Opis nieudanego zadania po śmierci procesu terminala, inny dla polecenia i dla sesji. */
function hostDeathDetail(exec: boolean): string {
  return exec ? COMMAND_HOST_DIED : SESSION_HOST_DIED;
}

export {
  NON_BLOCKING_KINDS,
  describePhase,
  canEnterPhase,
  isKillingPhase,
  isRetiringPhase,
  isDetachedPhase,
  isBootingWorker,
  isTransitioningWorker,
  planKill,
  planStop,
  needsSigtermAfterGrace,
  hasInFlightWork,
  staleRespawnPrecheck,
  staleRespawnAfterRead,
  replySteps,
  queueOnlyRefusal,
  terminalPayload,
  hostCheckApplies,
  hostDeathDetail,
};
export type {
  RetireReason,
  WorkerPhase,
  KillDelivery,
  KillPlan,
  KillFacts,
  StopPlan,
  StaleRefusal,
  StaleTrigger,
  StaleFacts,
  StaleWindows,
  StaleAfterRead,
  ReplyStep,
  ReplyFacts,
};
