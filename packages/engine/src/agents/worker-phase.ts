// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/worker-phase.ts
// Responsibility:   moduł opisuje fazy życia procesu roboczego oraz rozstrzygnięcia jego uchwytu: kończenie procesu, zatrzymanie, ponowne uruchomienie przestarzałej wersji, wybór drogi przekazania odpowiedzi oraz reakcję na zakończenie procesu pseudoterminala. Dozwolone przejścia między fazami zebrane są w jednym miejscu.
// Dependencies:     rodzaj pracy w toku i ocena rozliczenia z modułu agents/job-state; typ sygnału zakończenia z modułu agents/daemon-protocol.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { SESSION_CRON, isSettled } from "./job-state.ts";
import type { JobState } from "./job-state.ts";
import type { KillSignal } from "./daemon-protocol.ts";

/** To przyczyna wycofania procesu roboczego: zbiórka, okres łaski albo zatrzymanie. */
type RetireReason = "reap" | "grace" | "stop";

/** To faza życia procesu roboczego: uruchamianie, praca, aktualizacja, wycofywanie albo wycofanie. */
type WorkerPhase =
  | { kind: "spawning" }
  | { kind: "running" }
  | { kind: "upgrading" }
  | { kind: "retiring"; reason: RetireReason }
  | { kind: "retired"; outcome: string };

/**
 * Buduje tekstowy opis fazy procesu roboczego.
 *
 * @param phase Faza procesu roboczego.
 * @returns Tekstowy opis fazy.
 */
function describePhase(phase: WorkerPhase): string {
  if (phase.kind === "retiring") return "retiring:" + phase.reason;
  if (phase.kind === "retired") return "retired:" + phase.outcome;
  return phase.kind;
}

/**
 * Ustala, czy przejście między fazami procesu roboczego jest dozwolone. Z fazy wycofanej nie ma
 * wyjścia, a wycofywanie jest możliwe z każdej fazy żywej.
 *
 * @param from Faza wyjściowa.
 * @param to Faza docelowa.
 * @returns Wartość prawdziwa, gdy przejście jest dozwolone; w przeciwnym razie wartość fałszywa.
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

/**
 * Ustala, czy faza oznacza wycofywanie przez zbiórkę procesu.
 *
 * @param phase Faza procesu roboczego.
 * @returns Wartość prawdziwa, gdy faza jest wycofywaniem przez zbiórkę; w przeciwnym razie fałszywa.
 */
function isKillingPhase(phase: WorkerPhase): boolean {
  return phase.kind === "retiring" && phase.reason === "reap";
}

/**
 * Ustala, czy faza oznacza wycofywanie w okresie łaski.
 *
 * @param phase Faza procesu roboczego.
 * @returns Wartość prawdziwa, gdy faza jest wycofywaniem w okresie łaski; w przeciwnym razie fałszywa.
 */
function isRetiringPhase(phase: WorkerPhase): boolean {
  return phase.kind === "retiring" && phase.reason === "grace";
}

/**
 * Ustala, czy faza oznacza wycofywanie przez zatrzymanie.
 *
 * @param phase Faza procesu roboczego.
 * @returns Wartość prawdziwa, gdy faza jest wycofywaniem przez zatrzymanie; w przeciwnym razie fałszywa.
 */
function isDetachedPhase(phase: WorkerPhase): boolean {
  return phase.kind === "retiring" && phase.reason === "stop";
}

/**
 * Ustala, czy proces roboczy jest w trakcie rozruchu.
 *
 * @param phase Faza procesu roboczego.
 * @param hasOutcome Znacznik, czy proces ma już wynik.
 * @param workerReady Znacznik gotowości procesu roboczego.
 * @returns Wartość prawdziwa, gdy proces jest w trakcie rozruchu; w przeciwnym razie fałszywa.
 */
function isBootingWorker(phase: WorkerPhase, hasOutcome: boolean, workerReady: boolean): boolean {
  return !hasOutcome && (phase.kind === "upgrading" || !workerReady);
}

/**
 * Ustala, czy proces roboczy jest w stanie przejściowym.
 *
 * @param phase Faza procesu roboczego.
 * @param hasTerminal Znacznik, czy proces ma podłączony pseudoterminal.
 * @param pid Identyfikator procesu.
 * @returns Wartość prawdziwa, gdy proces jest w stanie przejściowym; w przeciwnym razie fałszywa.
 */
function isTransitioningWorker(phase: WorkerPhase, hasTerminal: boolean, pid: number): boolean {
  return phase.kind !== "running" || !hasTerminal || pid === 0;
}

/** To sposób dostarczenia sygnału zakończenia: oczyszczenie niezweryfikowanego, pseudoterminal, grupa procesów albo brak. */
type KillDelivery = "cleanup-unverified" | "terminal" | "process-group" | "none";

