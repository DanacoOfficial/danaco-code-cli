// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pliki stanu zadań w tle i rejestr procesów roboczych. Pliki mogą być uszkodzone lub podmienione,
// więc przed odczytem sprawdzany jest ich typ i rozmiar, a wadliwy rejestr trafia do kwarantanny.
// Zapisy są atomowe, dostępne tylko dla konta pliku i wykonywane kolejno w obrębie procesu.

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

const STATE_FILE = "state.json";

const FILE_MODE = 0o600;

const DIRECTORY_MODE = 0o700;

const ROSTER_QUEUE_KEY = "roster";

function systemCode(failure: unknown): string | undefined {
  const code = (failure as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

type JobRead =
  | { kind: "ok"; job: JobState }
  | { kind: "absent" }
  | { kind: "rejected"; reason: string }
  | { kind: "unreadable"; code: string | undefined };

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

function knownTempo(value: unknown): Tempo | undefined {
  return value === "active" || value === "idle" || value === "blocked" ? value : undefined;
}

/**
 * Zapisy ze starszych wersji nie mają tempa ani czasu stanu końcowego, więc są uzupełniane
 * ze starej flagi potrzeby. Pola nieznane tej wersji są zachowywane, aby nie gubić danych.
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
 * Plik, który nie jest zwykłym plikiem lub przekracza limit rozmiaru, jest odrzucany bez czytania,
 * podobnie jak plik z niepoprawnym JSON. Pozostałe błędy odczytu są uznawane za przejściowe.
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

/** Zapis jest atomowy, a zapisy jednego zadania są szeregowane, więc plik nie bywa niepełny. */
function writeJobState(jobDirectory: string, job: JobState, queue: KeyedQueue): Promise<void> {
  const path = join(jobDirectory, STATE_FILE);
  return queue.run(path, async () => {
    const text = JSON.stringify(normalizeForWrite(job), null, 2);
    await writeFileAtomic(path, text, { mode: FILE_MODE });
  });
}

interface RosterLimits {
  maxBytes: number;
  maxCells: number;
}

type RosterAction = "none" | "removed" | "quarantined";

interface RosterFileRead extends RosterRead {
  action: RosterAction;
}

/** Wadliwy plik jest zachowywany pod nazwą z końcówką `.corrupt.<czas>` na potrzeby diagnozy. */
async function quarantine(path: string, now: number): Promise<void> {
  await rename(path, path + ".corrupt." + now).catch(() => {});
}

function failedRead(supervisorPid: number, now: number, action: RosterAction): RosterFileRead {
  const roster: Roster = { ...emptyRoster(supervisorPid, now), parseFailed: true };
  return { roster, healed: [], orphaned: -1, action };
}

/**
 * Nieczytelny rejestr jest zastępowany pustym, ze znacznikiem błędu odczytu, aby demon mógł działać.
 * Plik niebędący zwykłym plikiem jest usuwany, a pozostałe wadliwe trafiają do kwarantanny.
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

interface RosterDeps {
  queue: KeyedQueue;
  clock: Clock;
  supervisorPid: number;
  limits: RosterLimits;
}

/** Zmiany rejestru są wykonywane kolejno, a zapis jest opatrywany identyfikatorem nadzorcy i czasem. */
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

const EXIT_CAUSE_FILE = "exit-cause";

const EXIT_DETAIL_FILE = "exit-detail";

interface ExitFileLimits {
  maxBytes: number;
  maxDetailChars: number;
}

/** Plik znika po odczycie. Błąd daje `undefined`, bo przyczyna wyjścia jest opcjonalna. */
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

function takeExitCause(jobDirectory: string, maxBytes: number): string | undefined {
  return takeSmallFile(join(jobDirectory, EXIT_CAUSE_FILE), maxBytes);
}

/** Szczegół z innej przyczyny niż podana pochodzi z wcześniejszego wyjścia, więc jest pomijany. */
function takeExitDetail(jobDirectory: string, cause: string, maxBytes: number): string | undefined {
  const text = takeSmallFile(join(jobDirectory, EXIT_DETAIL_FILE), maxBytes);
  if (!text) return undefined;
  const lineEnd = text.indexOf("\n");
  return lineEnd !== -1 && text.slice(0, lineEnd) === cause ? text.slice(lineEnd + 1) : undefined;
}

function clearExitCause(jobDirectory: string, maxBytes: number): void {
  takeSmallFile(join(jobDirectory, EXIT_CAUSE_FILE), maxBytes);
  takeSmallFile(join(jobDirectory, EXIT_DETAIL_FILE), maxBytes);
}

function replaceFile(path: string, text: string): void {
  rmSync(path, { force: true });
  writeFileSync(path, text, { mode: FILE_MODE, flag: "wx" });
}

function writeExitCause(jobDirectory: string, cause: string): void {
  try {
    replaceFile(join(jobDirectory, EXIT_CAUSE_FILE), cause);
  } catch {
    return;
  }
}

/** Błąd zapisu jest pomijany, ponieważ proces roboczy kończy pracę i nie ma już gdzie go zgłosić. */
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
