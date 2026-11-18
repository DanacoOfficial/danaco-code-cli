// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł decyzji po wyjściu procesu workera. Odpowiada za rachunek szybkich awarii, za wybór
// reakcji na kod wyjścia i sygnał (rozliczenie, ponowny start po aktualizacji, zgłoszenie
// zniknięcia katalogu roboczego, ponowne uruchomienie) oraz za treść szczegółów i komunikatów.

import { isKillingPhase } from "./worker-phase.ts";
import type { WorkerPhase } from "./worker-phase.ts";

// --- Stałe protokołu i komunikaty ---
/** Przyczyna wyjścia: identyfikator sesji należy już do innej rozmowy. */
const CAUSE_SESSION_IN_USE = "session_in_use";

/** Przyczyna wyjścia: profil logowania sesji jest niedostępny. */
const CAUSE_SIGN_IN_UNAVAILABLE = "sign_in_unavailable";

/** Przyczyna wyjścia: nie udało się wejść do katalogu roboczego. */
const CAUSE_SETCWD = "setcwd";

/** Przedrostek przyczyny wyjścia workera zapasowego po przejęciu zlecenia. */
const CAUSE_SPARE_POSTCLAIM = "spare_postclaim:";

/** Przedrostki przyczyn oznaczających własną awarię workera. */
const OWN_CRASH_PREFIXES: readonly string[] = ["uncaught:", "unhandled:"];

/** Kody wyjścia własnej awarii workera: błąd ogólny i błąd wewnętrzny oprogramowania. */
const OWN_CRASH_CODES: readonly number[] = [1, 70];

/** Kody wyjścia oznaczające zatrzymanie sygnałem z zewnątrz: SIGHUP i SIGTERM. */
const EXTERNAL_STOP_CODES: readonly number[] = [129, 143];

/** Sygnały, po których polecenie uznaje się za zatrzymane przez użytkownika. */
const USER_STOP_SIGNALS: readonly string[] = ["SIGINT", "SIGQUIT"];

/** Szczegół stanu po odrzuceniu zajętego identyfikatora sesji. */
const SESSION_ID_TAKEN_DETAIL =
  "session ID already belongs to another conversation — open again to start with a new ID";

/** Szczegół stanu, gdy profil logowania sesji jest niedostępny. */
const SIGN_IN_UNAVAILABLE_DETAIL =
  "Nothing was sent: this session's profile isn't here, changed organization, or is overruled " +
  "by this folder's settings. Reopen it as you started it: same launcher, or same profile.";

/** Szczegół stanu polecenia, które zakończyło się bez wypisania czegokolwiek. */
const NO_OUTPUT_DETAIL = "(no output)";

/** Dopisek o możliwym braku pamięci przy awarii przed inicjalizacją. */
const LOW_MEMORY_HINT = " — possibly low memory — free some up and retry";

// --- Pomocnicze operacje na tekście ---
/** Wzorzec sekwencji sterujących terminala usuwanych z tekstu diagnostycznego. */
const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b./g;

/** Usuwa sekwencje sterujące terminala z tekstu. */
function stripEscapes(text: string): string {
  return text.replace(ESCAPES, "");
}

/** Czyści tekst diagnostyczny: usuwa sekwencje sterujące, zwija białe znaki i obcina brzegi. */
function cleanText(text: string): string {
  return stripEscapes(text).replace(/\s+/g, " ").trim();
}

/** Skraca tekst do limitu znaków, kończąc wielokropkiem, gdy coś odcięto. */
function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, Math.max(0, max - 1)) + "…" : text;
}

/** Skraca tekst w środku: zostawia początek i koniec, a wycięcie zaznacza wielokropkiem. */
function clipMiddle(text: string, head: number, tail: number): string {
  if (text.length <= head + tail) return text;
  return text.slice(0, head) + " … " + text.slice(text.length - tail);
}

/** Opisuje zakończenie procesu: sygnał z kodem albo sam kod wyjścia. */
function describeExit(code: number | null, signal: string | undefined): string {
  return signal ? signal + " (" + code + ")" : "exit " + code;
}

// --- Fakty o wyjściu procesu ---
/** Progi rachunku awarii: okno szybkiej awarii, limit serii, stabilna praca, wyjście launchera. */
interface ExitThresholds {
  fastCrashMs: number;
  fastCrashLimit: number;
  stableUptimeMs: number;
  launcherExitMs: number;
  errorTailChars: number;
  causeDetailChars: number;
}

/** Fakty o wyjściu procesu workera zebrane przez uchwyt w chwili zdarzenia. */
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

/** Rachunek po wyjściu: seria szybkich awarii, ostatnia przyczyna i cechy tego wyjścia. */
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
 * Prowadzi rachunek awarii. Szybka awaria to niezerowy kod przed upływem okna od startu, o ile
 * host nie został właśnie wybudzony; seria rośnie przy szybkiej awarii, a inaczej się zeruje.
 * Przyczyna wyjścia liczy się tylko przy niezerowym kodzie.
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

// --- Teksty szczegółów ---
/** Teksty wyprowadzone z wyjścia: ogon błędu, wskazanie launchera i dopisek do szczegółu. */
interface ExitTexts {
  tail: string | undefined;
  launcherNote: string | undefined;
  causeNote: string | undefined;
  suffix: string;
}

/**
 * Buduje teksty diagnostyczne. Ogon błędu liczy się tylko przed gotowością workera; wskazanie
 * launchera powstaje, gdy launcher jest ustawiony, worker nie był gotowy, nie ma ogona i host
 * wypisał błąd. Dopisek wybiera kolejno: opis przyczyny albo ogon, wskazanie launchera, przyczynę.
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

// --- Reakcja na wyjście ---
/** Zmiana rekordu zadania towarzysząca rozliczeniu: stan i szczegół. */
interface ExitPatch {
  state?: string;
  detail?: string;
}

/** Reakcja uchwytu na wyjście procesu workera. */
type ExitAction =
  | { kind: "settle"; outcome: string; patch?: ExitPatch; notice?: string; sessionIdTaken?: true }
  | { kind: "upgrade-respawn" }
  | { kind: "cwd-gone"; via: "boot" | "spare"; cwd: string }
  | { kind: "respawn"; detail: string; notice: string; resetAttempt: boolean };

/** Reakcja rozliczająca worker: wynik i towarzysząca zmiana rekordu. */
type SettleAction = Extract<ExitAction, { kind: "settle" }>;

/** Rozliczenie jako awaria ze szczegółem; komunikat trafia też do strumienia, gdy podany. */
function crashed(detail: string, notice?: string): SettleAction {
  const patch = { state: "crashed", detail };
  return notice === undefined
    ? { kind: "settle", outcome: "crashed", patch }
    : { kind: "settle", outcome: "crashed", patch, notice };
}

/** Reakcja dla polecenia: kod zero kończy sukcesem, sygnał użytkownika zatrzymaniem. */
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

/** Reakcja na przyczyny rozpoznane przed gotowością workera; `undefined`, gdy żadna nie pasuje. */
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

/** Reakcja na awarię sesji: przed inicjalizacją, w serii szybkich awarii albo do ponowienia. */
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
 * Wybiera reakcję na wyjście procesu w kolejności pierwowzoru: wycofywanie rozlicza wynikiem
 * zabicia albo sukcesem, aktualizacja uruchamia worker ponownie, launcher zakończony zerem przed
 * gotowością jest awarią, kod zero sukcesem, polecenie rozlicza się własną drogą, a sesja
 * przechodzi przez przyczyny startowe, awarię przed inicjalizacją, serię szybkich awarii i
 * ponowienie.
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
