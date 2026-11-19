// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Decyzje podejmowane po zakończeniu procesu roboczego. Na podstawie kodu wyjścia, sygnału i serii
// szybkich awarii wybierana jest reakcja: rozliczenie zadania, ponowny start po aktualizacji albo
// ponowne uruchomienie. Moduł tworzy też komunikaty i szczegóły stanu pokazywane użytkownikowi.

import { isKillingPhase } from "./worker-phase.ts";
import type { WorkerPhase } from "./worker-phase.ts";

const CAUSE_SESSION_IN_USE = "session_in_use";

const CAUSE_SIGN_IN_UNAVAILABLE = "sign_in_unavailable";

const CAUSE_SETCWD = "setcwd";

const CAUSE_SPARE_POSTCLAIM = "spare_postclaim:";

const OWN_CRASH_PREFIXES: readonly string[] = ["uncaught:", "unhandled:"];

const OWN_CRASH_CODES: readonly number[] = [1, 70];

/** Kody 129 i 143 odpowiadają zatrzymaniu sygnałem z zewnątrz (SIGHUP i SIGTERM). */
const EXTERNAL_STOP_CODES: readonly number[] = [129, 143];

const USER_STOP_SIGNALS: readonly string[] = ["SIGINT", "SIGQUIT"];

const SESSION_ID_TAKEN_DETAIL =
  "session ID already belongs to another conversation — open again to start with a new ID";

const SIGN_IN_UNAVAILABLE_DETAIL =
  "Nothing was sent: this session's profile isn't here, changed organization, or is overruled " +
  "by this folder's settings. Reopen it as you started it: same launcher, or same profile.";

const NO_OUTPUT_DETAIL = "(no output)";

const LOW_MEMORY_HINT = " — possibly low memory — free some up and retry";

const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b./g;

function stripEscapes(text: string): string {
  return text.replace(ESCAPES, "");
}

function cleanText(text: string): string {
  return stripEscapes(text).replace(/\s+/g, " ").trim();
}

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, Math.max(0, max - 1)) + "…" : text;
}

function clipMiddle(text: string, head: number, tail: number): string {
  if (text.length <= head + tail) return text;
  return text.slice(0, head) + " … " + text.slice(text.length - tail);
}

function describeExit(code: number | null, signal: string | undefined): string {
  return signal ? signal + " (" + code + ")" : "exit " + code;
}

interface ExitThresholds {
  fastCrashMs: number;
  fastCrashLimit: number;
  stableUptimeMs: number;
  launcherExitMs: number;
  errorTailChars: number;
  causeDetailChars: number;
}

interface ExitFacts {
  code: number | null;
  signal: string | undefined;
  phase: WorkerPhase;
  killOutcome: string;
  exec: boolean;
  workerReady: boolean;
  attempt: number;
  uptimeMs: number | undefined;
  hostWoke: boolean;
  fastCrashStreak: number;
  lastExitCause: string | undefined;
  preInitTail: string | undefined;
  launcher: string | undefined;
  hostStderr: string | undefined;
  exitCause: string | undefined;
  causeDetail: string | undefined;
  cwd: string;
  cwdMissing: boolean;
  spareCwdMissing: boolean;
  execLastLine: string | undefined;
  lowMemory: boolean;
}

interface ExitAccounting {
  fast: boolean;
  fastCrashStreak: number;
  lastExitCause: string | undefined;
  sameCause: boolean;
  stable: boolean;
  externalStop: boolean;
  ownCrash: boolean;
  cause: string | undefined;
}

/**
 * Szybka awaria to niezerowy kod wyjścia przed upływem okna od startu, o ile host nie został
 * właśnie wybudzony. Seria rośnie przy szybkiej awarii, a w innym razie jest zerowana.
 */
