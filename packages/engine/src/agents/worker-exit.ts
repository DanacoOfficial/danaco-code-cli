// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/worker-exit.ts
// Responsibility:   moduł rozstrzyga reakcję na zakończenie procesu roboczego. Na podstawie kodu wyjścia, sygnału oraz serii szybkich awarii wybierana jest reakcja: rozliczenie zadania, ponowny start po aktualizacji albo ponowne uruchomienie. Moduł tworzy także komunikaty i szczegóły stanu prezentowane użytkownikowi.
// Dependencies:     ocena fazy oraz typ fazy procesu roboczego z modułu agents/worker-phase.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { isKillingPhase } from "./worker-phase.ts";
import type { WorkerPhase } from "./worker-phase.ts";

/** Przyczyna zakończenia: identyfikator sesji jest już w użyciu. */
const CAUSE_SESSION_IN_USE = "session_in_use";

/** Przyczyna zakończenia: profil logowania jest niedostępny. */
const CAUSE_SIGN_IN_UNAVAILABLE = "sign_in_unavailable";

/** Przyczyna zakończenia: nie udało się ustawić katalogu roboczego. */
const CAUSE_SETCWD = "setcwd";

/** To przedrostek przyczyny zakończenia procesu zapasowego po jego przejęciu. */
const CAUSE_SPARE_POSTCLAIM = "spare_postclaim:";

const OWN_CRASH_PREFIXES: readonly string[] = ["uncaught:", "unhandled:"];

const OWN_CRASH_CODES: readonly number[] = [1, 70];

/** Kody 129 i 143 odpowiadają zatrzymaniu sygnałem z zewnątrz (SIGHUP i SIGTERM). */
const EXTERNAL_STOP_CODES: readonly number[] = [129, 143];

const USER_STOP_SIGNALS: readonly string[] = ["SIGINT", "SIGQUIT"];

/** Szczegół stanu prezentowany, gdy identyfikator sesji należy już do innej rozmowy. */
const SESSION_ID_TAKEN_DETAIL =
  "session ID already belongs to another conversation — open again to start with a new ID";

/** Szczegół stanu prezentowany, gdy profil logowania sesji jest niedostępny. */
const SIGN_IN_UNAVAILABLE_DETAIL =
  "Nothing was sent: this session's profile isn't here, changed organization, or is overruled " +
  "by this folder's settings. Reopen it as you started it: same launcher, or same profile.";

/** Szczegół stanu prezentowany, gdy proces nie wytworzył żadnego wyjścia. */
const NO_OUTPUT_DETAIL = "(no output)";

const LOW_MEMORY_HINT = " — possibly low memory — free some up and retry";

const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b./g;

/**
 * Usuwa z tekstu sekwencje sterujące terminala.
 *
 * @param text Tekst wejściowy.
 * @returns Tekst pozbawiony sekwencji sterujących.
 */
function stripEscapes(text: string): string {
  return text.replace(ESCAPES, "");
}

/**
 * Oczyszcza tekst, usuwając sekwencje sterujące oraz zwijając białe znaki.
 *
 * @param text Tekst wejściowy.
 * @returns Oczyszczony tekst z pojedynczymi odstępami.
 */
function cleanText(text: string): string {
  return stripEscapes(text).replace(/\s+/g, " ").trim();
}

/**
 * Przycina tekst do maksymalnej długości, dopisując znak wielokropka przy przycięciu.
 *
 * @param text Tekst wejściowy.
 * @param max Maksymalna długość wyniku.
 * @returns Przycięty tekst o długości nieprzekraczającej maksimum.
 */
function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, Math.max(0, max - 1)) + "…" : text;
}

/**
 * Przycina tekst w środku, zachowując początek i koniec oraz wstawiając wielokropek.
 *
 * @param text Tekst wejściowy.
 * @param head Liczba znaków zachowywanych na początku.
 * @param tail Liczba znaków zachowywanych na końcu.
 * @returns Tekst przycięty w środku albo tekst bez zmian, gdy mieści się w sumie długości.
 */
