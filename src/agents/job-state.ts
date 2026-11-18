// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł stanu zadania w tle. Odpowiada za model stanu zadania (stan, tempo, wynik końcowy), za
// rozstrzyganie, czy zadanie jest rozliczone i wznawialne, oraz za rozliczenie zadania po końcu
// pracy workera i za jego obraz, gdy worker zniknął.

// --- Stan, tempo i wynik końcowy ---
/** Stan zadania zapisywany na dysku. */
type JobStateName = "working" | "blocked" | "done" | "failed" | "stopped";

/** Tempo zadania: aktywne, bezczynne albo zablokowane w oczekiwaniu na operatora. */
type Tempo = "active" | "idle" | "blocked";

/** Wynik końcowy wyprowadzany ze stanu końcowego zadania. */
type Outcome = "success" | "failure" | "stopped";

/** Wynik zgłaszany przy rozliczeniu zadania; `crashed` jest zapisywany jako stan `failed`. */
type SettleOutcome = "done" | "failed" | "stopped" | "crashed";

/** Sposób wznawiania zadania po utracie workera: samoczynne wznowienie albo tylko wybudzenie. */
type Resumable = "auto-resume" | "wake-only";

/** Stany znane tylko rejestrowi workerów; w stanie zadania liczą się jak praca. */
const ROSTER_ONLY_STATES: readonly string[] = ["starting", "resuming", "adopted", "crashed"];

/** Opis nowego zadania, zanim worker zgłosi pierwszy postęp. */
const STARTING_DETAIL = "starting…";

/** Potrzeba zadania, które czeka na pierwszy prompt operatora. */
const AWAITING_PROMPT = "send a prompt to start";

/** Końcówka opisu dopisywana przez widok podczas ponownego uruchamiania workera. */
const RESPAWNING_SUFFIX = "; respawning";

/** Opis zadania rozliczonego po czasie, gdy usługa tła była wyłączona. */
const ENDED_WHILE_OFF = "ended while the background service was off";

/** Rodzaj pracy w toku oznaczający harmonogram sesji. */
const SESSION_CRON = "session_cron";

// --- Kształt stanu zadania ---
/** Zaplanowane wybudzenie zadania: termin, powód, liczba odpaleń i znacznik podtrzymania. */
interface Wake {
  at?: number;
  reason?: string;
  fires: number;
  keepalive?: true;
}

/** Praca w toku zadania: liczba zadań, kolejka, rodzaje pracy i ewentualne wybudzenie. */
interface InFlight {
  tasks: number;
  queued: number;
  kinds: string[];
  drainableMonitors?: number;
  wake?: Wake;
}

/** Proces, który podtrzymuje zadanie przy życiu: pid i czas startu procesu. */
interface KeptBy {
  pid: number;
  procStart?: string;
}

/**
 * Stan zadania w tle zapisywany w pliku stanu zadania. Pole `state` jest napisem, bo plik może
 * zawierać stan nieznany tej wersji; znane wartości wymienia `JobStateName`.
 */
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

/** Progi czasowe rozliczania: okres łaski sieroty i wiek martwej epoki, w milisekundach. */
interface JobThresholds {
  orphanGraceMs: number;
  deadEpochMs: number;
}

// --- Pomocnicze operacje na tekście i obiektach ---
/** Usuwa końcówkę z tekstu, gdy tekst się nią kończy; w przeciwnym razie zwraca tekst bez zmian. */
function stripSuffix(text: string, suffix: string): string {
  return text.endsWith(suffix) ? text.slice(0, text.length - suffix.length) : text;
}

/** Zwraca kopię obiektu bez wskazanych pól opcjonalnych. */
function withoutKeys<T extends object>(value: T, keys: readonly (keyof T)[]): T {
  const copy: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of keys) delete copy[key as string];
  return copy as T;
}

// --- Klasyfikacja stanu ---
/** Zwraca wynik końcowy dla stanu końcowego, a `null` dla każdego innego stanu. */
function outcomeOf(state: string): Outcome | null {
  if (state === "done") return "success";
  if (state === "failed") return "failure";
  if (state === "stopped") return "stopped";
  return null;
}

/** Zwraca, czy stan jest końcowy. */
function isTerminalState(state: string): boolean {
  return outcomeOf(state) !== null;
}

/** Zadanie jest rozliczone, gdy ma stan końcowy i nie ma tempa aktywnego. */
function isSettled(job: Pick<JobState, "state" | "tempo">): boolean {
  return isTerminalState(job.state) && job.tempo !== "active";
}

