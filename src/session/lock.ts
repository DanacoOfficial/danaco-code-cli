// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Blokada sesji otwartej w procesie Code CLI: plik `session.lock` z prawami 0600, zastępowany po
// końcu procesu albo z innego komputera, oraz komunikat odmowy i jego rozpoznanie.

import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { DanacoError } from "../shared/index.ts";

const LOCK_FILE = "session.lock";
const LOCKED_CODE = "ERR_SESSION_LOCKED";
const LOCKED_PATTERN = /^Error: Session (\S+) is open in process (\d+)\.$/m;

interface LockRecord {
  readonly pid: number;
  readonly startedAt: string;
  readonly hostname: string;
  readonly sessionId: string;
}

interface LockRefusal {
  readonly sessionId: string;
  readonly pid: number;
}

function lockedMessage(sessionId: string, pid: number): string {
  return `Error: Session ${sessionId} is open in process ${pid}.`;
}

/** Odmowa otwarcia z wyjścia błędów procesu Code CLI; inny tekst daje brak odmowy. */
function lockRefusal(text: string): LockRefusal | undefined {
  const match = LOCKED_PATTERN.exec(text);
  return match ? { sessionId: match[1] as string, pid: Number(match[2]) } : undefined;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readRecord(path: string): LockRecord | undefined {
  let raw: Partial<LockRecord>;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as Partial<LockRecord>;
  } catch {
    return undefined;
  }
  const complete =
    typeof raw.pid === "number" && typeof raw.startedAt === "string" && typeof raw.hostname === "string" && typeof raw.sessionId === "string";
  return complete ? (raw as LockRecord) : undefined;
}

/** Blokada żywego procesu tego komputera; blokada martwa, z innego komputera albo nieczytelna daje brak. */
function lockHolder(dir: string): LockRecord | undefined {
  const record = readRecord(join(dir, LOCK_FILE));
  if (record === undefined || record.hostname !== hostname()) return undefined;
  return processAlive(record.pid) ? record : undefined;
}

/** Dowiązanie zapisanego pliku tworzy blokadę w całości albo zwraca `false`, gdy blokada istnieje. */
function place(path: string, record: LockRecord): boolean {
  const temporary = `${path}.${record.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  try {
    linkSync(temporary, path);
    return true;
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw failure;
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Blokada jednej sesji w tym procesie; `release` usuwa wyłącznie plik założony przez ten obiekt. */
class SessionLock {
  #path: string | undefined;
  #record: LockRecord | undefined;

  acquire(dir: string, sessionId: string): void {
    const path = join(dir, LOCK_FILE);
    const record: LockRecord = { pid: process.pid, startedAt: new Date().toISOString(), hostname: hostname(), sessionId };
    if (!place(path, record)) {
      const holder = lockHolder(dir);
      if (holder !== undefined) throw new DanacoError(LOCKED_CODE, lockedMessage(sessionId, holder.pid));
      rmSync(path, { force: true });
      if (!place(path, record)) throw new DanacoError(LOCKED_CODE, lockedMessage(sessionId, readRecord(path)?.pid ?? 0));
    }
    this.#path = path;
    this.#record = record;
  }

  release(): void {
    const path = this.#path;
    const own = this.#record;
    this.#path = undefined;
    this.#record = undefined;
    if (path === undefined || own === undefined) return;
    const current = readRecord(path);
    if (current?.pid === own.pid && current.startedAt === own.startedAt) rmSync(path, { force: true });
  }
}

export { LOCK_FILE, LOCKED_CODE, SessionLock, lockHolder, lockRefusal, lockedMessage };
export type { LockRecord, LockRefusal };
