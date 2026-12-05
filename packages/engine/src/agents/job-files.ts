// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/job-files.ts
// Responsibility:   moduł obsługuje pliki stanu zadań pracujących w tle oraz plik rejestru procesów roboczych. Pliki mogą być uszkodzone lub podmienione, dlatego przed odczytem sprawdzany jest ich typ i rozmiar, a wadliwy rejestr trafia do kwarantanny. Zapisy są atomowe, ograniczone prawami dostępu do konta i grupy pliku oraz wykonywane kolejno w obrębie procesu.
// Dependencies:     operacje systemu plików i ścieżek z bibliotek standardowych; atomowy zapis, zegar i kolejka kluczowana z modułu shared; sprawdzanie rekordów, stan zadania oraz rejestr z modułów sektora agentów.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { lstatSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { lstat, mkdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "@danaco-code-cli/shared/index.ts";
import type { Clock, KeyedQueue } from "@danaco-code-cli/shared/index.ts";
import { isRecord } from "./daemon-protocol.ts";
import { isTerminalState, normalizeForWrite, tempoFromLegacy } from "./job-state.ts";
import type { JobState, Tempo } from "./job-state.ts";
import { emptyRoster, inspectRosterFile, parseRoster, stampRoster } from "./roster.ts";
import type { Roster, RosterRead } from "./roster.ts";

/** To nazwa pliku stanu zadania w katalogu zadania. */
const STATE_FILE = "state.json";

const FILE_MODE = 0o600;

const DIRECTORY_MODE = 0o700;

const ROSTER_QUEUE_KEY = "roster";

