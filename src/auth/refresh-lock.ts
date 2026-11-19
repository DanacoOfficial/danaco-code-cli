// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Blokada międzyprocesowa odświeżania tokenu OAuth. Kilka sesji korzysta z jednego magazynu
// poświadczeń, a token odświeżenia jest jednorazowy, więc odświeżać może tylko jeden proces naraz.

import { mkdir, rmdir, stat, utimes } from "node:fs/promises";
import { join } from "node:path";

/** Nazwa katalogu blokady w katalogu magazynu, jak w pierwowzorze. */
const LOCK_NAME = ".oauth_refresh.lock";

type LockOutcome = { acquired: true; release: () => Promise<void> } | { acquired: false; reason: "lock_busy" | "lock_error" };

interface RefreshLockOptions {
  staleMs?: number;
  updateMs?: number;
  attempts?: number;
  pause?: (attempt: number) => Promise<void>;
  now?: () => number;
}

/**
 * Blokadą jest katalog, bo jego utworzenie jest niepodzielne także na dyskach sieciowych. Proces trzymający blokadę
 * odnawia czas modyfikacji co 5 s, więc blokada starsza niż 60 s należy do procesu, który zginął, i
 * może zostać usunięta. Po pięciu nieudanych próbach z przerwą 1–2 s wynik to `lock_busy`.
 */
async function acquireRefreshLock(directory: string, options: RefreshLockOptions = {}): Promise<LockOutcome> {
  const staleMs = options.staleMs ?? 60_000;
  const updateMs = options.updateMs ?? 5_000;
  const attempts = options.attempts ?? 5;
  const now = options.now ?? Date.now;
  const pause = options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 1000 + Math.random() * 1000)));
  const path = join(directory, LOCK_NAME);
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
  } catch {
    return { acquired: false, reason: "lock_error" };
  }
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    try {
      await mkdir(path, { mode: 0o700 });
      const timer = setInterval(() => {
        const moment = new Date(now());
        utimes(path, moment, moment).catch(() => undefined);
      }, updateMs);
      timer.unref?.();
      let released = false;
      return {
        acquired: true,
        release: async () => {
          if (released) return;
          released = true;
          clearInterval(timer);
          await rmdir(path).catch(() => undefined);
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") return { acquired: false, reason: "lock_error" };
    }
    const info = await stat(path).catch(() => undefined);
    if (info && now() - info.mtimeMs > staleMs) {
      await rmdir(path).catch(() => undefined);
      continue;
    }
    if (attempt < attempts) await pause(attempt);
  }
  return { acquired: false, reason: "lock_busy" };
}

export { LOCK_NAME, acquireRefreshLock };
export type { LockOutcome, RefreshLockOptions };
