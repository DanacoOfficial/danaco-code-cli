// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł uruchamiania i ponownego uruchamiania workera. Odpowiada za argumenty wiersza poleceń
// workera, za zlecenie zapisywane w rejestrze, za komunikaty wpisywane do strumienia terminala,
// za rozpoznanie błędów uruchomienia oraz za bramkę decydującą, czy po awarii worker startuje
// ponownie.

import { SESSION_CRON, isSettled, outcomeOf } from "./job-state.ts";
import type { JobState } from "./job-state.ts";
import type { Dispatch } from "./daemon-protocol.ts";
import { hasInFlightWork } from "./worker-phase.ts";

// --- Argumenty workera ---
/** Flagi rozmieszczenia, które nie przechodzą do ponownie uruchamianego workera. */
const PLACEMENT_FLAGS: readonly string[] = ["--environment", "--pool"];

/**
 * Usuwa flagi rozmieszczenia z argumentów. Postać `flaga=wartość` usuwa w całości; po fladze bez
 * znaku równości usuwa następny argument, o ile nie zaczyna się myślnikiem. Wszystko po `--`
 * przechodzi bez zmian.
 */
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

/** Dane o wznowieniu ustalone przed startem: transkrypt, sesja i flagi ponownego uruchomienia. */
interface ResumePlan {
  attempt: number;
  hasMessages: boolean;
  sessionId: string;
  transcriptPath: string | undefined;
  respawnFlags: readonly string[];
}

/**
 * Buduje argumenty workera. Polecenie dostaje własne argumenty; kolejna próba z zapisanym
 * transkryptem wznawia go, a bez transkryptu z nową sesją podaje jej identyfikator; pierwsza próba
 * wznowienia przekazuje flagi wznowienia zlecenia, a nowy prompt swoje argumenty.
 */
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
 * Zwraca, czy worker startuje ze wznowieniem transkryptu. Pierwsza próba promptu albo wznowienia
 * (także kolejna bez transkryptu w tej samej sesji) ufa deklaracji zlecenia, a przy jej braku
 * obecności flagi wznowienia; pozostałe razy rozstrzyga sama flaga.
 */
function bootsViaResume(dispatch: Dispatch, plan: ResumePlan, args: readonly string[]): boolean {
  const launch = dispatch.launch;
  const resumes = args.includes("--resume");
  if (launch.mode === "exec") return resumes;
  const sameSession = !plan.hasMessages && plan.sessionId === dispatch.sessionId;
  if (plan.attempt === 1 || sameSession) return launch.restoresTranscript ?? resumes;
  return resumes;
}

/** Zwraca deklarację wznowienia zapisaną w zleceniu, używaną przy przejęciu i adopcji workera. */
function declaredResume(dispatch: Dispatch): boolean {
  const launch = dispatch.launch;
  if (launch.mode === "exec") return false;
  return launch.restoresTranscript ?? launch.mode === "resume";
}

// --- Zlecenie zapisywane w rejestrze ---
/** Pola zlecenia, które nie trafiają do rejestru. */
const UNSAVED_DISPATCH_FIELDS: readonly string[] = [
  "reattachEnv",
  "attachStallRespawns",
  "gatewayRouted",
  "gatewayMarkUnreadable",
];

/**
 * Przygotowuje zlecenie do zapisu w rejestrze: pomija pola ulotne i zmienne środowiska wskazane
 * jako poufne, a napisy dłuższe niż limit obcina do limitu.
 */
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

// --- Komunikaty w strumieniu terminala ---
/** Komunikat zapowiadający ponowne uruchomienie sesji po upływie odstępu. */
function restartingSoonNotice(backoffMs: number): string {
  const seconds = backoffMs / 1000;
  return "restarting this session in " + seconds + " seconds — anything typed before then is lost";
}

/** Komunikat o natychmiastowym ponownym uruchomieniu sesji. */
const RESTARTING_NOW_NOTICE = "restarting this session now";

/** Komunikat o braku ponownego uruchomienia sesji bezczynnej. */
const NOT_RESTARTED_IDLE = "not restarted — this session was idle (the conversation is saved)";

/** Komunikat o braku ponownego uruchomienia sesji zatrzymanej. */
const NOT_RESTARTED_STOPPED =
  "not restarted — this session was stopped (the conversation is saved)";

/** Komunikat o braku ponownego uruchomienia sesji bez zapisanej rozmowy. */
const NOT_RESTARTED_NO_TRANSCRIPT =
  "not restarted — this session has no saved conversation to resume";

/** Szczegół stanu sesji zatrzymanej sygnałem z zewnątrz. */
const EXTERNAL_STOP_DETAIL = "stopped by an external signal";

/** Szczegół stanu sesji wstrzymanej, bo ponowny start mógłby zmienić jej profil. */
const HELD_ON_SIGN_IN_DETAIL =
  "crashed and not restarted, because a restart could change its profile. To continue it, run " +
  "danaco-code --resume as you started it: same launcher, or same profile";

