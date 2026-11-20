// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Uruchamianie i ponowne uruchamianie procesu roboczego. Moduł buduje argumenty uruchomienia,
// przygotowuje zlecenie do zapisu w rejestrze, rozpoznaje błędy uruchomienia i decyduje, czy po
// awarii proces ma wystartować ponownie. Komunikaty trafiają do strumienia pseudoterminala.

import { SESSION_CRON, isSettled, outcomeOf } from "./job-state.ts";
import type { JobState } from "./job-state.ts";
import { RESUME_SESSION_LIVE_ELSEWHERE, SESSION_LIVE_ELSEWHERE_DETAIL } from "./daemon-protocol.ts";
import type { Dispatch } from "./daemon-protocol.ts";
import { hasInFlightWork } from "./worker-phase.ts";

const PLACEMENT_FLAGS: readonly string[] = ["--environment", "--pool"];

/** Argumenty po `--` należą do uruchamianego polecenia, więc są przekazywane bez zmian. */
function stripPlacementFlags(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--") return [...kept, ...args.slice(index)];
    if (PLACEMENT_FLAGS.some((flag) => arg.startsWith(flag + "="))) continue;
    if (PLACEMENT_FLAGS.includes(arg)) {
      const next = args[index + 1];
      if (next !== undefined && !next.startsWith("-")) index++;
      continue;
    }
    kept.push(arg);
  }
  return kept;
}

interface ResumePlan {
  attempt: number;
  hasMessages: boolean;
  sessionId: string;
  transcriptPath: string | undefined;
  respawnFlags: readonly string[];
  /** Proces trzymający blokadę `session.lock` sesji z transkryptem, gdy żyje. */
  holderPid?: number;
}

interface ResumeConflict {
  errorCode: typeof RESUME_SESSION_LIVE_ELSEWHERE;
  error: string;
  holderPid: number;
}

/** Kolejna próba z zapisanym transkryptem wznawia rozmowę, a bez transkryptu zaczyna ją od nowa. */
function buildWorkerArgs(dispatch: Dispatch, plan: ResumePlan): string[] {
  const launch = dispatch.launch;
  if (launch.mode === "exec") return [...launch.args];
  const respawn = stripPlacementFlags(plan.respawnFlags);
  if (plan.attempt > 1 && plan.hasMessages) {
    return ["--resume", plan.transcriptPath ?? plan.sessionId, ...respawn];
  }
  if (plan.attempt > 1 && plan.sessionId !== dispatch.sessionId) {
    return ["--session-id", plan.sessionId, ...respawn];
  }
  if (launch.mode === "resume") {
    const fork = launch.fork ? ["--session-id", dispatch.sessionId, "--fork-session"] : [];
    const target = launch.transcriptPath ?? launch.sessionId;
    return [...fork, "--resume", target, ...stripPlacementFlags(launch.flagArgs)];
  }
  return stripPlacementFlags(launch.args);
}

/**
 * Ponowne uruchomienie wznawiające transkrypt sesji otwartej w żywym procesie jest odmawiane, bo
 * Code CLI nie wznawia sesji z cudzą blokadą; kolejność warunków jest zgodna z pierwowzorem.
 */
function resumeConflict(dispatch: Dispatch, plan: ResumePlan): ResumeConflict | undefined {
  if (dispatch.launch.mode === "exec" || plan.attempt <= 1 || !plan.hasMessages) return undefined;
  if (plan.holderPid === undefined) return undefined;
  return { errorCode: RESUME_SESSION_LIVE_ELSEWHERE, error: SESSION_LIVE_ELSEWHERE_DETAIL, holderPid: plan.holderPid };
}

/** Pierwsza próba opiera się na deklaracji zlecenia, a kolejne na obecności flagi wznowienia. */
function bootsViaResume(dispatch: Dispatch, plan: ResumePlan, args: readonly string[]): boolean {
  const launch = dispatch.launch;
  const resumes = args.includes("--resume");
  if (launch.mode === "exec") return resumes;
  const sameSession = !plan.hasMessages && plan.sessionId === dispatch.sessionId;
  if (plan.attempt === 1 || sameSession) return launch.restoresTranscript ?? resumes;
  return resumes;
}

function declaredResume(dispatch: Dispatch): boolean {
  const launch = dispatch.launch;
  if (launch.mode === "exec") return false;
  return launch.restoresTranscript ?? launch.mode === "resume";
}

const UNSAVED_DISPATCH_FIELDS: readonly string[] = [
  "reattachEnv",
  "attachStallRespawns",
  "gatewayRouted",
  "gatewayMarkUnreadable",
];

