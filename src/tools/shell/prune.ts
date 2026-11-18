// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł sprzątania zadań. Odpowiada za usuwanie zakończonych zadań na żądanie (purge) oraz po
// `JOBS_KEEP_DAYS` dobach we wszystkich sesjach katalogu zadań razem z nieużywanymi migawkami
// stanu powłok.

import fs from "node:fs";
import path from "node:path";
import { fileMtime, safeName } from "./files.ts";
import { isJobId, jobFromDirectory } from "./job.ts";
import type { Job } from "./job.ts";

// --- Kontrakt menedżera potrzebny sprzątaniu ---
/** Część menedżera używana przez sprzątanie: katalogi, sesja, odczyt stanu i czas. */
interface PruneHost {
  jobsDir: string;
  session: string;
  keepDays: number;
  now(): number;
  listJobs(): Job[];
  refresh(job: Job): Job;
  forget(jobId: string): void;
}

// --- Usuwanie na żądanie ---
/**
 * Usuwa zakończone zadania sesji starsze niż `olderThanSeconds` (liczone od końca); zwraca liczbę.
 */
function purgeJobs(host: PruneHost, olderThanSeconds = 0): number {
  let removed = 0;
  const now = host.now();
  for (const job of host.listJobs()) {
    if (job.finished && now - (job.ended ?? fileMtime(job.directory)) >= olderThanSeconds * 1000) {
      fs.rmSync(job.directory, { recursive: true, force: true });
      host.forget(job.jobId);
      removed++;
    }
  }
  return removed;
}

// --- Sprzątanie po czasie ---
/**
 * Usuwa katalogi migawek `shells/<nazwa>`, w których żaden plik nie zmieniał się od `limit`; pusty
 * `shells` też.
 */
function pruneShells(directory: string, limit: number): void {
  for (const name of fs.readdirSync(directory)) {
    const target = path.join(directory, name);
    if (!fs.statSync(target).isDirectory()) continue;
    const newest = Math.max(fs.statSync(target).mtimeMs, ...fs.readdirSync(target).map((item) => fileMtime(path.join(target, item))));
    if (newest < limit) fs.rmSync(target, { recursive: true, force: true });
  }
  try {
    fs.rmdirSync(directory);
  } catch {
    return;
  }
}

/**
 * Usuwa jeden wpis katalogu sesji starszy niż `limit`; zwraca liczbę usuniętych zadań (0 albo 1).
 */
function pruneEntry(host: PruneHost, target: string, name: string, limit: number): number {
  if (name === "shells" && fs.statSync(target).isDirectory()) {
    pruneShells(target, limit);
    return 0;
  }
  if (!isJobId(name)) {
    if (fs.statSync(target).isFile() && fs.statSync(target).mtimeMs < limit) fs.unlinkSync(target);
    return 0;
  }
  const job = jobFromDirectory(target);
  let expired: boolean;
  if (job === null) expired = fileMtime(target) < limit;
  else {
    host.refresh(job);
    expired = job.finished && (job.ended ?? fileMtime(target)) < limit;
  }
  if (expired) fs.rmSync(target, { recursive: true, force: true });
  return expired ? 1 : 0;
}

/**
 * Sprzątanie po `keepDays`: zakończone zadania wszystkich sesji z katalogu (tylko katalogi
 * własnego konta), pliki pomocnicze i migawki; puste katalogi obcych sesji są usuwane, katalog
 * bieżącej sesji zostaje. `keepDays ≤ 0` wyłącza sprzątanie.
 */
function pruneOld(host: PruneHost): number {
  if (host.keepDays <= 0) return 0;
  const limit = host.now() - host.keepDays * 86400 * 1000;
  let removed = 0;
  let sessions: string[];
  try {
    sessions = fs.readdirSync(host.jobsDir);
  } catch {
    return 0;
  }
  for (const sessionName of sessions) {
    const sessionPath = path.join(host.jobsDir, sessionName);
    try {
      const stat = fs.statSync(sessionPath);
      if (!stat.isDirectory() || stat.uid !== process.geteuid?.()) continue;
      for (const name of fs.readdirSync(sessionPath)) removed += pruneEntry(host, path.join(sessionPath, name), name, limit);
      if (sessionName !== safeName(host.session) && fs.readdirSync(sessionPath).length === 0) fs.rmdirSync(sessionPath);
    } catch {
      continue;
    }
  }
  return removed;
}

export { purgeJobs, pruneOld };
export type { PruneHost };