function clipMiddle(text: string, head: number, tail: number): string {
  if (text.length <= head + tail) return text;
  return text.slice(0, head) + " … " + text.slice(text.length - tail);
}

/**
 * Buduje opis zakończenia procesu z kodu wyjścia oraz opcjonalnego sygnału.
 *
 * @param code Kod wyjścia procesu albo wartość pusta.
 * @param signal Nazwa sygnału albo wartość niezdefiniowana.
 * @returns Opis zakończenia procesu.
 */
function describeExit(code: number | null, signal: string | undefined): string {
  return signal ? signal + " (" + code + ")" : "exit " + code;
}

/** To progi oceny zakończenia procesu: okno szybkiej awarii, limit serii, próg stabilności oraz limity tekstu. */
interface ExitThresholds {
  fastCrashMs: number;
  fastCrashLimit: number;
  stableUptimeMs: number;
  launcherExitMs: number;
  errorTailChars: number;
  causeDetailChars: number;
}

/** To fakty opisujące zakończenie procesu roboczego wykorzystywane przy wyborze reakcji. */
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

/** To rozliczenie zakończenia procesu: szybka awaria, seria, przyczyna, stabilność oraz rodzaj zatrzymania. */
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
 * Rozlicza zakończenie procesu roboczego. Szybka awaria oznacza niezerowy kod wyjścia przed upływem
 * okna od startu, o ile host nie został właśnie wybudzony; seria rośnie przy szybkiej awarii, a w innym
 * razie jest zerowana.
 *
 * @param facts Fakty opisujące zakończenie procesu.
 * @param thresholds Progi oceny zakończenia procesu.
 * @returns Rozliczenie zakończenia procesu.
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

/** To teksty opisujące zakończenie procesu: ogon błędu, nota uruchomienia, nota przyczyny oraz przyrostek szczegółu. */
interface ExitTexts {
  tail: string | undefined;
  launcherNote: string | undefined;
  causeNote: string | undefined;
  suffix: string;
}

/**
 * Buduje teksty opisujące zakończenie procesu. Ogon błędu uwzględniany jest wyłącznie dla procesu,
 * który nie zgłosił jeszcze gotowości.
 *
 * @param facts Fakty opisujące zakończenie procesu.
 * @param cause Przyczyna zakończenia albo wartość niezdefiniowana.
 * @param max Progi i limity długości tekstów.
 * @returns Teksty opisujące zakończenie procesu.
 */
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

/** To łatka stanu zadania po zakończeniu procesu: opcjonalny stan oraz opcjonalny szczegół. */
interface ExitPatch {
  state?: string;
  detail?: string;
}

/** To reakcja na zakończenie procesu: rozliczenie, ponowny start po aktualizacji, utrata katalogu albo ponowne uruchomienie. */
type ExitAction =
  | { kind: "settle"; outcome: string; patch?: ExitPatch; notice?: string; sessionIdTaken?: true }
  | { kind: "upgrade-respawn" }
  | { kind: "cwd-gone"; via: "boot" | "spare"; cwd: string }
  | { kind: "respawn"; detail: string; notice: string; resetAttempt: boolean };

/** To reakcja rozliczenia wyodrębniona spośród reakcji na zakończenie procesu. */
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

/**
 * Rozstrzyga reakcję na zakończenie procesu roboczego na podstawie faktów, rozliczenia oraz progów.
 * Kolejność sprawdzeń jest istotna, ponieważ jej zmiana zmieniłaby wybór reakcji.
 *
 * @param facts Fakty opisujące zakończenie procesu.
 * @param accounting Rozliczenie zakończenia procesu.
 * @param thresholds Progi oceny zakończenia procesu.
 * @returns Wybrana reakcja na zakończenie procesu.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