/** Szczegół stanu, gdy silnik działa bez terminala wbudowanego w środowisko uruchomieniowe. */
const TERMINAL_UNAVAILABLE_DETAIL = "Bun.Terminal unavailable (running under Node?)";

/** Komunikat o braku ponownego uruchomienia po kolejnej awarii rozliczonej sesji. */
function crashedAgainNotice(restarts: number): string {
  return (
    "not restarted — this session crashed again after " +
    restarts +
    " restarts (the conversation is saved)"
  );
}

/** Opisuje zniknięcie katalogu roboczego workera. */
function cwdGoneDetail(cwd: string): string {
  return "working directory no longer exists or is not accessible: " + cwd;
}

/** Opakowuje komunikat nadzorcy w przygaszony wiersz terminala. */
function dimNotice(text: string): string {
  return "\r\n\u001b[2m[" + text + "]\u001b[0m\r\n";
}

// --- Błędy uruchomienia ---
/** Fakty o błędzie uruchomienia procesu workera. */
interface SpawnFailure {
  code: string | undefined;
  message: string;
  launcher: string | undefined;
  exec: boolean;
  command: string;
  cwdExists: boolean;
  binaryGone: boolean;
}

/** Reakcja na błąd uruchomienia: zniknięcie katalogu, awaria ze szczegółem albo ponowienie. */
type SpawnFailureAction =
  | { kind: "cwd-gone" }
  | { kind: "crashed"; detail: string }
  | { kind: "respawn"; detail: string };

/** Szczegół awarii, gdy nie znaleziono pliku do uruchomienia, a katalog roboczy istnieje. */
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
 * Rozpoznaje błąd uruchomienia. Brak pliku przy nieistniejącym katalogu roboczym oznacza zniknięcie
 * katalogu, a przy istniejącym awarię z opisem brakującego pliku; brak praw do launchera jest
 * awarią; każdy inny błąd prowadzi do ponowienia.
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

// --- Rozliczenie według stanu na dysku ---
/** Zwraca wynik workera odpowiadający stanowi zapisanemu na dysku. */
function outcomeFromDisk(job: Pick<JobState, "state">): "done" | "failed" | "killed" {
  const outcome = outcomeOf(job.state);
  if (outcome === "success") return "done";
  return outcome === "failure" ? "failed" : "killed";
}

// --- Bramka ponownego uruchomienia ---
/** Powód, dla którego rozliczona sesja po własnej awarii mimo wszystko startuje ponownie. */
type RestartNeed = "attached" | "session_cron" | "pinned";

/** Fakty potrzebne bramce ponownego uruchomienia po awarii workera. */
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

/** Progi bramki: limit restartów rozliczonej sesji, odstęp sondy i odstęp ponownego startu. */
interface RespawnLimits {
  settledRestartLimit: number;
  probeMs: number;
  backoffMs: number;
}

/** Krok wybrany przez bramkę ponownego uruchomienia. */
type RespawnStep =
  | { kind: "none" }
  | { kind: "notice"; notice: string; probeAgainMs?: number }
  | { kind: "settle-on-disk"; notice: string; job: JobState; reason: string }
  | { kind: "settle"; outcome: string; state: string; detail: string; notice?: string }
  | { kind: "spawn"; notice?: string; settled?: { row: JobState; neededBy: RestartNeed } };

/** Zwraca stan rozliczony na dysku bez czekającego promptu; inaczej `undefined`. */
function settledOnDisk(job: JobState | null | undefined): JobState | undefined {
  return job && isSettled(job) && !job.queuedPrompt ? job : undefined;
}

/** Ustala, czy rozliczona sukcesem sesja po własnej awarii ma powód, by wystartować ponownie. */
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

/** Krok dla sesji rozliczonej na dysku: komunikat, a poza sondą rozliczenie według dysku. */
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
 * Wybiera krok po awarii workera w kolejności pierwowzoru: sesja rozliczona na dysku nie startuje
 * ponownie (poza własną awarią z powodem, do limitu prób), sesja interaktywna zatrzymana z zewnątrz
 * kończy się jako zatrzymana, wstrzymana na logowaniu jako awaria, sonda tylko zapowiada restart, a
 * w pozostałych razach worker startuje ponownie.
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

// --- Odroczenie ponownego kluczowania ---
/** Powód wstrzymania ponownego kluczowania gniazd workera. */
type RekeyHold = "settled" | "active" | "inflight";

/**
 * Zwraca powód wstrzymania ponownego kluczowania albo `null`, gdy można je wykonać. Rozliczony
 * worker wstrzymuje tylko kluczowanie wykryte przy adopcji; w pozostałych razach liczy się praca w
 * toku. Worker w środku tury albo z pracą w toku odracza kluczowanie.
 */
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
  SpawnFailure,
  SpawnFailureAction,
  RestartNeed,
  RespawnGateFacts,
  RespawnLimits,
  RespawnStep,
  RekeyHold,
};
