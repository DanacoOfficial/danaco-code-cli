// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rejestru workerów w tle. Odpowiada za kształt rejestru prowadzonego przez nadzorcę, ocenę
// żywotności workera, odczyt rejestru z leczeniem i odrzucaniem wadliwych zapisów oraz za adopcję
// workerów, które nie mają jeszcze stanu zadania.

import { AWAITING_PROMPT, ROSTER_ONLY_STATES, isTerminalState } from "./job-state.ts";
import type { Tempo } from "./job-state.ts";
import { PROTOCOL_VERSION, SHORT_ID, isRecord, parseDispatch } from "./daemon-protocol.ts";
import type { Dispatch } from "./daemon-protocol.ts";

// --- Żywotność workera ---
/** Wynik oceny żywotności: żywy albo powód, dla którego worker nie żyje. */
type Liveness = "live" | "dead_pid" | "procstart_mismatch" | "zombie";

/** Sondy systemowe potrzebne do oceny żywotności procesu workera. */
interface LivenessProbe {
  pidAlive(pid: number): boolean;
  procStartMatches(pid: number, procStart: string | undefined): Promise<boolean>;
  isZombie(pid: number): Promise<boolean>;
}

/**
 * Ocenia żywotność workera w ustalonej kolejności: martwy pid, potem niezgodny czas startu procesu
 * (pid przejęty przez inny proces), potem proces zombie; w pozostałych razach worker żyje.
 */
async function classifyLiveness(
  pid: number,
  procStart: string | undefined,
  probe: LivenessProbe,
): Promise<Liveness> {
  if (!probe.pidAlive(pid)) return "dead_pid";
  if (!(await probe.procStartMatches(pid, procStart))) return "procstart_mismatch";
  if (await probe.isZombie(pid)) return "zombie";
  return "live";
}

/** Zwraca, czy worker żyje według pełnej oceny żywotności. */
async function isLiveWorker(
  pid: number,
  procStart: string | undefined,
  probe: LivenessProbe,
): Promise<boolean> {
  return (await classifyLiveness(pid, procStart, probe)) === "live";
}

// --- Rekord workera i rejestr ---
/** Znacznik interaktywności workera: rodzaj i liczniki wiadomości przy pierwszym malowaniu. */
interface InteractiveMark {
  kind: "content_paint" | "prompt_idle";
  msgsLoaded: number;
  msgsInJsonl: number;
  msgsRenderedAtFirstPaint: number;
}

/** Rekord workera w rejestrze: proces, sesja, gniazda, numer próby i zlecenie uruchomienia. */
interface WorkerRecord {
  pid: number;
  procStart?: string;
  sessionId: string;
  rendezvousSock: string;
  ptySock?: string;
  messagingSock?: string;
  cliVersion?: string;
  startedAt: number;
  attempt: number;
  cwd: string;
  worktreePath?: string;
  dispatch: Dispatch;
  pendingRespawn?: "upgrade";
  decModes?: number[];
  firedInteractiveMarks?: InteractiveMark[];
  rvAuth?: string;
  ptyAuth?: string;
  replPid?: number;
  replProcStart?: string;
  extras?: Record<string, unknown>;
}

/** Rejestr workerów: wersja protokołu, pid nadzorcy, stempel czasu i workery według skrótu. */
interface Roster {
  proto: number;
  supervisorPid: number;
  updatedAt: number;
  workers: Record<string, WorkerRecord>;
  parseFailed?: boolean;
}

/** Rejestr w postaci zapisu: stempel i spłaszczone rekordy workerów. */
interface StampedRoster {
  proto: number;
  supervisorPid: number;
  updatedAt: number;
  workers: Record<string, Record<string, unknown>>;
}

/** Tworzy pusty rejestr z bieżącym pid nadzorcy i stemplem czasu. */
function emptyRoster(supervisorPid: number, now: number): Roster {
  return { proto: PROTOCOL_VERSION, supervisorPid, updatedAt: now, workers: {} };
}

/** Spłaszcza rekord workera do zapisu: klucze nieznane tej wersji wracają na poziom rekordu. */
function flattenWorker(worker: WorkerRecord): Record<string, unknown> {
  const { extras, ...known } = worker;
  return { ...extras, ...known };
}

