// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pomocnicze elementy testów podsystemu core: zegar sterowany ręcznie, katalog tymczasowy
// i kontekst uruchomienia z izolowanym środowiskiem.

import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Clock } from "../../../src/shared/index.ts";
import type { CoreRuntime } from "../../../src/tools/core/index.ts";

// --- Zegar testowy ---
/** Zegar z ręcznie przesuwanym czasem; `advance` dodaje milisekundy. */
interface FakeClock extends Clock {
  advance(ms: number): void;
}

/** Tworzy zegar testowy startujący od podanego czasu w milisekundach. */
function fakeClock(start = 1_700_000_000_000): FakeClock {
  let now = start;
  return {
    now: () => now,
    monotonicNow: () => now,
    setTimeout(callback, ms) {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    advance(ms) {
      now += ms;
    },
  };
}

// --- Katalog tymczasowy i kontekst ---
/** Tworzy katalog tymczasowy o rozwiązanej ścieżce; zwraca ścieżkę i funkcję sprzątającą. */
function tempRoot(): { root: string; cleanup(): void } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "danaco-core-")));
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Składa kontekst testowy z izolowanym środowiskiem i zegarem testowym. */
function testRuntime(root: string, env: Record<string, string> = {}, clock: FakeClock = fakeClock()): CoreRuntime {
  return {
    env: { TMPDIR: root, HOME: join(root, "home"), ...env },
    clock,
    cwd: root,
    sessionDir: env["DANACO_SESSION"] ?? "",
    sessionId: env["DANACO_CODE_CLI_SESSION_ID"] ?? "test-session",
  };
}

/** Składa kontekst bez katalogu tymczasowego: podane środowisko, zegar testowy i katalog `/`. */
function plainRuntime(env: Record<string, string> = {}, clock: FakeClock = fakeClock()): CoreRuntime {
  return { env, clock, cwd: "/", sessionDir: "", sessionId: "test-session" };
}

export { fakeClock, tempRoot, testRuntime, plainRuntime };
export type { FakeClock };