/** Do rejestru nie trafiają pola ulotne ani zmienne środowiska uznane za poufne. */
function cappedDispatch(
  dispatch: Dispatch,
  maxChars: number,
  secretNames: readonly string[],
): Dispatch {
  const text = JSON.stringify(dispatch, (key, value: unknown) => {
    const upper = key.toUpperCase();
    if (UNSAVED_DISPATCH_FIELDS.includes(key)) return undefined;
    if (secretNames.includes(upper === "PATH" ? key : upper)) return undefined;
    if (typeof value === "string" && value.length > maxChars) return value.slice(0, maxChars);
    return value;
  });
  return JSON.parse(text) as Dispatch;
}

function restartingSoonNotice(backoffMs: number): string {
  const seconds = backoffMs / 1000;
  return "restarting this session in " + seconds + " seconds — anything typed before then is lost";
}

const RESTARTING_NOW_NOTICE = "restarting this session now";

const NOT_RESTARTED_IDLE = "not restarted — this session was idle (the conversation is saved)";

const NOT_RESTARTED_STOPPED =
  "not restarted — this session was stopped (the conversation is saved)";

const NOT_RESTARTED_NO_TRANSCRIPT =
  "not restarted — this session has no saved conversation to resume";

const EXTERNAL_STOP_DETAIL = "stopped by an external signal";

const HELD_ON_SIGN_IN_DETAIL =
  "crashed and not restarted, because a restart could change its profile. To continue it, run " +
  "danaco-code --resume as you started it: same launcher, or same profile";

const TERMINAL_UNAVAILABLE_DETAIL = "Bun.Terminal unavailable (running under Node?)";

function crashedAgainNotice(restarts: number): string {
  return (
    "not restarted — this session crashed again after " +
    restarts +
    " restarts (the conversation is saved)"
  );
}

function cwdGoneDetail(cwd: string): string {
  return "working directory no longer exists or is not accessible: " + cwd;
}

function dimNotice(text: string): string {
  return "\r\n\u001b[2m[" + text + "]\u001b[0m\r\n";
}

interface SpawnFailure {
  code: string | undefined;
  message: string;
  launcher: string | undefined;
  exec: boolean;
  command: string;
  cwdExists: boolean;
  binaryGone: boolean;
}

type SpawnFailureAction =
  | { kind: "cwd-gone" }
  | { kind: "crashed"; detail: string }
  | { kind: "respawn"; detail: string };

function missingFileDetail(failure: SpawnFailure): string {
  if (failure.launcher) {
    return (
      "launcher `" +
      failure.launcher +
      "` was deleted or moved (ENOENT) — fix DANACO_JOB_PROCESS_WRAPPER, " +
      "then run your command again"
    );
  }
  if (failure.exec) return failure.command + ": command not found";
  if (failure.binaryGone) {
    return (
      "daemon binary was deleted (upgrade in progress) — " +
      "run your command again to use the new version"
    );
  }
  return (
    "Couldn't start the session. Run `danaco-code daemon stop --any` (ends background " +
    "sessions), then run your command again. (" +
    failure.message +
    ")"
  );
}

/**
 * Brak pliku przy nieistniejącym katalogu roboczym oznacza, że katalog zniknął. Każdy błąd inny niż
 * brak plików i praw jest uznawany za przejściowy, a uruchomienie jest ponawiane.
 */
function classifySpawnFailure(failure: SpawnFailure): SpawnFailureAction {
  if (failure.code === "ENOENT") {
    if (!failure.cwdExists) return { kind: "cwd-gone" };
    return { kind: "crashed", detail: missingFileDetail(failure) };
  }
  const denied = failure.code === "EACCES" || failure.code === "EPERM";
  if (failure.launcher && denied) {
    const reason = " could not be executed (" + failure.code + ")";
    return { kind: "crashed", detail: "launcher `" + failure.launcher + "`" + reason };
  }
  return { kind: "respawn", detail: failure.message };
}

function outcomeFromDisk(job: Pick<JobState, "state">): "done" | "failed" | "killed" {
  const outcome = outcomeOf(job.state);
  if (outcome === "success") return "done";
  return outcome === "failure" ? "failed" : "killed";
}

type RestartNeed = "attached" | "session_cron" | "pinned";

interface RespawnGateFacts {
  probeOnly: boolean;
  revivalGuard: boolean;
  strictReadOk: boolean;
  job: JobState | null | undefined;
  lastExitOwnCrash: boolean;
  lastExitExternalStop: boolean;
  settledCrashRestart: boolean;
  heldOnGateway: boolean;
  heldOnSignIn: boolean;
  attachers: number;
  pinned: boolean;
  attempt: number;
  workerReady: boolean;
  crashFollowUp: string | undefined;
}

interface RespawnLimits {
  settledRestartLimit: number;
  probeMs: number;
  backoffMs: number;
}

type RespawnStep =
  | { kind: "none" }
  | { kind: "notice"; notice: string; probeAgainMs?: number }
  | { kind: "settle-on-disk"; notice: string; job: JobState; reason: string }
  | { kind: "settle"; outcome: string; state: string; detail: string; notice?: string }
  | { kind: "spawn"; notice?: string; settled?: { row: JobState; neededBy: RestartNeed } };

