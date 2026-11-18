// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł decyzji o wycofaniu workera. Odpowiada za ocenę, czy nadzorca może łagodnie wycofać worker:
// kolejność odmów przed odczytem i po odczycie stanu zadania, rozpoznanie pustej bezczynnej sesji,
// zaparkowanego forka i porzuconej przestarzałej wersji oraz za nazwę przyczyny wycofania.

import { AWAITING_PROMPT, SESSION_CRON, isSettled } from "./job-state.ts";
import type { JobState } from "./job-state.ts";
import { NON_BLOCKING_KINDS } from "./worker-phase.ts";

// --- Wynik decyzji ---
/** Powód odmowy wycofania workera. */
type RetireRefusal =
  | "in-progress"
  | "no-state"
  | "attached"
  | "host-managed"
  | "pinned"
  | "recent-adopt"
  | "recent-input"
  | "empty-idle-grace"
  | "not-settled"
  | "inflight"
  | "session-cron"
  | "routine"
  | "grace";

/** Przyczyna wycofania workera zapisywana przy zdarzeniu wycofania. */
type RetireCause = "stale-spare" | "empty-idle" | "abandoned-stale" | "settled" | "idle-prompt";

/** Decyzja o wycofaniu: odmowa z powodem albo zgoda z przyczyną i czasem bezczynności. */
type RetireDecision =
  | { retired: false; reason: RetireRefusal }
  | { retired: true; cause: RetireCause; idleMs: number; deleteJobDirectory?: true };

/** Tworzy odmowę wycofania z podanym powodem. */
function refuse(reason: RetireRefusal): RetireDecision {
  return { retired: false, reason };
}

// --- Fakty o workerze ---
/** Fakty o workerze sprawdzane przy wycofaniu, znane bez odczytu stanu zadania. */
interface RetireFacts {
  transitioning: boolean;
  hasOutcome: boolean;
  attachers: number;
  hostManaged: boolean;
  pinned: boolean;
  adoptedAt: number | undefined;
  lastInputAt: number | undefined;
  now: number;
}

/** Progi czasowe wycofania: bezczynność, most, okno po adopcji, pusta sesja i martwa epoka. */
interface RetireWindows {
  idleMs: number;
  bridgedMs: number;
  adoptBusyMs: number;
  emptyIdleGraceMs: number;
  deadEpochMs: number;
}

/** Zwraca, czy od ostatniego wejścia minęło mniej niż próg bezczynności. */
function hasRecentInput(facts: RetireFacts, idleMs: number): boolean {
  return facts.lastInputAt !== undefined && facts.now - facts.lastInputAt < idleMs;
}

/**
 * Sprawdza worker przed odczytem stanu, w kolejności pierwowzoru. Zwraca odmowę albo `undefined`,
 * gdy można czytać stan zadania.
 */
function retirePrecheck(facts: RetireFacts, windows: RetireWindows): RetireDecision | undefined {
  if (facts.transitioning) return refuse("in-progress");
  if (facts.hasOutcome) return refuse("no-state");
  if (facts.attachers > 0) return refuse("attached");
  if (facts.hostManaged) return refuse("host-managed");
  if (facts.pinned) return refuse("pinned");
  const sinceAdopt = facts.adoptedAt === undefined ? undefined : facts.now - facts.adoptedAt;
  if (sinceAdopt !== undefined && sinceAdopt < windows.adoptBusyMs) return refuse("recent-adopt");
  if (hasRecentInput(facts, windows.idleMs)) return refuse("recent-input");
  return undefined;
}

// --- Zaparkowany fork ---
/**
 * Zwraca, czy zadanie jest zaparkowanym bezczynnym forkiem: pracuje, jest zablokowane, czeka na
 * pierwszy prompt i pochodzi z sesji interaktywnej. Wymaga wersji workera znającej parkowanie albo
 * zapisanej liczby obserwacji dających się opróżnić.
 */
function isParkedIdleFork(job: JobState, versionKnowsParking: boolean): boolean {
  const known = versionKnowsParking || job.inFlight?.drainableMonitors !== undefined;
  return (
    known &&
    job.state === "working" &&
    job.tempo === "blocked" &&
    job.needs === AWAITING_PROMPT &&
    job.interactiveLineage === true
  );
}