/**
 * Przygotowuje rejestr do zapisu: zdejmuje znacznik błędu odczytu, stempluje pid oraz czas i
 * spłaszcza rekordy workerów razem z kluczami nieznanymi tej wersji.
 */
function stampRoster(roster: Roster, supervisorPid: number, now: number): StampedRoster {
  const workers: Record<string, Record<string, unknown>> = {};
  for (const [short, worker] of Object.entries(roster.workers)) {
    workers[short] = flattenWorker(worker);
  }
  return { proto: roster.proto, supervisorPid, updatedAt: now, workers };
}

// --- Kontrola pliku rejestru ---
/** Decyzja o pliku rejestru: czytać, usunąć albo odłożyć do kwarantanny. */
type FileVerdict = "proceed" | "remove" | "quarantine";

/** Plik, który nie jest zwykłym plikiem, usuwa; zwykły plik ponad limit odkłada do kwarantanny. */
function inspectRosterFile(isFile: boolean, size: number, maxBytes: number): FileVerdict {
  if (!isFile) return "remove";
  return size > maxBytes ? "quarantine" : "proceed";
}

// --- Odczyt rejestru ---
/** Wynik odczytu rejestru: rejestr, wyleczone pola stempla i liczba osieroconych workerów. */
interface RosterRead {
  roster: Roster;
  healed: string[];
  orphaned: number;
}

/** Zwraca napis z pola albo `undefined`, gdy pole nie jest napisem. */
function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Nazwy pól rekordu workera znane tej wersji; pozostałe klucze zapisu są przenoszone bez zmian. */
const KNOWN_WORKER_FIELDS: readonly string[] = [
  "pid",
  "procStart",
  "sessionId",
  "rendezvousSock",
  "ptySock",
  "messagingSock",
  "cliVersion",
  "startedAt",
  "attempt",
  "cwd",
  "worktreePath",
  "dispatch",
  "pendingRespawn",
  "decModes",
  "firedInteractiveMarks",
  "rvAuth",
  "ptyAuth",
  "replPid",
  "replProcStart",
];

/** Rodzaje znaczników interaktywności zgłaszanych przez workera. */
const MARK_KINDS: readonly string[] = ["content_paint", "prompt_idle"];

/** Zwraca, czy wartość jest nieujemną liczbą całkowitą. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Odczytuje znacznik interaktywności; zwraca `undefined` przy błędnym rodzaju albo liczniku. */
function parseInteractiveMark(raw: unknown): InteractiveMark | undefined {
  if (!isRecord(raw) || typeof raw.kind !== "string" || !MARK_KINDS.includes(raw.kind)) {
    return undefined;
  }
  if (!isCount(raw.msgsLoaded) || !isCount(raw.msgsInJsonl)) return undefined;
  if (!isCount(raw.msgsRenderedAtFirstPaint)) return undefined;
  return {
    kind: raw.kind as InteractiveMark["kind"],
    msgsLoaded: raw.msgsLoaded,
    msgsInJsonl: raw.msgsInJsonl,
    msgsRenderedAtFirstPaint: raw.msgsRenderedAtFirstPaint,
  };
}

/** Odczytuje listę znaczników: pomija błędne pozycje i zostawia najwyżej dwie pierwsze. */
function parseMarks(raw: unknown): InteractiveMark[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const marks: InteractiveMark[] = [];
  for (const item of raw) {
    const mark = parseInteractiveMark(item);
    if (mark) marks.push(mark);
  }
  return marks.slice(0, 2);
}

/** Zbiera klucze zapisu nieznane tej wersji, żeby przenieść je do kolejnego zapisu rejestru. */
function unknownWorkerFields(raw: Record<string, unknown>): Record<string, unknown> | undefined {
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!KNOWN_WORKER_FIELDS.includes(key)) extras[key] = value;
  }
  return Object.keys(extras).length > 0 ? extras : undefined;
}

/**
 * Odczytuje pola dodatkowe rekordu workera: tryby terminala, znaczniki interaktywności,
 * uwierzytelnienie gniazd, proces sesji i klucze nieznane. Błędny typ pola daje `null`.
 */