function accountExit(facts: ExitFacts, thresholds: ExitThresholds): ExitAccounting {
  const uptime = facts.uptimeMs;
  const fast =
    !facts.hostWoke && uptime !== undefined && uptime < thresholds.fastCrashMs && facts.code !== 0;
  const cause = facts.code !== 0 ? facts.exitCause : undefined;
  const stopCode = EXTERNAL_STOP_CODES.includes(facts.code ?? -1);
  const ownCause = OWN_CRASH_PREFIXES.some((prefix) => cause?.startsWith(prefix) === true);
  return {
    fast,
    fastCrashStreak: fast ? facts.fastCrashStreak + 1 : 0,
    lastExitCause: fast ? cause : undefined,
    sameCause: fast && !!cause && cause === facts.lastExitCause,
    stable: facts.workerReady && uptime !== undefined && uptime >= thresholds.stableUptimeMs,
    externalStop: (facts.signal !== undefined || stopCode) && !facts.hostWoke,
    ownCrash:
      facts.signal === undefined && OWN_CRASH_CODES.includes(facts.code ?? -1) && ownCause,
    cause,
  };
}

interface ExitTexts {
  tail: string | undefined;
  launcherNote: string | undefined;
  causeNote: string | undefined;
  suffix: string;
}

/** Ogon błędu jest uwzględniany tylko dla procesu, który nie zgłosił jeszcze gotowości. */
function exitTexts(facts: ExitFacts, cause: string | undefined, max: ExitThresholds): ExitTexts {
  const tail = facts.workerReady ? undefined : facts.preInitTail;
  const stderr = facts.hostStderr
    ? clip(cleanText(facts.hostStderr), max.errorTailChars) || undefined
    : undefined;
  const launcherNote =
    facts.launcher && !facts.workerReady && !tail && stderr
      ? "(launch command: `" + facts.launcher + "` …): " + stderr
      : undefined;
  const detail = cause ? facts.causeDetail : undefined;
  const causeNote = detail
    ? clipMiddle(cleanText(detail), max.causeDetailChars, max.causeDetailChars) || undefined
    : undefined;
  const causeName = cause ? clip(cleanText(cause), 80) || undefined : undefined;
  const fallback = causeNote ?? causeName;
  let suffix = "";
  if (tail) suffix = " — " + (causeNote ?? tail);
  else if (launcherNote) suffix = " — " + launcherNote;
  else if (fallback) suffix = " — " + fallback;
  return { tail, launcherNote, causeNote, suffix };
}

interface ExitPatch {
  state?: string;
  detail?: string;
}

type ExitAction =
  | { kind: "settle"; outcome: string; patch?: ExitPatch; notice?: string; sessionIdTaken?: true }
  | { kind: "upgrade-respawn" }
  | { kind: "cwd-gone"; via: "boot" | "spare"; cwd: string }
  | { kind: "respawn"; detail: string; notice: string; resetAttempt: boolean };

type SettleAction = Extract<ExitAction, { kind: "settle" }>;

function crashed(detail: string, notice?: string): SettleAction {
  const patch = { state: "crashed", detail };
  return notice === undefined
    ? { kind: "settle", outcome: "crashed", patch }
    : { kind: "settle", outcome: "crashed", patch, notice };
}

function execAction(facts: ExitFacts, exit: string, suffix: string): ExitAction {
  if (facts.code === 0) {
    const detail = facts.execLastLine || NO_OUTPUT_DETAIL;
    return { kind: "settle", outcome: "done", patch: { detail } };
  }
  const stopped = USER_STOP_SIGNALS.includes(facts.signal ?? "");
  const line = facts.execLastLine;
  const detail = line ? exit + " — " + line : exit + suffix;
  return {
    kind: "settle",
    outcome: stopped ? "killed" : "crashed",
    patch: { state: stopped ? "stopped" : "crashed", detail },
  };
}