// --- Decyzja po odczycie stanu ---
/** Fakty ustalone po odczycie stanu zadania i z samego zlecenia workera. */
interface RetireRead {
  job: JobState | null;
  source: string;
  createdAt: number;
  exec: boolean;
  staleEligible: boolean;
  versionKnowsParking: boolean;
  keepEmptySessions: boolean;
  shedMonitoringOnly: boolean;
}

/** Zwraca czas z napisu daty w milisekundach; błędny napis daje wartość nieliczbową. */
function parseTime(text: string | undefined): number {
  return text === undefined ? Number.NaN : Date.parse(text);
}

/** Decyzja dla workera bez stanu zadania: stary worker zapasowy odchodzi, pozostałe czekają. */
function retireWithoutState(facts: RetireFacts, read: RetireRead, idleMs: number): RetireDecision {
  const age = facts.now - read.createdAt;
  if (read.source === "spare" && age > idleMs) {
    return { retired: true, cause: "stale-spare", idleMs: age };
  }
  return refuse("no-state");
}

/** Zwraca, czy zadanie jest pustą sesją w tle, której nikt jeszcze nie użył. */
function isEmptyIdleSession(job: JobState, read: RetireRead): boolean {
  return (
    read.source !== "shell" &&
    !read.keepEmptySessions &&
    !job.name &&
    !job.intent &&
    !job.worktreePath &&
    job.template === "bg" &&
    job.state === "working" &&
    job.tempo === "blocked" &&
    !((job.inFlight?.tasks ?? 0) > 0)
  );
}

/** Decyzja dla pustej sesji: w okresie łaski czeka, potem odchodzi razem z katalogiem zadania. */
function retireEmptySession(job: JobState, now: number, graceMs: number): RetireDecision {
  const created = parseTime(job.createdAt);
  const updated = parseTime(job.updatedAt);
  const idleMs = now - (updated > created ? updated : created);
  if (idleMs < graceMs) return refuse("empty-idle-grace");
  return { retired: true, cause: "empty-idle", idleMs, deleteJobDirectory: true };
}

/** Zwraca, czy zadanie uznaje się za rozliczone albo bezczynne na potrzeby wycofania. */
function isRetirable(job: JobState, read: RetireRead): boolean {
  if (isSettled(job)) return true;
  if (read.exec) return false;
  const blockedIdle = job.state === "blocked" && job.tempo === "blocked";
  return job.tempo === "idle" || blockedIdle || isParkedIdleFork(job, read.versionKnowsParking);
}

/**
 * Zwraca, czy zadanie jest porzucone przez przestarzałą wersję workera: wersja kwalifikuje się do
 * wymiany, zadanie nie pracuje, nie czeka na użytkownika z własną potrzebą, nie jest rutyną, nie ma
 * pracy w toku ani harmonogramu sesji, a ostatnia zmiana jest starsza niż martwa epoka.
 */
function isAbandonedStale(job: JobState, read: RetireRead, now: number, epochMs: number): boolean {
  const waitsOnUser =
    job.tempo === "blocked" &&
    job.state !== "blocked" &&
    job.needs !== undefined &&
    job.needs !== AWAITING_PROMPT;
  const remaining = (job.inFlight?.tasks ?? 0) - (job.inFlight?.drainableMonitors ?? 0);
  return (
    read.staleEligible &&
    !read.exec &&
    job.tempo !== "active" &&
    !waitsOnUser &&
    !job.routine &&
    remaining === 0 &&
    (job.inFlight?.queued ?? 0) === 0 &&
    !(job.inFlight?.kinds ?? []).includes(SESSION_CRON) &&
    parseTime(job.updatedAt) < now - epochMs
  );
}

/** Praca w toku policzona na potrzeby wycofania: opróżnione obserwacje i pozostałe rodzaje. */
interface InFlightView {
  drained: number;
  kinds: string[];
}

