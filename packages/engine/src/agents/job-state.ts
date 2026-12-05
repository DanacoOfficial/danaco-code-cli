// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/job-state.ts
// Responsibility:   moduł definiuje model stanu zadania pracującego w tle. Stan zapisany na dysku jest jedynym źródłem prawdy o zadaniu, dlatego moduł rozstrzyga na jego podstawie, czy zadanie jest rozliczone lub wznawialne, oraz opisuje zadanie, którego proces roboczy zakończył pracę albo zniknął.
// Dependencies:     brak zależności zewnętrznych.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Nazwa stanu zadania: w pracy, zablokowane, zakończone, nieudane albo zatrzymane. */
type JobStateName = "working" | "blocked" | "done" | "failed" | "stopped";

/** To tempo zadania: aktywne, bezczynne albo zablokowane. */
type Tempo = "active" | "idle" | "blocked";

/** To rezultat zadania: powodzenie, niepowodzenie albo zatrzymanie. */
type Outcome = "success" | "failure" | "stopped";

/** Rezultat rozliczenia zadania; rezultat awarii zapisywany jest jako stan nieudany. */
type SettleOutcome = "done" | "failed" | "stopped" | "crashed";

/** To sposób wznawiania zadania: wznowienie samoczynne albo wyłącznie przez wybudzenie. */
type Resumable = "auto-resume" | "wake-only";

/** Stany znane wyłącznie rejestrowi procesów roboczych; w stanie zadania traktowane są jak praca. */
const ROSTER_ONLY_STATES: readonly string[] = ["starting", "resuming", "adopted", "crashed"];

/** To domyślny szczegół stanu zadania rozpoczynającego pracę. */
const STARTING_DETAIL = "starting…";

/** To szczegół stanu zadania oczekującego na pierwszą treść. */
const AWAITING_PROMPT = "send a prompt to start";

/** To przyrostek szczegółu oznaczający ponowne uruchamianie procesu roboczego. */
const RESPAWNING_SUFFIX = "; respawning";

/** Szczegół stanu zadania zakończonego w czasie, gdy usługa pracy w tle była wyłączona. */
const ENDED_WHILE_OFF = "ended while the background service was off";

/** To rodzaj pracy w toku oznaczający harmonogram sesji. */
const SESSION_CRON = "session_cron";

/** To opis wybudzenia zadania: chwila, przyczyna, liczba odpaleń oraz znacznik podtrzymania. */
interface Wake {
  at?: number;
  reason?: string;
  fires: number;
  keepalive?: true;
}

/** To opis pracy w toku: liczba zadań, kolejka, rodzaje, liczba monitorów do oczyszczenia oraz wybudzenie. */
interface InFlight {
  tasks: number;
  queued: number;
  kinds: string[];
  drainableMonitors?: number;
  wake?: Wake;
}

/** To identyfikacja procesu podtrzymującego zadanie: identyfikator procesu oraz opcjonalny czas startu. */
interface KeptBy {
  pid: number;
  procStart?: string;
}

/** Pełny stan zadania pracującego w tle; pole stanu jest łańcuchem znaków, ponieważ plik może zawierać stan nieznany tej wersji. */
interface JobState {
  state: string;
  detail: string;
  tempo: Tempo;
  template: string;
  respawnFlags: string[];
  intent: string;
  initialPrompt?: string;
  routine?: string;
  selfWake?: boolean;
  needs?: string;
  inFlight?: InFlight;
  keptBy?: KeptBy;
  sessionId: string;
  resumeSessionId?: string;
  linkScanPath?: string;
  queuedPrompt?: string;
  interactiveLineage?: boolean;
  bridgeSessionId?: string;
  name?: string;
  worktreePath?: string;
  daemonShort?: string;
  cwd: string;
  backend: "daemon";
  createdAt: string;
  updatedAt: string;
  firstTerminalAt: string | null;
  lastTerminalAt?: string;
  reapedMidWorkAt?: string;
  reapedUnsettledAt?: string;
  deadEpochReapedAt?: string;
}

/** To progi czasowe zadania: okres łaski procesu osieroconego oraz wiek martwej epoki, wyrażone w milisekundach. */
interface JobThresholds {
  orphanGraceMs: number;
  deadEpochMs: number;
}

/**
 * Usuwa przyrostek z końca tekstu, o ile tekst się nim kończy.
 *
 * @param text Tekst wejściowy.
 * @param suffix Przyrostek do usunięcia.
 * @returns Tekst bez przyrostka albo tekst bez zmian, gdy nie kończy się tym przyrostkiem.
 */
function stripSuffix(text: string, suffix: string): string {
  return text.endsWith(suffix) ? text.slice(0, text.length - suffix.length) : text;
}