function parseWorkerExtras(raw: Record<string, unknown>): Partial<WorkerRecord> | null {
  const modes = raw.decModes;
  const modesValid =
    modes === undefined ||
    (Array.isArray(modes) && modes.every((mode) => typeof mode === "number"));
  if (!modesValid) return null;
  if (raw.rvAuth !== undefined && typeof raw.rvAuth !== "string") return null;
  if (raw.ptyAuth !== undefined && typeof raw.ptyAuth !== "string") return null;
  if (raw.replPid !== undefined && typeof raw.replPid !== "number") return null;
  if (raw.replProcStart !== undefined && typeof raw.replProcStart !== "string") return null;
  const marks = parseMarks(raw.firedInteractiveMarks);
  const extras = unknownWorkerFields(raw);
  return {
    ...(Array.isArray(modes) ? { decModes: modes as number[] } : {}),
    ...(marks ? { firedInteractiveMarks: marks } : {}),
    ...(typeof raw.rvAuth === "string" ? { rvAuth: raw.rvAuth } : {}),
    ...(typeof raw.ptyAuth === "string" ? { ptyAuth: raw.ptyAuth } : {}),
    ...(typeof raw.replPid === "number" ? { replPid: raw.replPid } : {}),
    ...(typeof raw.replProcStart === "string" ? { replProcStart: raw.replProcStart } : {}),
    ...(extras ? { extras } : {}),
  };
}

/** Odczytuje rekord workera; zwraca `undefined`, gdy brakuje pola wymaganego albo zlecenia. */
function parseWorker(raw: unknown, maxCells: number): WorkerRecord | undefined {
  if (!isRecord(raw)) return undefined;
  const dispatch = parseDispatch(raw.dispatch, maxCells);
  if (typeof raw.pid !== "number" || typeof raw.sessionId !== "string") return undefined;
  if (!dispatch) return undefined;
  if (typeof raw.rendezvousSock !== "string" || typeof raw.cwd !== "string") return undefined;
  if (typeof raw.startedAt !== "number" || typeof raw.attempt !== "number") return undefined;
  const procStart = optionalString(raw.procStart);
  const ptySock = optionalString(raw.ptySock);
  const messagingSock = optionalString(raw.messagingSock);
  const cliVersion = optionalString(raw.cliVersion);
  const worktreePath = optionalString(raw.worktreePath);
  const extras = parseWorkerExtras(raw);
  if (!extras) return undefined;
  return {
    pid: raw.pid,
    sessionId: raw.sessionId,
    rendezvousSock: raw.rendezvousSock,
    startedAt: raw.startedAt,
    attempt: raw.attempt,
    cwd: raw.cwd,
    dispatch,
    ...(procStart !== undefined ? { procStart } : {}),
    ...(ptySock !== undefined ? { ptySock } : {}),
    ...(messagingSock !== undefined ? { messagingSock } : {}),
    ...(cliVersion !== undefined ? { cliVersion } : {}),
    ...(worktreePath !== undefined ? { worktreePath } : {}),
    ...(raw.pendingRespawn === "upgrade" ? { pendingRespawn: "upgrade" as const } : {}),
    ...extras,
  };
}

/** Liczy workery w surowym zapisie rejestru; błędny kształt daje zero. */
function countWorkers(raw: unknown): number {
  if (!isRecord(raw) || !isRecord(raw.workers)) return 0;
  return Object.keys(raw.workers).length;
}

/** Odczytuje workery rejestru; zwraca `undefined` przy błędnym skrócie albo błędnym rekordzie. */
function parseWorkers(raw: unknown, maxCells: number): Record<string, WorkerRecord> | undefined {
  if (!isRecord(raw)) return undefined;
  const workers: Record<string, WorkerRecord> = {};
  for (const [short, value] of Object.entries(raw)) {
    const worker = SHORT_ID.test(short) ? parseWorker(value, maxCells) : undefined;
    if (!worker) return undefined;
    workers[short] = worker;
  }
  return workers;
}

/**
 * Odczytuje rejestr z surowego zapisu. Błędny zapis zastępuje pustym rejestrem ze znacznikiem błędu
 * i liczbą osieroconych workerów; nieskończone pola stempla leczy do zera i zgłasza ich nazwy.
 */