function bootCauseAction(facts: ExitFacts, cause: string | undefined): ExitAction | undefined {
  if (!facts.workerReady && cause === CAUSE_SESSION_IN_USE) {
    return { ...crashed(SESSION_ID_TAKEN_DETAIL, SESSION_ID_TAKEN_DETAIL), sessionIdTaken: true };
  }
  if (!facts.workerReady && cause === CAUSE_SIGN_IN_UNAVAILABLE) {
    return crashed(SIGN_IN_UNAVAILABLE_DETAIL, SIGN_IN_UNAVAILABLE_DETAIL);
  }
  const spare = !facts.workerReady && cause?.startsWith(CAUSE_SPARE_POSTCLAIM) === true;
  if (spare && facts.spareCwdMissing) return { kind: "cwd-gone", via: "spare", cwd: facts.cwd };
  if (cause === CAUSE_SETCWD && facts.cwdMissing) {
    return { kind: "cwd-gone", via: "boot", cwd: facts.cwd };
  }
  return undefined;
}

function sessionCrashAction(
  facts: ExitFacts,
  accounting: ExitAccounting,
  texts: ExitTexts,
  thresholds: ExitThresholds,
): ExitAction {
  const exit = describeExit(facts.code, facts.signal);
  const early = facts.attempt >= 2 || !!texts.tail || !!texts.launcherNote;
  if (!facts.workerReady && early) {
    const hint = !facts.signal && facts.lowMemory ? LOW_MEMORY_HINT : "";
    return crashed(exit + " before init" + (texts.suffix || hint));
  }
  if (accounting.sameCause) return crashed(exit + " ×" + facts.attempt + texts.suffix);
  if (accounting.fastCrashStreak >= thresholds.fastCrashLimit) {
    const window = thresholds.fastCrashMs / 1000;
    const times = " ×" + accounting.fastCrashStreak;
    return crashed(exit + " within " + window + "s of spawn" + times + texts.suffix);
  }
  const detail = exit + texts.suffix;
  const note = texts.causeNote;
  const notice = note ? exit + " — " + clip(note, thresholds.errorTailChars) : detail;
  return { kind: "respawn", detail, notice, resetAttempt: accounting.stable };
}

/** Kolejność sprawdzeń jest zgodna z pierwowzorem; jej zmiana zmieniłaby reakcję na wyjście. */
function decideExit(
  facts: ExitFacts,
  accounting: ExitAccounting,
  thresholds: ExitThresholds,
): ExitAction {
  if (facts.phase.kind === "retiring") {
    return { kind: "settle", outcome: isKillingPhase(facts.phase) ? facts.killOutcome : "done" };
  }
  if (facts.phase.kind === "upgrading") return { kind: "upgrade-respawn" };
  const texts = exitTexts(facts, accounting.cause, thresholds);
  const uptime = facts.uptimeMs;
  const launcherLeft =
    !!facts.launcher &&
    facts.code === 0 &&
    !facts.workerReady &&
    uptime !== undefined &&
    uptime < thresholds.launcherExitMs;
  if (launcherLeft) {
    const note = texts.launcherNote ? " — " + texts.launcherNote : "";
    return crashed(
      "the launcher exited before Danaco Code started — `" +
        facts.launcher +
        "` must exec, not daemonize" +
        note,
    );
  }
  const exit = describeExit(facts.code, facts.signal);
  if (facts.exec) return execAction(facts, exit, texts.suffix);
  if (facts.code === 0) return { kind: "settle", outcome: "done" };
  return (
    bootCauseAction(facts, accounting.cause) ??
    sessionCrashAction(facts, accounting, texts, thresholds)
  );
}

export {
  CAUSE_SESSION_IN_USE,
  CAUSE_SIGN_IN_UNAVAILABLE,
  CAUSE_SETCWD,
  CAUSE_SPARE_POSTCLAIM,
  SESSION_ID_TAKEN_DETAIL,
  SIGN_IN_UNAVAILABLE_DETAIL,
  NO_OUTPUT_DETAIL,
  stripEscapes,
  cleanText,
  clip,
  clipMiddle,
  describeExit,
  accountExit,
  exitTexts,
  decideExit,
};
export type {
  ExitThresholds,
  ExitFacts,
  ExitAccounting,
  ExitTexts,
  ExitPatch,
  ExitAction,
  SettleAction,
};