function withoutKeys<T extends object>(value: T, keys: readonly (keyof T)[]): T {
  const copy: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of keys) delete copy[key as string];
  return copy as T;
}

/**
 * Odwzorowuje stan końcowy zadania na rezultat.
 *
 * @param state Stan zadania.
 * @returns Rezultat zadania albo wartość null, gdy stan nie jest stanem końcowym.
 */
function outcomeOf(state: string): Outcome | null {
  if (state === "done") return "success";
  if (state === "failed") return "failure";
  if (state === "stopped") return "stopped";
  return null;
}

/**
 * Ustala, czy stan zadania jest stanem końcowym.
 *
 * @param state Stan zadania.
 * @returns Wartość prawdziwa, gdy stan jest końcowy; w przeciwnym razie wartość fałszywa.
 */
function isTerminalState(state: string): boolean {
  return outcomeOf(state) !== null;
}

/**
 * Ustala, czy zadanie jest rozliczone, to jest w stanie końcowym i o tempie innym niż aktywne.
 *
 * @param job Zadanie opisane stanem oraz tempem.
 * @returns Wartość prawdziwa, gdy zadanie jest rozliczone; w przeciwnym razie wartość fałszywa.
 */
function isSettled(job: Pick<JobState, "state" | "tempo">): boolean {
  return isTerminalState(job.state) && job.tempo !== "active";
}

/**
 * Ustala, czy zadanie jest jednorazowe. Zadanie jednorazowe stosuje szablon wykonania polecenia bez
 * flag ponownego uruchomienia i nie podlega wznawianiu.
 *
 * @param job Zadanie opisane szablonem oraz flagami ponownego uruchomienia.
 * @returns Wartość prawdziwa, gdy zadanie jest jednorazowe; w przeciwnym razie wartość fałszywa.
 */
function isOneShot(job: Pick<JobState, "template" | "respawnFlags">): boolean {
  return job.template === "exec" && job.respawnFlags.length === 0;
}

/**
 * Ustala, czy zadanie jest zablokowane i wznawialne.
 *
 * @param job Zadanie opisane stanem, szablonem oraz flagami ponownego uruchomienia.
 * @returns Wartość prawdziwa, gdy zadanie jest zablokowane i nie jest jednorazowe; w przeciwnym razie fałszywa.
 */
function isBlockedResumable(job: Pick<JobState, "state" | "template" | "respawnFlags">): boolean {
  return job.state === "blocked" && !isOneShot(job);
}

/**
 * Ustala, czy zadanie może zostać ponownie uruchomione.
 *
 * @param job Zadanie opisane zapleczem, szablonem oraz flagami ponownego uruchomienia.
 * @returns Wartość prawdziwa, gdy zadanie korzysta z zaplecza nadzorcy i nie jest jednorazowe; inaczej fałszywa.
 */
function isRespawnable(job: Pick<JobState, "backend" | "template" | "respawnFlags">): boolean {
  return job.backend === "daemon" && !isOneShot(job);
}

/**
 * Ustala, czy zadanie oczekuje na pierwszą treść przed rozpoczęciem pracy.
 *
 * @param job Stan zadania.
 * @returns Wartość prawdziwa, gdy zadanie oczekuje na pierwszą treść; w przeciwnym razie wartość fałszywa.
 */
function isAwaitingFirstPrompt(job: JobState): boolean {
  return (
    job.intent === "" && job.needs === AWAITING_PROMPT && job.tempo === "blocked" && !isSettled(job)
  );
}

function startsLoop(text: string | undefined): boolean {
  return text?.trim().toLowerCase().startsWith("/loop") ?? false;
}

/**
 * Ustala, czy zadanie wybudza się samoczynnie na podstawie rutyny, znacznika samowybudzenia,
 * harmonogramu sesji albo pętli w treści.
 *
 * @param job Stan zadania.
 * @returns Wartość prawdziwa, gdy zadanie wybudza się samoczynnie; w przeciwnym razie wartość fałszywa.
 */
function wakesItself(job: JobState): boolean {
  const hasCron = job.inFlight?.kinds.includes(SESSION_CRON) ?? false;
  const loops = startsLoop(job.intent) || startsLoop(job.initialPrompt);
  return job.routine !== undefined || job.selfWake === true || hasCron || loops;
}

/**
 * Ustala, czy należy oznaczyć zadanie jako samowybudzające się. Znacznik dotyczy wyłącznie
 * harmonogramu sesji, a przy zapisanym wybudzeniu dopiero po jego pierwszym odpaleniu i bez podtrzymania.
 *
 * @param inFlight Opis pracy w toku albo wartość niezdefiniowana.
 * @returns Wartość prawdziwa, gdy zadanie należy oznaczyć jako samowybudzające się; inaczej fałszywa.
 */
