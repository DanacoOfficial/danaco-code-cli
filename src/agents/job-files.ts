// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł plików zadań w tle. Odpowiada za odczyt i zapis pliku stanu zadania oraz rejestru
// workerów: kontrolę pliku przed odczytem, odrzucanie i kwarantannę wadliwych zapisów, zapis
// atomowy z prawami tylko dla właściciela i szeregowanie zapisów w jednym procesie.

import { lstatSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { lstat, mkdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "../shared/index.ts";
import type { Clock, KeyedQueue } from "../shared/index.ts";
import { isRecord } from "./daemon-protocol.ts";
import { isTerminalState, normalizeForWrite, tempoFromLegacy } from "./job-state.ts";
import type { JobState, Tempo } from "./job-state.ts";
import { emptyRoster, inspectRosterFile, parseRoster, stampRoster } from "./roster.ts";
import type { Roster, RosterRead } from "./roster.ts";

// --- Nazwy i prawa plików ---
/** Nazwa pliku stanu w katalogu zadania. */
const STATE_FILE = "state.json";

/** Prawa pliku stanu i rejestru: odczyt i zapis tylko dla właściciela. */
const FILE_MODE = 0o600;

/** Prawa katalogu rejestru: dostęp tylko dla właściciela. */
const DIRECTORY_MODE = 0o700;

/** Klucz kolejki zapisów rejestru workerów. */
const ROSTER_QUEUE_KEY = "roster";

/** Zwraca kod błędu systemowego wyjątku albo `undefined`. */
function systemCode(failure: unknown): string | undefined {
  const code = (failure as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

// --- Odczyt stanu zadania ---
/** Wynik odczytu stanu: stan, brak pliku, plik odrzucony z powodem albo błąd przejściowy. */
type JobRead =
  | { kind: "ok"; job: JobState }
  | { kind: "absent" }
  | { kind: "rejected"; reason: string }
  | { kind: "unreadable"; code: string | undefined };

/** Pola wymagane w pliku stanu; każde musi być napisem. */
const REQUIRED_TEXT_FIELDS: readonly string[] = [
  "state",
  "detail",
  "template",
  "intent",
  "sessionId",
  "cwd",
  "createdAt",
  "updatedAt",
];

/** Zwraca tempo z zapisu, gdy jest znaną wartością, a `undefined` w przeciwnym razie. */
function knownTempo(value: unknown): Tempo | undefined {
  return value === "active" || value === "idle" || value === "blocked" ? value : undefined;
}

/**
 * Odczytuje stan zadania z surowego zapisu. Wymaga pól tekstowych stanu; brakujące tempo wyprowadza
 * ze starej flagi potrzeby, zaplecze zawsze ustawia na `daemon`, a brakujący czas ostatniego stanu
 * końcowego uzupełnia dla zadania rozliczonego. Pola nieznane tej wersji zachowuje bez zmian.
 */
function parseJobState(raw: unknown): JobState | undefined {
  if (!isRecord(raw)) return undefined;
  if (REQUIRED_TEXT_FIELDS.some((name) => typeof raw[name] !== "string")) return undefined;
  const flags = raw.respawnFlags ?? [];
  const flagsValid = Array.isArray(flags) && flags.every((flag) => typeof flag === "string");
  if (!flagsValid) return undefined;
  const first = raw.firstTerminalAt ?? null;
  if (first !== null && typeof first !== "string") return undefined;
  const { needs_you: needsYou, ...rest } = raw;
  const tempo = tempoFromLegacy(knownTempo(raw.tempo), needsYou === true);
  const job = {
    ...rest,
    tempo,
    respawnFlags: flags,
    firstTerminalAt: first,
    backend: "daemon",
  } as unknown as JobState;
  const settled = isTerminalState(job.state) && tempo !== "active";
  if (job.lastTerminalAt === undefined && settled) {
    return { ...job, lastTerminalAt: job.firstTerminalAt || job.updatedAt };
  }
  return job;
}

/**
 * Czyta stan zadania z katalogu zadania. Brak pliku zgłasza jako nieobecność; plik, który nie jest
 * zwykłym plikiem albo przekracza limit rozmiaru, odrzuca bez czytania; błędną treść odrzuca, a
 * pozostałe błędy odczytu zgłasza jako przejściowe.
 */
async function readJobState(jobDirectory: string, maxBytes: number): Promise<JobRead> {
  const path = join(jobDirectory, STATE_FILE);
  try {
    const info = await lstat(path);
    if (!info.isFile()) return { kind: "rejected", reason: "not a regular file" };
    if (info.size > maxBytes) return { kind: "rejected", reason: "too large" };
    const raw: unknown = JSON.parse(await readFile(path, "utf8"));
    const job = parseJobState(raw);
    return job ? { kind: "ok", job } : { kind: "rejected", reason: "schema validation failed" };
  } catch (failure) {
    if (systemCode(failure) === "ENOENT") return { kind: "absent" };
    if (failure instanceof SyntaxError) return { kind: "rejected", reason: "not valid JSON" };
    return { kind: "unreadable", code: systemCode(failure) };
  }
}

// --- Zapis stanu zadania ---
/**
 * Zapisuje stan zadania do katalogu zadania. Przed zapisem doprowadza stan do postaci zapisywanej,
 * zapisuje atomowo z prawami tylko dla właściciela, a zapisy tego samego zadania szereguje.
 */
function writeJobState(jobDirectory: string, job: JobState, queue: KeyedQueue): Promise<void> {
  const path = join(jobDirectory, STATE_FILE);
  return queue.run(path, async () => {
    const text = JSON.stringify(normalizeForWrite(job), null, 2);
    await writeFileAtomic(path, text, { mode: FILE_MODE });
  });
}

// --- Odczyt rejestru workerów ---
/** Limity odczytu rejestru: rozmiar pliku i limit komórek terminala w zleceniach. */
interface RosterLimits {
  maxBytes: number;
  maxCells: number;
}

/** Co zrobiono z wadliwym plikiem rejestru: nic, usunięto albo odłożono do kwarantanny. */
type RosterAction = "none" | "removed" | "quarantined";

/** Wynik odczytu pliku rejestru: rejestr, wyleczone pola, osierocone workery i los pliku. */
interface RosterFileRead extends RosterRead {
  action: RosterAction;
}

/** Przenosi wadliwy plik rejestru pod nazwę z końcówką `.corrupt.<czas>`. */
async function quarantine(path: string, now: number): Promise<void> {
  await rename(path, path + ".corrupt." + now).catch(() => {});
}

/** Buduje wynik dla nieczytelnego rejestru: pusty rejestr ze znacznikiem błędu odczytu. */
function failedRead(supervisorPid: number, now: number, action: RosterAction): RosterFileRead {
  const roster: Roster = { ...emptyRoster(supervisorPid, now), parseFailed: true };
  return { roster, healed: [], orphaned: -1, action };
}

/**
 * Czyta plik rejestru workerów. Brak pliku daje pusty rejestr; plik, który nie jest zwykłym
 * plikiem, usuwa; plik ponad limit, o błędnej treści albo nieprzechodzący kontroli odkłada do
 * kwarantanny. W każdym z tych przypadków zwraca pusty rejestr ze znacznikiem błędu odczytu.
 */
async function readRosterFile(
  path: string,
  supervisorPid: number,
  now: number,
  limits: RosterLimits,
): Promise<RosterFileRead> {
  let raw: unknown;
  try {
    const info = await lstat(path);
    const verdict = inspectRosterFile(info.isFile(), info.size, limits.maxBytes);
    if (verdict === "remove") {
      await rm(path, { recursive: true, force: true }).catch(() => {});
      return failedRead(supervisorPid, now, "removed");
    }
    if (verdict === "quarantine") {
      await quarantine(path, now);
      return failedRead(supervisorPid, now, "quarantined");
    }
    raw = JSON.parse(await readFile(path, "utf8"));
  } catch (failure) {
    if (systemCode(failure) === "ENOENT") {
      return { roster: emptyRoster(supervisorPid, now), healed: [], orphaned: 0, action: "none" };
    }
    await quarantine(path, now);
    return failedRead(supervisorPid, now, "quarantined");
  }
  const read = parseRoster(raw, supervisorPid, now, limits.maxCells);
  if (read.roster.parseFailed) {
    await quarantine(path, now);
    return { ...read, action: "quarantined" };
  }
  return { ...read, action: "none" };
}

// --- Zmiana rejestru workerów ---
/** Zależności zmiany rejestru: kolejka zapisów, zegar, pid nadzorcy i limity odczytu. */
interface RosterDeps {
  queue: KeyedQueue;
  clock: Clock;
  supervisorPid: number;
  limits: RosterLimits;
}

/**
 * Zmienia rejestr workerów: czyta go, stosuje zmianę, stempluje pid nadzorcy i czas, po czym
 * zapisuje atomowo z prawami tylko dla właściciela. Zmiany rejestru wykonują się jedna po drugiej.
 */
function updateRoster(
  path: string,
  change: (roster: Roster) => Roster | void,
  deps: RosterDeps,
): Promise<Roster> {
  return deps.queue.run(ROSTER_QUEUE_KEY, async () => {
    const now = deps.clock.now();
    const current = (await readRosterFile(path, deps.supervisorPid, now, deps.limits)).roster;
    const changed = change(current) ?? current;
    const stampedAt = deps.clock.now();
    const stamped = stampRoster(changed, deps.supervisorPid, stampedAt);
    await mkdir(dirname(path), { recursive: true, mode: DIRECTORY_MODE }).catch(() => {});
    await writeFileAtomic(path, JSON.stringify(stamped, null, 2), { mode: FILE_MODE });
    return {
      proto: changed.proto,
      supervisorPid: deps.supervisorPid,
      updatedAt: stampedAt,
      workers: changed.workers,
    };
  });
}

// --- Pliki przyczyny wyjścia workera ---
/** Nazwa pliku z przyczyną wyjścia workera w katalogu zadania. */
const EXIT_CAUSE_FILE = "exit-cause";

/** Nazwa pliku ze szczegółem przyczyny wyjścia workera w katalogu zadania. */
const EXIT_DETAIL_FILE = "exit-detail";

/** Limity plików przyczyny wyjścia: rozmiar czytanego pliku i długość zapisywanego szczegółu. */
interface ExitFileLimits {
  maxBytes: number;
  maxDetailChars: number;
}

/**
 * Odbiera mały plik tekstowy: czyta go i usuwa. Wpis, który nie jest zwykłym plikiem albo
 * przekracza limit, usuwa bez czytania; każdy błąd daje `undefined`.
 */
function takeSmallFile(path: string, maxBytes: number): string | undefined {
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.size > maxBytes) {
      rmSync(path, { recursive: true, force: true });
      return undefined;
    }
    const text = readFileSync(path, "utf8");
    unlinkSync(path);
    return text;
  } catch {
    return undefined;
  }
}

/** Odbiera przyczynę wyjścia zapisaną przez workera; plik znika po odczycie. */
function takeExitCause(jobDirectory: string, maxBytes: number): string | undefined {
  return takeSmallFile(join(jobDirectory, EXIT_CAUSE_FILE), maxBytes);
}

/**
 * Odbiera szczegół przyczyny wyjścia. Pierwszy wiersz pliku musi być równy podanej przyczynie;
 * w przeciwnym razie szczegół dotyczy innego wyjścia i jest pomijany.
 */
function takeExitDetail(jobDirectory: string, cause: string, maxBytes: number): string | undefined {
  const text = takeSmallFile(join(jobDirectory, EXIT_DETAIL_FILE), maxBytes);
  if (!text) return undefined;
  const lineEnd = text.indexOf("\n");
  return lineEnd !== -1 && text.slice(0, lineEnd) === cause ? text.slice(lineEnd + 1) : undefined;
}

/** Usuwa pliki przyczyny wyjścia przed kolejnym startem workera. */
function clearExitCause(jobDirectory: string, maxBytes: number): void {
  takeSmallFile(join(jobDirectory, EXIT_CAUSE_FILE), maxBytes);
  takeSmallFile(join(jobDirectory, EXIT_DETAIL_FILE), maxBytes);
}

/** Zapisuje plik od nowa z prawami tylko dla właściciela; istniejący wpis usuwa. */
function replaceFile(path: string, text: string): void {
  rmSync(path, { force: true });
  writeFileSync(path, text, { mode: FILE_MODE, flag: "wx" });
}

/** Zapisuje przyczynę wyjścia po stronie workera; błąd zapisu jest pomijany. */
function writeExitCause(jobDirectory: string, cause: string): void {
  try {
    replaceFile(join(jobDirectory, EXIT_CAUSE_FILE), cause);
  } catch {
    return;
  }
}

/**
 * Zapisuje szczegół przyczyny wyjścia po stronie workera: pierwszy wiersz to przyczyna, dalej
 * szczegół. Pusty albo zbyt długi szczegół nie jest zapisywany, a błąd zapisu jest pomijany.
 */
function writeExitDetail(
  jobDirectory: string,
  cause: string,
  detail: string,
  maxDetailChars: number,
): void {
  const text = detail.trim();
  if (!text || text.length > maxDetailChars) return;
  try {
    replaceFile(join(jobDirectory, EXIT_DETAIL_FILE), cause + "\n" + text);
  } catch {
    return;
  }
}

export {
  STATE_FILE,
  EXIT_CAUSE_FILE,
  EXIT_DETAIL_FILE,
  parseJobState,
  readJobState,
  writeJobState,
  readRosterFile,
  updateRoster,
  takeExitCause,
  takeExitDetail,
  clearExitCause,
  writeExitCause,
  writeExitDetail,
};
export type {
  JobRead,
  RosterLimits,
  RosterAction,
  RosterFileRead,
  RosterDeps,
  ExitFileLimits,
};