function parseRoster(
  raw: unknown,
  supervisorPid: number,
  now: number,
  maxCells: number,
): RosterRead {
  const failed: RosterRead = {
    roster: { ...emptyRoster(supervisorPid, now), parseFailed: true },
    healed: [],
    orphaned: countWorkers(raw),
  };
  if (!isRecord(raw) || raw.proto !== PROTOCOL_VERSION) return failed;
  const workers = parseWorkers(raw.workers, maxCells);
  if (!workers) return failed;
  const healed = ["supervisorPid", "updatedAt"].filter((name) => !Number.isFinite(raw[name]));
  const stamp = (name: string): number => (Number.isFinite(raw[name]) ? (raw[name] as number) : 0);
  const roster: Roster = {
    proto: PROTOCOL_VERSION,
    supervisorPid: stamp("supervisorPid"),
    updatedAt: stamp("updatedAt"),
    workers,
  };
  return { roster, healed, orphaned: 0 };
}

// --- Adopcja workerów bez stanu zadania ---
/** Wpis listy workerów zgłoszony przez demona, rozważany do adopcji. */
interface RosterEntry {
  short: string;
  pid: number;
  source?: string;
  dying?: boolean;
  state: string;
  tempo: Tempo;
  needs?: string;
  routine?: string;
}

/** Worker usunięty z adopcji wraz z powodem, dla którego nie żyje. */
interface PrunedWorker {
  short: string;
  reason: Liveness;
}

/**
 * Wybiera kandydatów do adopcji: poprawny skrót, brak stanu zadania, źródło inne niż zapasowy
 * worker i brak znacznika zamykania.
 */
function adoptionCandidates(
  entries: readonly RosterEntry[],
  known: ReadonlySet<string>,
): RosterEntry[] {
  return entries.filter(
    (entry) =>
      SHORT_ID.test(entry.short) &&
      !known.has(entry.short) &&
      entry.source !== "spare" &&
      entry.dying !== true,
  );
}

/** Dzieli kandydatów według żywotności: żywych do adopcji, pozostałych do usunięcia z powodem. */
function partitionByLiveness(
  candidates: readonly RosterEntry[],
  liveness: readonly Liveness[],
): { adopt: RosterEntry[]; pruned: PrunedWorker[] } {
  const adopt: RosterEntry[] = [];
  const pruned: PrunedWorker[] = [];
  candidates.forEach((entry, index) => {
    const verdict = liveness[index] ?? "dead_pid";
    if (verdict === "live") adopt.push(entry);
    else pruned.push({ short: entry.short, reason: verdict });
  });
  return { adopt, pruned };
}

/**
 * Wyznacza tempo adoptowanego workera. Aktywny worker w pracy albo w stanie przejściowym staje się
 * bezczynny, gdy wykonuje rutynę, a w przeciwnym razie zablokowany w oczekiwaniu na prompt;
 * pozostałe zachowują swoje tempo i potrzebę.
 */
function adoptedTempo(entry: RosterEntry): { tempo: Tempo; needs?: string } {
  const working = entry.state === "running" || ROSTER_ONLY_STATES.includes(entry.state);
  if (entry.tempo === "active" && working) {
    if (entry.routine !== undefined) return { tempo: "idle" };
    return { tempo: "blocked", needs: AWAITING_PROMPT };
  }
  return { tempo: entry.tempo, ...(entry.needs !== undefined ? { needs: entry.needs } : {}) };
}

/** Stan adoptowanego zadania: stany przejściowe rejestru zapisuje jako pracę, inne bez zmian. */
function adoptedState(state: string): string {
  return ROSTER_ONLY_STATES.includes(state) ? "working" : state;
}

/** Zwraca, czy adoptowane zadanie dostaje pustą pracę w toku, czyli czy jego stan jest końcowy. */
function adoptedHasEmptyInFlight(state: string): boolean {
  return isTerminalState(state);
}

export {
  classifyLiveness,
  isLiveWorker,
  emptyRoster,
  stampRoster,
  inspectRosterFile,
  parseInteractiveMark,
  parseWorker,
  parseRoster,
  adoptionCandidates,
  partitionByLiveness,
  adoptedTempo,
  adoptedState,
  adoptedHasEmptyInFlight,
};
export type {
  Liveness,
  LivenessProbe,
  InteractiveMark,
  WorkerRecord,
  Roster,
  StampedRoster,
  FileVerdict,
  RosterRead,
  RosterEntry,
  PrunedWorker,
};
