// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/lock.ts
// Responsibility:   Moduł lock.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { ToolError } from "../../core/index.ts";
import type { Clock } from "../../core/index.ts";

interface LockOptions {
  timeoutMs: number;
  staleMs: number;
  now(): number;
}

interface RetryOptions extends LockOptions {
  clock: Pick<Clock, "setTimeout">;
}

const RETRY_MS = 5;
const BUSY_CODE = "state_busy";

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Zakłada blokadę dowiązaniem gotowego pliku, więc plik blokady nigdy nie jest niepełny. */
function tryLock(path: string, now: number): boolean {
  const draft = path + "." + process.pid + ".draft";
  writeFileSync(draft, JSON.stringify({ pid: process.pid, at: now }), { mode: 0o600 });
  try {
    linkSync(draft, path);
    return true;
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw failure;
  } finally {
    rmSync(draft, { force: true });
  }
}

function holderOf(raw: string): { pid?: unknown; at?: unknown } {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as { pid?: unknown; at?: unknown }) : {};
  } catch {
    return {};
  }
}

function breakStale(path: string, options: LockOptions): void {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return;
  }
  const holder = holderOf(raw);
  const dead = typeof holder.pid !== "number" || (holder.pid !== process.pid && !processAlive(holder.pid));
  const old = typeof holder.at !== "number" || Math.abs(options.now() - holder.at) > options.staleMs;
  if (dead || old) rmSync(path, { force: true });
}

/** Jedna próba; blokada porzucona jest zdejmowana i próba powtarzana raz. */
function acquire(path: string, options: LockOptions): boolean {
  if (tryLock(path, options.now())) return true;
  breakStale(path, options);
  return tryLock(path, options.now());
}

function isBusy(error: unknown): boolean {
  return error instanceof ToolError && error.code === BUSY_CODE;
}

/** Czynność pod blokadą między procesami; blokada zajęta daje od razu `state_busy`, bez oczekiwania. */
function withFileLock<T>(path: string, options: LockOptions, action: () => T): T {
  if (!acquire(path, options)) throw new ToolError(BUSY_CODE, "Stan asystenta jest zablokowany przez inny proces.", "Ponów polecenie; blokada: " + path + ".");
  try {
    return action();
  } finally {
    rmSync(path, { force: true });
  }
}

/** Ponawia czynność odrzuconą blokadą; odstęp odmierza zegar rdzenia, pętla zdarzeń pozostaje wolna. */
function unblocked<T>(options: RetryOptions, action: () => T): Promise<T> {
  const attempts = Math.max(1, Math.ceil(options.timeoutMs / RETRY_MS));
  return new Promise((resolve, reject) => {
    const attempt = (made: number): void => {
      try {
        resolve(action());
      } catch (error) {
        if (!isBusy(error) || made >= attempts) reject(error);
        else options.clock.setTimeout(() => attempt(made + 1), RETRY_MS, { unref: true });
      }
    };
    attempt(0);
  });
}

export { RETRY_MS, isBusy, withFileLock, unblocked };
export type { LockOptions, RetryOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
