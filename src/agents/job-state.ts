// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Model stanu zadania w tle. Stan zapisany na dysku jest jedynym źródłem prawdy o zadaniu, dlatego
// moduł rozstrzyga na jego podstawie, czy zadanie jest rozliczone lub wznawialne, i opisuje
// zadanie, którego proces roboczy zakończył pracę albo zniknął.

type JobStateName = "working" | "blocked" | "done" | "failed" | "stopped";

type Tempo = "active" | "idle" | "blocked";

type Outcome = "success" | "failure" | "stopped";

/** Wynik `crashed` jest zapisywany jako stan `failed`. */
type SettleOutcome = "done" | "failed" | "stopped" | "crashed";

type Resumable = "auto-resume" | "wake-only";

/** Stany znane tylko rejestrowi procesów roboczych; w stanie zadania liczą się jak praca. */
const ROSTER_ONLY_STATES: readonly string[] = ["starting", "resuming", "adopted", "crashed"];

const STARTING_DETAIL = "starting…";

const AWAITING_PROMPT = "send a prompt to start";

const RESPAWNING_SUFFIX = "; respawning";

const ENDED_WHILE_OFF = "ended while the background service was off";

const SESSION_CRON = "session_cron";

interface Wake {
  at?: number;
  reason?: string;
  fires: number;
  keepalive?: true;
}

interface InFlight {
  tasks: number;
  queued: number;
  kinds: string[];
  drainableMonitors?: number;
  wake?: Wake;
}

interface KeptBy {
  pid: number;
  procStart?: string;
}

/** Pole `state` jest napisem, bo plik może zawierać stan nieznany tej wersji. */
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

/** Okres łaski sieroty i wiek martwej epoki, w milisekundach. */
interface JobThresholds {
  orphanGraceMs: number;
  deadEpochMs: number;
}

function stripSuffix(text: string, suffix: string): string {
  return text.endsWith(suffix) ? text.slice(0, text.length - suffix.length) : text;
}

function withoutKeys<T extends object>(value: T, keys: readonly (keyof T)[]): T {
  const copy: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of keys) delete copy[key as string];
  return copy as T;
}

function outcomeOf(state: string): Outcome | null {
  if (state === "done") return "success";
  if (state === "failed") return "failure";
  if (state === "stopped") return "stopped";
  return null;
}

function isTerminalState(state: string): boolean {
  return outcomeOf(state) !== null;
}

function isSettled(job: Pick<JobState, "state" | "tempo">): boolean {
  return isTerminalState(job.state) && job.tempo !== "active";
}

/** Zadanie jednorazowe (szablon `exec` bez flag ponownego uruchomienia) nie jest wznawiane. */
function isOneShot(job: Pick<JobState, "template" | "respawnFlags">): boolean {
  return job.template === "exec" && job.respawnFlags.length === 0;
}

function isBlockedResumable(job: Pick<JobState, "state" | "template" | "respawnFlags">): boolean {
  return job.state === "blocked" && !isOneShot(job);
}

function isRespawnable(job: Pick<JobState, "backend" | "template" | "respawnFlags">): boolean {
  return job.backend === "daemon" && !isOneShot(job);
}

function isAwaitingFirstPrompt(job: JobState): boolean {
  return (
    job.intent === "" && job.needs === AWAITING_PROMPT && job.tempo === "blocked" && !isSettled(job)
  );
}

function startsLoop(text: string | undefined): boolean {
  return text?.trim().toLowerCase().startsWith("/loop") ?? false;
}

function wakesItself(job: JobState): boolean {
  const hasCron = job.inFlight?.kinds.includes(SESSION_CRON) ?? false;
  const loops = startsLoop(job.intent) || startsLoop(job.initialPrompt);
  return job.routine !== undefined || job.selfWake === true || hasCron || loops;
}

/**
 * Znacznik samowybudzenia dotyczy wyłącznie harmonogramu sesji, a przy zapisanym wybudzeniu
 * dopiero po jego pierwszym odpaleniu i bez podtrzymania.
 */
function shouldSelfWake(inFlight: InFlight | undefined): boolean {
  if (inFlight === undefined || !inFlight.kinds.includes(SESSION_CRON)) return false;
  const wake = inFlight.wake;
  if (wake === undefined) return true;
  return wake.fires >= 1 && wake.keepalive !== true;
}

/** Stary zapis bez tempa daje `blocked` przy ustawionej fladze potrzeby, a w innym razie `idle`. */
function tempoFromLegacy(tempo: Tempo | undefined, needsYou: boolean | undefined): Tempo {
  return tempo ?? (needsYou === true ? "blocked" : "idle");
}

/** Czas ostatniego stanu końcowego ma tylko zadanie rozliczone; z nierozliczonego jest on usuwany. */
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

/** Skrót zadania to pierwsze osiem znaków identyfikatora sesji. */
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

interface SettleOptions {
  resumable?: Resumable;
}

type SettleResult = { kind: "none" } | { kind: "settled" | "dead-epoch"; job: JobState };

/**
 * Zadanie zablokowane i wznawialne nie jest rozliczane po awarii, bo można je wznowić. Zadanie
 * wznawiane samoczynnie, które zawiodło dawniej niż wiek martwej epoki, jest zapisywane jako zatrzymane.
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
 * Zadanie bez żywego procesu roboczego, starsze niż okres łaski i niepodtrzymywane jest pokazywane
 * jako sierota.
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