function shouldSelfWake(inFlight: InFlight | undefined): boolean {
  if (inFlight === undefined || !inFlight.kinds.includes(SESSION_CRON)) return false;
  const wake = inFlight.wake;
  if (wake === undefined) return true;
  return wake.fires >= 1 && wake.keepalive !== true;
}

/**
 * Wyprowadza tempo zadania ze starszego zapisu. Zapis bez tempa daje tempo zablokowane przy ustawionej
 * fladze potrzeby, a w innym razie tempo bezczynne.
 *
 * @param tempo Tempo zapisane albo wartość niezdefiniowana.
 * @param needsYou Flaga potrzeby uwagi albo wartość niezdefiniowana.
 * @returns Wyprowadzone tempo zadania.
 */
function tempoFromLegacy(tempo: Tempo | undefined, needsYou: boolean | undefined): Tempo {
  return tempo ?? (needsYou === true ? "blocked" : "idle");
}

/**
 * Normalizuje stan zadania przed zapisem. Czas ostatniego stanu końcowego posiada wyłącznie zadanie
 * rozliczone; ze stanu nierozliczonego czas ten jest usuwany.
 *
 * @param job Stan zadania do znormalizowania.
 * @returns Znormalizowany stan zadania.
 */
function normalizeForWrite(job: JobState): JobState {
  const hasCron = job.inFlight?.kinds.includes(SESSION_CRON) === true;
  let next = job;
  if (hasCron && job.selfWake !== true && shouldSelfWake(job.inFlight)) {
    next = { ...job, selfWake: true };
  } else if (!hasCron && job.selfWake === true && isSettled(job)) {
    next = withoutKeys(job, ["selfWake"]);
  }
  if (isSettled(next)) {
    return next.lastTerminalAt ? next : { ...next, lastTerminalAt: next.updatedAt };
  }
  return next.lastTerminalAt !== undefined ? withoutKeys(next, ["lastTerminalAt"]) : next;
}

/** To zestaw wejściowy utworzenia stanu zadania obejmujący sesję, katalog, szablon, intencję oraz pola opcjonalne. */
interface NewJobInput {
  sessionId: string;
  cwd: string;
  template: string;
  intent: string;
  detail?: string;
  tempo?: Tempo;
  needs?: string;
  inFlight?: InFlight;
  routine?: string;
  respawnFlags?: string[];
  initialPrompt?: string;
}

/**
 * Tworzy początkowy stan zadania. Krótki identyfikator zadania stanowi pierwsze osiem znaków
 * identyfikatora sesji.
 *
 * @param input Zestaw wejściowy utworzenia stanu zadania.
 * @param nowIso Bieżący znacznik czasu w formacie ISO.
 * @returns Początkowy stan zadania.
 */
function initialJobState(input: NewJobInput, nowIso: string): JobState {
  return {
    state: "working",
    detail: input.detail ?? STARTING_DETAIL,
    tempo: input.tempo ?? "active",
    template: input.template,
    respawnFlags: input.respawnFlags ?? [],
    intent: input.intent,
    sessionId: input.sessionId,
    resumeSessionId: input.sessionId,
    daemonShort: input.sessionId.slice(0, 8),
    cwd: input.cwd,
    backend: "daemon",
    createdAt: nowIso,
    updatedAt: nowIso,
    firstTerminalAt: null,
    ...(input.needs !== undefined ? { needs: input.needs } : {}),
    ...(input.inFlight !== undefined ? { inFlight: input.inFlight } : {}),
    ...(input.routine !== undefined ? { routine: input.routine } : {}),
    ...(input.initialPrompt !== undefined ? { initialPrompt: input.initialPrompt } : {}),
  };
}

/** To opcje rozliczenia zadania: sposób wznawiania. */
interface SettleOptions {
  resumable?: Resumable;
}

/** To wynik rozliczenia zadania: brak zmiany albo rozliczenie ze zaktualizowanym stanem. */
type SettleResult = { kind: "none" } | { kind: "settled" | "dead-epoch"; job: JobState };

/**
 * Rozlicza zadanie na podstawie rezultatu i progów czasowych. Zadanie zablokowane i wznawialne nie
 * jest rozliczane po niepowodzeniu, ponieważ można je wznowić; zadanie wznawiane samoczynnie, które
 * zawiodło dawniej niż wiek martwej epoki, zapisywane jest jako zatrzymane.
 *
 * @param job Stan zadania albo wartość niezdefiniowana.
 * @param outcome Rezultat rozliczenia.
 * @param detail Szczegół rozliczenia.
 * @param options Opcje rozliczenia.
 * @param thresholds Progi czasowe zadania.
 * @param now Bieżący znacznik czasu w milisekundach.
 * @returns Wynik rozliczenia zadania.
 */