/** Liczy pracę w toku: obserwacje opróżnia przy zrzucaniu monitorów albo porzuconej wersji. */
function inFlightView(job: JobState, read: RetireRead, abandoned: boolean): InFlightView {
  const shed = read.shedMonitoringOnly || abandoned;
  const drained = shed ? (job.inFlight?.drainableMonitors ?? 0) : 0;
  const all = job.inFlight?.kinds ?? [];
  return { drained, kinds: all.filter((kind) => kind !== "artifact_watch" || drained === 0) };
}

/**
 * Zwraca odmowę wynikającą z pracy w toku: kolejka albo zadania inne niż niewstrzymujące, potem
 * harmonogram sesji, potem rutyna. Brak liczników liczy się jak praca w toku, o ile zadanie nie
 * jest porzucone przez wersję bez rodowodu interaktywnego.
 */
function inFlightRefusal(
  job: JobState,
  read: RetireRead,
  view: InFlightView,
  abandoned: boolean,
): RetireRefusal | undefined {
  const kinds = view.kinds;
  const detritusOnly =
    isSettled(job) && kinds.length > 0 && kinds.every((kind) => NON_BLOCKING_KINDS.includes(kind));
  const lineage = job.interactiveLineage === true && read.versionKnowsParking;
  const fallback = abandoned && !lineage ? 0 : 1;
  const queued = job.inFlight?.queued ?? fallback;
  const tasks = (job.inFlight?.tasks ?? fallback) - view.drained;
  if (queued > 0 || (tasks > 0 && !detritusOnly)) return "inflight";
  if (kinds.includes(SESSION_CRON)) return "session-cron";
  return job.routine ? "routine" : undefined;
}

/** Nazywa przyczynę wycofania: porzucona wersja, rozliczone zadanie albo bezczynny prompt. */
function retireCause(
  job: JobState,
  read: RetireRead,
  view: InFlightView,
  retirable: boolean,
): RetireCause {
  const counted = job.inFlight?.tasks !== undefined && job.inFlight.queued !== undefined;
  const leftovers = !read.shedMonitoringOnly && view.drained > 0;
  if (!retirable || !counted || leftovers) return "abandoned-stale";
  return isSettled(job) ? "settled" : "idle-prompt";
}

/**
 * Ocenia zadanie ze stanem: odmawia, gdy nie jest rozliczone, ma pracę w toku, harmonogram sesji,
 * rutynę albo nie minął okres łaski; w przeciwnym razie zwraca przyczynę wycofania.
 */
function retireWithState(
  job: JobState,
  read: RetireRead,
  now: number,
  windows: RetireWindows,
): RetireDecision {
  const retirable = isRetirable(job, read);
  const abandoned = isAbandonedStale(job, read, now, windows.deadEpochMs);
  if (!retirable && !abandoned) return refuse("not-settled");
  const view = inFlightView(job, read, abandoned);
  const refusal = inFlightRefusal(job, read, view, abandoned);
  if (refusal) return refuse(refusal);
  const bridged = Math.max(windows.idleMs, windows.bridgedMs);
  const graceMs = job.bridgeSessionId ? bridged : windows.idleMs;
  const idleMs = job.updatedAt ? now - parseTime(job.updatedAt) : 0;
  if (!idleMs || idleMs < graceMs) return refuse("grace");
  return { retired: true, cause: retireCause(job, read, view, retirable), idleMs };
}

/**
 * Ocenia worker po odczycie stanu, w kolejności pierwowzoru: zmiana w toku, świeże wejście, brak
 * stanu, pusta bezczynna sesja, a na końcu ocena zadania ze stanem.
 */
function retireAfterRead(
  facts: RetireFacts,
  read: RetireRead,
  windows: RetireWindows,
): RetireDecision {
  if (facts.transitioning || facts.attachers > 0) return refuse("in-progress");
  if (hasRecentInput(facts, windows.idleMs)) return refuse("recent-input");
  const job = read.job;
  if (!job) return retireWithoutState(facts, read, windows.idleMs);
  if (isEmptyIdleSession(job, read)) {
    return retireEmptySession(job, facts.now, windows.emptyIdleGraceMs);
  }
  return retireWithState(job, read, facts.now, windows);
}

export { retirePrecheck, retireAfterRead, isParkedIdleFork };
export type {
  RetireRefusal,
  RetireCause,
  RetireDecision,
  RetireFacts,
  RetireWindows,
  RetireRead,
};