function settledOnDisk(job: JobState | null | undefined): JobState | undefined {
  return job && isSettled(job) && !job.queuedPrompt ? job : undefined;
}

function restartNeed(
  facts: RespawnGateFacts,
  settled: JobState | undefined,
): RestartNeed | undefined {
  const eligible =
    facts.strictReadOk &&
    settled !== undefined &&
    outcomeOf(settled.state) === "success" &&
    facts.lastExitOwnCrash &&
    facts.settledCrashRestart &&
    !facts.heldOnGateway &&
    !facts.heldOnSignIn;
  if (!eligible) return undefined;
  if (facts.attachers > 0) return "attached";
  if ((settled?.inFlight?.kinds ?? []).includes(SESSION_CRON)) return "session_cron";
  return facts.pinned ? "pinned" : undefined;
}

function settledStep(
  facts: RespawnGateFacts,
  settled: JobState,
  need: RestartNeed | undefined,
  limits: RespawnLimits,
): RespawnStep {
  if (facts.probeOnly && !facts.workerReady) return { kind: "none" };
  const stopped = outcomeOf(settled.state) === "stopped";
  const idle = stopped ? NOT_RESTARTED_STOPPED : NOT_RESTARTED_IDLE;
  const notice = need ? crashedAgainNotice(facts.attempt - 1) : idle;
  if (facts.probeOnly) return { kind: "notice", notice, probeAgainMs: limits.probeMs };
  const reason = need ? "settled_restart_cap" : "settled_on_disk";
  return { kind: "settle-on-disk", notice, job: settled, reason };
}

/**
 * Sesja rozliczona na dysku nie startuje ponownie, chyba że to własna awaria z powodem i limit
 * prób nie został wyczerpany. Kolejność sprawdzeń jest zgodna z pierwowzorem.
 */
function respawnGate(facts: RespawnGateFacts, limits: RespawnLimits): RespawnStep {
  const settled = settledOnDisk(facts.job);
  const need = restartNeed(facts, settled);
  if (settled && (!need || facts.attempt > limits.settledRestartLimit)) {
    return settledStep(facts, settled, need, limits);
  }
  if (facts.job?.interactiveLineage && facts.lastExitExternalStop) {
    if (facts.probeOnly) return { kind: "none" };
    return { kind: "settle", outcome: "killed", state: "stopped", detail: EXTERNAL_STOP_DETAIL };
  }
  if (facts.heldOnSignIn) {
    if (facts.probeOnly) return { kind: "none" };
    const detail = HELD_ON_SIGN_IN_DETAIL;
    return { kind: "settle", outcome: "crashed", state: "crashed", detail, notice: detail };
  }
  const soon = restartingSoonNotice(limits.backoffMs);
  if (facts.probeOnly) {
    return !facts.revivalGuard || facts.job ? { kind: "notice", notice: soon } : { kind: "none" };
  }
  const announce = facts.crashFollowUp !== undefined && facts.crashFollowUp !== soon;
  return {
    kind: "spawn",
    ...(announce ? { notice: RESTARTING_NOW_NOTICE } : {}),
    ...(settled && need ? { settled: { row: settled, neededBy: need } } : {}),
  };
}

type RekeyHold = "settled" | "active" | "inflight";

/** Proces w trakcie tury lub z pracą w toku odracza zmianę kluczy gniazd; `null` oznacza zgodę. */
function rekeyHold(job: JobState | null | undefined, source: string): RekeyHold | null {
  if (!job) return null;
  if (isSettled(job)) {
    if (source === "missing-at-adopt") return "settled";
    return hasInFlightWork(job) ? "inflight" : null;
  }
  if (job.tempo === "active") return "active";
  return hasInFlightWork(job) ? "inflight" : null;
}

export {
  RESTARTING_NOW_NOTICE,
  NOT_RESTARTED_IDLE,
  NOT_RESTARTED_STOPPED,
  NOT_RESTARTED_NO_TRANSCRIPT,
  EXTERNAL_STOP_DETAIL,
  HELD_ON_SIGN_IN_DETAIL,
  TERMINAL_UNAVAILABLE_DETAIL,
  stripPlacementFlags,
  buildWorkerArgs,
  resumeConflict,
  bootsViaResume,
  declaredResume,
  cappedDispatch,
  restartingSoonNotice,
  crashedAgainNotice,
  cwdGoneDetail,
  dimNotice,
  classifySpawnFailure,
  outcomeFromDisk,
  respawnGate,
  rekeyHold,
};
export type {
  ResumePlan,
  ResumeConflict,
  SpawnFailure,
  SpawnFailureAction,
  RestartNeed,
  RespawnGateFacts,
  RespawnLimits,
  RespawnStep,
  RekeyHold,
};