/** To plan zakończenia procesu: rezultat, przekazanie, następna faza, sposób dostarczenia, sygnał oraz znacznik natychmiastowego rozliczenia. */
interface KillPlan {
  outcome: "failed" | "killed";
  handoff: boolean;
  nextPhase: WorkerPhase;
  delivery: KillDelivery;
  signal: KillSignal;
  settleNow: boolean;
}

/** To fakty potrzebne do zaplanowania zakończenia procesu: faza, weryfikacja, pseudoterminal, identyfikator procesu oraz znaczniki. */
interface KillFacts {
  phase: WorkerPhase;
  unverified: boolean;
  hasTerminal: boolean;
  pid: number;
  pidRecycled: boolean;
  handoffLatched: boolean;
}

/**
 * Planuje zakończenie procesu roboczego. Sygnał trafia do pseudoterminala, a w jego braku do grupy
 * procesów, o ile identyfikator procesu nie został przejęty przez inny proces; proces niezweryfikowany
 * najpierw oczyszcza gniazdo.
 *
 * @param facts Fakty potrzebne do zaplanowania zakończenia.
 * @param signal Sygnał zakończenia; domyślnie sygnał zakończenia łagodnego.
 * @param reason Powód zakończenia wpływający na rezultat i przekazanie.
 * @returns Plan zakończenia procesu albo wartość undefined, gdy proces jest już wycofany.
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

/** To plan zatrzymania procesu: rozliczenie z rezultatem, przejście do następnej fazy albo brak czynności. */
type StopPlan = { settle: string } | { nextPhase: WorkerPhase } | { nothing: true };

/**
 * Planuje zatrzymanie procesu roboczego. Proces łagodnie wycofywany jest rozliczany jako zakończony,
 * a proces żywy przechodzi do wycofywania.
 *
 * @param phase Faza procesu roboczego.
 * @param killOutcome Rezultat stosowany przy wycofywaniu przez zbiórkę.
 * @returns Plan zatrzymania procesu.
 */
function planStop(phase: WorkerPhase, killOutcome: string): StopPlan {
  if (isKillingPhase(phase)) return { settle: killOutcome };
  if (isRetiringPhase(phase)) return { settle: "done" };
  if (phase.kind !== "retired") return { nextPhase: { kind: "retiring", reason: "stop" } };
  return { nothing: true };
}

/**
 * Ustala, czy po okresie łaski procesowi należy wysłać sygnał zakończenia łagodnego. Dotyczy procesu
 * nadal aktualizowanego lub wycofywanego, który nie ma jeszcze wyniku.
 *
 * @param phase Faza procesu roboczego.
 * @param hasOutcome Znacznik, czy proces ma już wynik.
 * @returns Wartość prawdziwa, gdy należy wysłać sygnał zakończenia łagodnego; w przeciwnym razie fałszywa.
 */
function needsSigtermAfterGrace(phase: WorkerPhase, hasOutcome: boolean): boolean {
  return (phase.kind === "upgrading" || isRetiringPhase(phase)) && !hasOutcome;
}

/** Rodzaje pracy w toku, które nie blokują rozliczenia zadania. */
const NON_BLOCKING_KINDS: readonly string[] = [
  "local_bash",
  "in_process_teammate",
  "dream",
  "auto_mode_scan",
  "local_memory_import",
  "post_turn_memory",
];

/** To rodzaj pracy w toku oznaczający obserwację artefaktów. */
const ARTIFACT_WATCH = "artifact_watch";

/**
 * Ustala, czy zadanie ma pracę w toku. Obserwacje artefaktów, które można opróżnić, nie liczą się
 * jako praca w toku.
 *
 * @param job Stan zadania.
 * @returns Wartość prawdziwa, gdy zadanie ma pracę w toku; w przeciwnym razie wartość fałszywa.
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

/** To przyczyna odmowy ponownego uruchomienia przestarzałego procesu roboczego. */
type StaleRefusal =
  | "not-stale"
  | "in-progress"
  | "no-state"
  | "attached"
  | "busy"
  | "settled"
  | "inflight";

/** To wyzwalacz ponownego uruchomienia przestarzałego procesu: przegląd okresowy albo dołączenie. */
type StaleTrigger = "sweep" | "attach";

/** To fakty oceny przestarzałości procesu roboczego wykorzystywane przy ocenie ponownego uruchomienia. */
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

/** To okna czasowe oceny przestarzałości: okres świeżego wejścia oraz okres zajętości po przejęciu. */
interface StaleWindows {
  recentInputMs: number;
  adoptBusyMs: number;
}

/**
 * Wykonuje wstępną ocenę przestarzałości procesu przed odczytem stanu. Świeże wejście blokuje ponowne
 * uruchomienie, o ile próby nie wywołało dołączenie.
 *
 * @param facts Fakty oceny przestarzałości.
 * @param trigger Wyzwalacz ponownego uruchomienia.
 * @param windows Okna czasowe oceny przestarzałości.
 * @returns Przyczyna odmowy albo wartość undefined, gdy wstępna ocena nie wyklucza ponownego uruchomienia.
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

/** To dane odczytane przy ocenie przestarzałości: chwila rozpoczęcia odczytu, stan zadania, przypięcie oraz zaparkowana kopia sesji. */
interface StaleAfterRead {
  readStartedAt: number;
  job: JobState | null;
  pinned: boolean;
  parkedIdleFork: boolean;
}