function settleJob(
  job: JobState | undefined,
  outcome: SettleOutcome,
  detail: string,
  options: SettleOptions,
  thresholds: JobThresholds,
  now: number,
): SettleResult {
  if (!job || isSettled(job) || (outcome === "failed" && isBlockedResumable(job))) {
    return { kind: "none" };
  }
  const nowIso = new Date(now).toISOString();
  const autoResumeFailed = options.resumable === "auto-resume" && outcome === "failed";
  const age = now - Date.parse(job.updatedAt);
  const deadEpoch = autoResumeFailed && !isOneShot(job) && age > thresholds.deadEpochMs;
  const state: JobStateName = deadEpoch ? "stopped" : outcome === "crashed" ? "failed" : outcome;
  const settled: JobState = {
    ...withoutKeys(job, ["inFlight", "needs"]),
    state,
    detail: settledDetail(job, outcome, detail, deadEpoch),
    tempo: "idle",
    updatedAt: nowIso,
    firstTerminalAt: job.firstTerminalAt ?? (deadEpoch ? job.updatedAt : nowIso),
    lastTerminalAt: deadEpoch ? job.updatedAt : nowIso,
    ...reapMarks(job, outcome, options, deadEpoch, nowIso),
  };
  return { kind: deadEpoch ? "dead-epoch" : "settled", job: normalizeForWrite(settled) };
}

function settledDetail(
  job: JobState,
  outcome: SettleOutcome,
  detail: string,
  deadEpoch: boolean,
): string {
  if (deadEpoch) return ENDED_WHILE_OFF;
  if (outcome === "stopped") return "stopped";
  if (outcome === "failed") return stripSuffix(job.detail || detail, RESPAWNING_SUFFIX);
  return detail;
}

function reapMarks(
  job: JobState,
  outcome: SettleOutcome,
  options: SettleOptions,
  deadEpoch: boolean,
  nowIso: string,
): Partial<JobState> {
  if (outcome !== "failed") return {};
  if (options.resumable === "auto-resume") {
    return deadEpoch ? { deadEpochReapedAt: nowIso } : { reapedMidWorkAt: job.updatedAt };
  }
  if (options.resumable === "wake-only") return { reapedUnsettledAt: job.updatedAt };
  return {};
}

/**
 * Buduje obraz zadania bez żywego procesu roboczego do prezentacji. Zadanie bez żywego procesu,
 * starsze niż okres łaski i niepodtrzymywane, prezentowane jest jako proces osierocony.
 *
 * @param job Stan zadania.
 * @param live Znacznik żywotności procesu roboczego.
 * @param now Bieżący znacznik czasu w milisekundach.
 * @param thresholds Progi czasowe zadania.
 * @returns Stan zadania przystosowany do prezentacji.
 */
function displayWithoutWorker(
  job: JobState,
  live: boolean,
  now: number,
  thresholds: JobThresholds,
): JobState {
  if (isSettled(job) || live) return job;
  if (job.keptBy !== undefined && isAwaitingFirstPrompt(job)) return job;
  if (now - Date.parse(job.createdAt) < thresholds.orphanGraceMs) return job;
  return orphanImage(job);
}

/** Sierota wznawialna pozostaje zablokowana, a każda inna kończy się jako nieudana. */
function orphanImage(job: JobState): JobState {
  if (isBlockedResumable(job)) return { ...withoutKeys(job, ["inFlight"]), tempo: "blocked" };
  return {
    ...withoutKeys(job, ["needs", "inFlight"]),
    state: "failed",
    tempo: "idle",
    detail: stripSuffix(job.detail, RESPAWNING_SUFFIX),
  };
}

export {
  ROSTER_ONLY_STATES,
  STARTING_DETAIL,
  AWAITING_PROMPT,
  RESPAWNING_SUFFIX,
  ENDED_WHILE_OFF,
  SESSION_CRON,
  stripSuffix,
  outcomeOf,
  isTerminalState,
  isSettled,
  isOneShot,
  isBlockedResumable,
  isRespawnable,
  isAwaitingFirstPrompt,
  wakesItself,
  shouldSelfWake,
  tempoFromLegacy,
  normalizeForWrite,
  initialJobState,
  settleJob,
  displayWithoutWorker,
};
export type {
  JobStateName,
  Tempo,
  Outcome,
  SettleOutcome,
  Resumable,
  Wake,
  InFlight,
  KeptBy,
  JobState,
  JobThresholds,
  NewJobInput,
  SettleOptions,
  SettleResult,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