function systemCode(failure: unknown): string | undefined {
  const code = (failure as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** To wynik odczytu stanu zadania: powodzenie, brak pliku, odrzucenie z powodem albo błąd odczytu. */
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
 * Rozkłada surową wartość na stan zadania. Zapisy ze starszych wersji nie zawierają tempa ani czasu
 * stanu końcowego, dlatego uzupełniane są ze starszej flagi potrzeby; pola nieznane tej wersji są
 * zachowywane, aby nie utracić danych.
 *
 * @param raw Surowa wartość stanu zadania.
 * @returns Stan zadania albo wartość undefined, gdy wartość jest nieprawidłowa.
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
 * Odczytuje stan zadania z katalogu zadania. Plik niebędący zwykłym plikiem lub przekraczający limit
 * rozmiaru jest odrzucany bez czytania, podobnie jak plik z niepoprawnym formatem JSON; pozostałe
 * błędy odczytu uznawane są za przejściowe.
 *
 * @param jobDirectory Katalog zadania.
 * @param maxBytes Maksymalny dopuszczalny rozmiar pliku w bajtach.
 * @returns Wynik odczytu stanu zadania.
 * @remarks Metoda odczytuje plik z systemu plików.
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

/**
 * Zapisuje stan zadania. Zapis jest atomowy, a zapisy jednego zadania są szeregowane, dzięki czemu
 * plik nie pozostaje niepełny.
 *
 * @param jobDirectory Katalog zadania.
 * @param job Stan zadania do zapisania.
 * @param queue Kolejka szeregująca zapisy według ścieżki.
 * @returns Obietnica zakończenia zapisu.
 * @remarks Metoda zapisuje plik do systemu plików.
 */
function writeJobState(jobDirectory: string, job: JobState, queue: KeyedQueue): Promise<void> {
  const path = join(jobDirectory, STATE_FILE);
  return queue.run(path, async () => {
    const text = JSON.stringify(normalizeForWrite(job), null, 2);
    await writeFileAtomic(path, text, { mode: FILE_MODE });
  });
}

/** To limity pliku rejestru: maksymalny rozmiar w bajtach oraz maksymalna liczba komórek. */
interface RosterLimits {
  maxBytes: number;
  maxCells: number;
}

/** To czynność podjęta wobec pliku rejestru: brak, usunięcie albo kwarantanna. */
type RosterAction = "none" | "removed" | "quarantined";

/** To wynik odczytu pliku rejestru rozszerzony o czynność podjętą wobec pliku. */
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
 * Odczytuje plik rejestru procesów roboczych. Nieczytelny rejestr jest zastępowany pustym ze
 * znacznikiem błędu odczytu, aby nadzorca mógł działać; plik niebędący zwykłym plikiem jest usuwany,
 * a pozostałe wadliwe pliki trafiają do kwarantanny.
 *
 * @param path Ścieżka pliku rejestru.
 * @param supervisorPid Identyfikator procesu nadzorcy.
 * @param now Bieżący znacznik czasu.
 * @param limits Limity pliku rejestru.
 * @returns Wynik odczytu pliku rejestru wraz z podjętą czynnością.
 * @remarks Metoda może usunąć plik albo przenieść go do kwarantanny.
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

/** To zależności aktualizacji rejestru: kolejka, zegar, identyfikator nadzorcy oraz limity. */
interface RosterDeps {
  queue: KeyedQueue;
  clock: Clock;
  supervisorPid: number;
  limits: RosterLimits;
}

/**
 * Aktualizuje plik rejestru procesów roboczych. Zmiany wykonywane są kolejno, a zapis opatrywany
 * identyfikatorem nadzorcy oraz znacznikiem czasu.
 *
 * @param path Ścieżka pliku rejestru.
 * @param change Funkcja wprowadzająca zmianę w rejestrze; brak zwróconej wartości zachowuje rejestr.
 * @param deps Zależności aktualizacji rejestru.
 * @returns Zaktualizowany rejestr procesów roboczych.
 * @remarks Metoda zapisuje plik rejestru do systemu plików.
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

/** To nazwa pliku przyczyny wyjścia zadania w katalogu zadania. */
const EXIT_CAUSE_FILE = "exit-cause";

/** To nazwa pliku szczegółu wyjścia zadania w katalogu zadania. */
const EXIT_DETAIL_FILE = "exit-detail";

/** To limity plików przyczyny i szczegółu wyjścia: maksymalny rozmiar w bajtach oraz maksymalna liczba znaków szczegółu. */
interface ExitFileLimits {
  maxBytes: number;
  maxDetailChars: number;
}

/**
 * Odczytuje i usuwa mały plik. Plik znika po odczycie, a błąd daje wartość undefined, ponieważ treść
 * jest opcjonalna.
 *
 * @param path Ścieżka pliku.
 * @param maxBytes Maksymalny dopuszczalny rozmiar pliku w bajtach.
 * @returns Treść pliku albo wartość undefined, gdy pliku nie ma, jest zbyt duży lub odczyt zawiódł.
 * @remarks Metoda usuwa odczytany plik z systemu plików.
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

/**
 * Odczytuje i usuwa plik przyczyny wyjścia zadania.
 *
 * @param jobDirectory Katalog zadania.
 * @param maxBytes Maksymalny dopuszczalny rozmiar pliku w bajtach.
 * @returns Przyczyna wyjścia albo wartość undefined, gdy jest niedostępna.
 * @remarks Metoda usuwa odczytany plik z systemu plików.
 */
function takeExitCause(jobDirectory: string, maxBytes: number): string | undefined {
  return takeSmallFile(join(jobDirectory, EXIT_CAUSE_FILE), maxBytes);
}

/**
 * Odczytuje i usuwa plik szczegółu wyjścia zadania zgodny z podaną przyczyną. Szczegół zapisany pod
 * inną przyczyną pochodzi z wcześniejszego wyjścia i jest pomijany.
 *
 * @param jobDirectory Katalog zadania.
 * @param cause Przyczyna wyjścia, dla której odczytywany jest szczegół.
 * @param maxBytes Maksymalny dopuszczalny rozmiar pliku w bajtach.
 * @returns Szczegół wyjścia albo wartość undefined, gdy jest niedostępny lub niezgodny z przyczyną.
 * @remarks Metoda usuwa odczytany plik z systemu plików.
 */
function takeExitDetail(jobDirectory: string, cause: string, maxBytes: number): string | undefined {
  const text = takeSmallFile(join(jobDirectory, EXIT_DETAIL_FILE), maxBytes);
  if (!text) return undefined;
  const lineEnd = text.indexOf("\n");
  return lineEnd !== -1 && text.slice(0, lineEnd) === cause ? text.slice(lineEnd + 1) : undefined;
}

/**
 * Usuwa pliki przyczyny oraz szczegółu wyjścia zadania.
 *
 * @param jobDirectory Katalog zadania.
 * @param maxBytes Maksymalny dopuszczalny rozmiar pliku w bajtach.
 * @remarks Metoda usuwa pliki z systemu plików.
 */
function clearExitCause(jobDirectory: string, maxBytes: number): void {
  takeSmallFile(join(jobDirectory, EXIT_CAUSE_FILE), maxBytes);
  takeSmallFile(join(jobDirectory, EXIT_DETAIL_FILE), maxBytes);
}

function replaceFile(path: string, text: string): void {
  rmSync(path, { force: true });
  writeFileSync(path, text, { mode: FILE_MODE, flag: "wx" });
}

/**
 * Zapisuje plik przyczyny wyjścia zadania, zastępując istniejący plik.
 *
 * @param jobDirectory Katalog zadania.
 * @param cause Przyczyna wyjścia do zapisania.
 * @remarks Metoda zapisuje plik do systemu plików; błąd zapisu jest pomijany.
 */
function writeExitCause(jobDirectory: string, cause: string): void {
  try {
    replaceFile(join(jobDirectory, EXIT_CAUSE_FILE), cause);
  } catch {
    return;
  }
}

/**
 * Zapisuje plik szczegółu wyjścia zadania wraz z przyczyną, zastępując istniejący plik. Błąd zapisu
 * jest pomijany, ponieważ proces roboczy kończy pracę i nie ma gdzie go zgłosić.
 *
 * @param jobDirectory Katalog zadania.
 * @param cause Przyczyna wyjścia zapisywana w pierwszym wierszu.
 * @param detail Szczegół wyjścia.
 * @param maxDetailChars Maksymalna dopuszczalna liczba znaków szczegółu.
 * @remarks Metoda zapisuje plik do systemu plików; zbyt długi lub pusty szczegół jest pomijany.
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