/**
 * Ocenia przestarzałość procesu po odczycie stanu zadania. Rozliczone zadanie bez przypięcia odpada
 * przy przeglądzie okresowym, a zadanie nierozliczone musi być bezczynne albo stanowić zaparkowaną
 * kopię sesji.
 *
 * @param facts Fakty oceny przestarzałości.
 * @param read Dane odczytane przy ocenie.
 * @param trigger Wyzwalacz ponownego uruchomienia.
 * @param windows Okna czasowe oceny przestarzałości.
 * @returns Przyczyna odmowy albo wartość undefined, gdy ocena nie wyklucza ponownego uruchomienia.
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

/** To krok przekazania odpowiedzi: kanał spotkaniowy, wklejenie do pseudoterminala, zapis surowy albo odmowa. */
type ReplyStep = "rendezvous" | "terminal-paste" | "terminal-raw" | "refuse";

/** To fakty wyboru drogi przekazania odpowiedzi: obecność stanu, blokada, następna tura, tryb polecenia oraz pseudoterminal. */
interface ReplyFacts {
  hasState: boolean;
  blocked: boolean;
  nextTurn: boolean;
  exec: boolean;
  hasTerminal: boolean;
}

/**
 * Ustala kroki przekazania odpowiedzi. Odpowiedź przekazywana jest najpierw kanałem spotkaniowym;
 * gdy on zawiedzie, następna tura oraz sesja zablokowana kończą się odmową, a pozostałe odpowiedzi
 * trafiają do pseudoterminala.
 *
 * @param facts Fakty wyboru drogi przekazania odpowiedzi.
 * @returns Uporządkowana lista kroków przekazania odpowiedzi.
 */
function replySteps(facts: ReplyFacts): ReplyStep[] {
  const steps: ReplyStep[] = [];
  if (!facts.hasState || facts.blocked || facts.nextTurn) steps.push("rendezvous");
  if (facts.nextTurn || (facts.blocked && !facts.exec)) return [...steps, "refuse"];
  if (!facts.hasTerminal) return [...steps, "rendezvous"];
  return [...steps, facts.exec ? "terminal-raw" : "terminal-paste"];
}

/**
 * Ustala powód odmowy przekazania odpowiedzi wyłącznie kanałem spotkaniowym.
 *
 * @param tokenRejected Znacznik odrzucenia klucza kanału spotkaniowego.
 * @param hasClient Znacznik obecności klienta kanału spotkaniowego.
 * @param sent Znacznik wysłania odpowiedzi.
 * @returns Powód odmowy albo wartość undefined, gdy odpowiedź została przekazana.
 */
function queueOnlyRefusal(
  tokenRejected: boolean,
  hasClient: boolean,
  sent: boolean,
): string | undefined {
  if (tokenRejected) return "the worker rejected the rendezvous token";
  if (!hasClient) return "no rendezvous client";
  return sent ? undefined : "the rendezvous is not connected";
}

/**
 * Buduje ładunek przekazywany do pseudoterminala. Sesja otrzymuje tekst jako wklejenie w nawiasach,
 * a polecenie tekst bez opakowania.
 *
 * @param text Tekst odpowiedzi.
 * @param exec Znacznik trybu polecenia.
 * @returns Ładunek przekazywany do pseudoterminala.
 */
function terminalPayload(text: string, exec: boolean): string {
  return exec ? text : "\x1B[200~" + text + "\x1B[201~";
}

const SESSION_HOST_DIED = "terminal host process died — press Enter to restart";

const COMMAND_HOST_DIED =
  "terminal host process died — its output is gone; the command was not run again";

/**
 * Ustala, czy stosuje się kontrola żywotności procesu hosta pseudoterminala.
 *
 * @param pid Identyfikator procesu.
 * @param hasOutcome Znacznik, czy proces ma już wynik.
 * @param killing Znacznik, czy proces jest właśnie kończony.
 * @param hasTerminal Znacznik, czy proces ma podłączony pseudoterminal.
 * @returns Wartość prawdziwa, gdy kontrola żywotności hosta się stosuje; w przeciwnym razie fałszywa.
 */
function hostCheckApplies(
  pid: number,
  hasOutcome: boolean,
  killing: boolean,
  hasTerminal: boolean,
): boolean {
  return pid !== 0 && !hasOutcome && !killing && hasTerminal;
}

/**
 * Zwraca szczegół stanu opisujący śmierć procesu hosta pseudoterminala.
 *
 * @param exec Znacznik trybu polecenia.
 * @returns Szczegół stanu właściwy dla sesji albo polecenia.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