/** Zadanie jednorazowe: szablon `exec` bez flag ponownego uruchomienia; nigdy niewznawiane. */
function isOneShot(job: Pick<JobState, "template" | "respawnFlags">): boolean {
  return job.template === "exec" && job.respawnFlags.length === 0;
}

/** Zadanie zablokowane, które da się wznowić, czyli zablokowane i niejednorazowe. */
function isBlockedResumable(job: Pick<JobState, "state" | "template" | "respawnFlags">): boolean {
  return job.state === "blocked" && !isOneShot(job);
}

/** Zadanie, które demon może uruchomić ponownie: zaplecze demona i zadanie niejednorazowe. */
function isRespawnable(job: Pick<JobState, "backend" | "template" | "respawnFlags">): boolean {
  return job.backend === "daemon" && !isOneShot(job);
}

/** Zadanie czeka na pierwszy prompt: bez intencji, zablokowane, z potrzebą promptu. */
function isAwaitingFirstPrompt(job: JobState): boolean {
  return (
    job.intent === "" && job.needs === AWAITING_PROMPT && job.tempo === "blocked" && !isSettled(job)
  );
}

/** Zwraca, czy tekst zaczyna polecenie pętli `/loop`, bez względu na wielkość liter i odstępy. */
function startsLoop(text: string | undefined): boolean {
  return text?.trim().toLowerCase().startsWith("/loop") ?? false;
}

/** Zadanie wybudza się samo: ma rutynę, znacznik, harmonogram w toku albo intencję pętli. */
function wakesItself(job: JobState): boolean {
  const hasCron = job.inFlight?.kinds.includes(SESSION_CRON) ?? false;
  const loops = startsLoop(job.intent) || startsLoop(job.initialPrompt);
  return job.routine !== undefined || job.selfWake === true || hasCron || loops;
}

/**
 * Rozstrzyga, czy praca w toku wymaga znacznika samowybudzenia: tylko harmonogram sesji, a przy
 * zapisanym wybudzeniu dopiero po pierwszym odpaleniu i bez podtrzymania.
 */
function shouldSelfWake(inFlight: InFlight | undefined): boolean {
  if (inFlight === undefined || !inFlight.kinds.includes(SESSION_CRON)) return false;
  const wake = inFlight.wake;
  if (wake === undefined) return true;
  return wake.fires >= 1 && wake.keepalive !== true;
}

/** Tempo ze starego zapisu: brak tempa daje `blocked` przy fladze potrzeby, inaczej `idle`. */
function tempoFromLegacy(tempo: Tempo | undefined, needsYou: boolean | undefined): Tempo {
  return tempo ?? (needsYou === true ? "blocked" : "idle");
}

// --- Normalizacja przed zapisem ---
/**
 * Doprowadza stan do postaci zapisywanej: ustawia albo zdejmuje znacznik samowybudzenia oraz
 * ustawia czas ostatniego stanu końcowego zadania rozliczonego i zdejmuje go z nierozliczonego.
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

// --- Nowe zadanie ---
/** Dane nowego zadania podawane przy jego utworzeniu. */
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
 * Tworzy stan nowego zadania: stan pracy, opis startowy, tempo aktywne, zaplecze demona oraz
 * skrót równy pierwszym ośmiu znakom identyfikatora sesji.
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

// --- Rozliczenie zadania ---
/** Opcje rozliczenia: sposób wznawiania zadania po utracie workera. */
interface SettleOptions {
  resumable?: Resumable;
}

/** Wynik rozliczenia: brak zmiany albo nowy stan z informacją, czy była to martwa epoka. */
type SettleResult = { kind: "none" } | { kind: "settled" | "dead-epoch"; job: JobState };

/**
 * Rozlicza zadanie po końcu pracy workera. Nie robi nic, gdy zadania nie ma, jest już rozliczone
 * albo wynik to `failed`, a zadanie jest zablokowane i wznawialne. Zadanie z samoczynnym
 * wznawianiem, które zawiodło dawniej niż wiek martwej epoki, zapisuje jako zatrzymane.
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

/** Wybiera opis rozliczonego zadania zależnie od wyniku i od tego, czy była to martwa epoka. */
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

/** Zwraca znaczniki zebrania zadania przez nadzorcę, zależne od sposobu wznawiania. */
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

// --- Obraz zadania bez żywego workera ---
/**
 * Zwraca obraz zadania do wyświetlenia. Zadanie rozliczone, żywe, podtrzymywane w oczekiwaniu na
 * pierwszy prompt albo młodsze niż okres łaski zostaje bez zmian; pozostałe pokazuje jako sierotę.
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

/** Obraz sieroty: zadanie zablokowane i wznawialne zostaje zablokowane, inne staje się nieudane. */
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
