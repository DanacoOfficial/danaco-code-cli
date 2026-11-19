// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Fazy życia procesu roboczego i decyzje jego uchwytu: kończenie procesu, zatrzymanie, ponowne
// uruchomienie przestarzałej wersji, wybór drogi przekazania odpowiedzi oraz reakcja na zakończenie
// procesu pseudoterminala. Dozwolone przejścia między fazami są wymienione w jednym miejscu.

import { SESSION_CRON, isSettled } from "./job-state.ts";
import type { JobState } from "./job-state.ts";
import type { KillSignal } from "./daemon-protocol.ts";

type RetireReason = "reap" | "grace" | "stop";

type WorkerPhase =
  | { kind: "spawning" }
  | { kind: "running" }
  | { kind: "upgrading" }
  | { kind: "retiring"; reason: RetireReason }
  | { kind: "retired"; outcome: string };

function describePhase(phase: WorkerPhase): string {
  if (phase.kind === "retiring") return "retiring:" + phase.reason;
  if (phase.kind === "retired") return "retired:" + phase.outcome;
  return phase.kind;
}

/** Z fazy wycofanej nie ma wyjścia, a wycofywanie jest możliwe z każdej fazy żywej. */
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

function isKillingPhase(phase: WorkerPhase): boolean {
  return phase.kind === "retiring" && phase.reason === "reap";
}

function isRetiringPhase(phase: WorkerPhase): boolean {
  return phase.kind === "retiring" && phase.reason === "grace";
}

function isDetachedPhase(phase: WorkerPhase): boolean {
  return phase.kind === "retiring" && phase.reason === "stop";
}

function isBootingWorker(phase: WorkerPhase, hasOutcome: boolean, workerReady: boolean): boolean {
  return !hasOutcome && (phase.kind === "upgrading" || !workerReady);
}

function isTransitioningWorker(phase: WorkerPhase, hasTerminal: boolean, pid: number): boolean {
  return phase.kind !== "running" || !hasTerminal || pid === 0;
}

type KillDelivery = "cleanup-unverified" | "terminal" | "process-group" | "none";

interface KillPlan {
  outcome: "failed" | "killed";
  handoff: boolean;
  nextPhase: WorkerPhase;
  delivery: KillDelivery;
  signal: KillSignal;
  settleNow: boolean;
}

interface KillFacts {
  phase: WorkerPhase;
  unverified: boolean;
  hasTerminal: boolean;
  pid: number;
  pidRecycled: boolean;
  handoffLatched: boolean;
}

/**
 * Sygnał trafia do pseudoterminala, a bez niego do grupy procesów, o ile identyfikator procesu nie
 * został przejęty przez inny proces. Proces niezweryfikowany najpierw sprząta gniazdo.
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

type StopPlan = { settle: string } | { nextPhase: WorkerPhase } | { nothing: true };

/** Proces łagodnie wycofywany jest rozliczany jako `done`, a żywy przechodzi do wycofywania. */
function planStop(phase: WorkerPhase, killOutcome: string): StopPlan {
  if (isKillingPhase(phase)) return { settle: killOutcome };
  if (isRetiringPhase(phase)) return { settle: "done" };
  if (phase.kind !== "retired") return { nextPhase: { kind: "retiring", reason: "stop" } };
  return { nothing: true };
}

/** Po okresie łaski proces nadal aktualizowany lub wycofywany bez wyniku dostaje SIGTERM. */
function needsSigtermAfterGrace(phase: WorkerPhase, hasOutcome: boolean): boolean {
  return (phase.kind === "upgrading" || isRetiringPhase(phase)) && !hasOutcome;
}

const NON_BLOCKING_KINDS: readonly string[] = [
  "local_bash",
  "in_process_teammate",
  "dream",
  "auto_mode_scan",
  "local_memory_import",
  "post_turn_memory",
];

const ARTIFACT_WATCH = "artifact_watch";

/** Obserwacje artefaktów, które można opróżnić, nie liczą się jako praca w toku. */
function hasInFlightWork(job: JobState): boolean {
  const drainable = job.inFlight?.drainableMonitors ?? 0;
  const kinds = (job.inFlight?.kinds ?? []).filter((kind) => kind !== ARTIFACT_WATCH || !drainable);
  const onlyNonBlocking =
    isSettled(job) && kinds.length > 0 && kinds.every((kind) => NON_BLOCKING_KINDS.includes(kind));
  const remaining = (job.inFlight?.tasks ?? 0) - drainable;
  const queued = (job.inFlight?.queued ?? 0) > 0;
  return queued || (remaining > 0 && !onlyNonBlocking) || kinds.includes(SESSION_CRON);
}

type StaleRefusal =
  | "not-stale"
  | "in-progress"
  | "no-state"
  | "attached"
  | "busy"
  | "settled"
  | "inflight";

type StaleTrigger = "sweep" | "attach";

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

interface StaleWindows {
  recentInputMs: number;
  adoptBusyMs: number;
}

/** Świeże wejście blokuje ponowne uruchomienie, chyba że próbę wywołało dołączenie. */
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

interface StaleAfterRead {
  readStartedAt: number;
  job: JobState | null;
  pinned: boolean;
  parkedIdleFork: boolean;
}

/**
 * Rozliczone zadanie bez przypięcia odpada przy przeglądzie okresowym. Nierozliczone musi być
 * bezczynne albo być zaparkowaną kopią sesji.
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

type ReplyStep = "rendezvous" | "terminal-paste" | "terminal-raw" | "refuse";

interface ReplyFacts {
  hasState: boolean;
  blocked: boolean;
  nextTurn: boolean;
  exec: boolean;
  hasTerminal: boolean;
}

/**
 * Odpowiedź jest przekazywana najpierw kanałem rendezvous. Jeśli on zawiedzie, następna tura i sesja
 * zablokowana kończą się odmową, a pozostałe odpowiedzi trafiają do pseudoterminala.
 */
function replySteps(facts: ReplyFacts): ReplyStep[] {
  const steps: ReplyStep[] = [];
  if (!facts.hasState || facts.blocked || facts.nextTurn) steps.push("rendezvous");
  if (facts.nextTurn || (facts.blocked && !facts.exec)) return [...steps, "refuse"];
  if (!facts.hasTerminal) return [...steps, "rendezvous"];
  return [...steps, facts.exec ? "terminal-raw" : "terminal-paste"];
}

function queueOnlyRefusal(
  tokenRejected: boolean,
  hasClient: boolean,
  sent: boolean,
): string | undefined {
  if (tokenRejected) return "the worker rejected the rendezvous token";
  if (!hasClient) return "no rendezvous client";
  return sent ? undefined : "the rendezvous is not connected";
}

/** Sesja dostaje tekst jako wklejenie w nawiasach, a polecenie tekst bez opakowania. */
function terminalPayload(text: string, exec: boolean): string {
  return exec ? text : "\x1B[200~" + text + "\x1B[201~";
}

const SESSION_HOST_DIED = "terminal host process died — press Enter to restart";

const COMMAND_HOST_DIED =
  "terminal host process died — its output is gone; the command was not run again";

function hostCheckApplies(
  pid: number,
  hasOutcome: boolean,
  killing: boolean,
  hasTerminal: boolean,
): boolean {
  return pid !== 0 && !hasOutcome && !killing && hasTerminal;
}

function hostDeathDetail(exec: boolean): string {
  return exec ? COMMAND_HOST_DIED : SESSION_HOST_DIED;
}

export {
  ARTIFACT_WATCH,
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
