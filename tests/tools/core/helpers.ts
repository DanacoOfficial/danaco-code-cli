// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Clock } from "../../../src/shared/index.ts";
import type { CoreRuntime } from "../../../src/tools/core/index.ts";

/** Zegar z ręcznie przesuwanym czasem; `advance` dodaje milisekundy. */
interface FakeClock extends Clock {
  advance(ms: number): void;
}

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

/** Tworzy katalog tymczasowy; zwraca ścieżkę i funkcję sprzątającą. */
function tempRoot(): { root: string; cleanup(): void } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "danaco-core-")));
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Kontekst testowy z izolowanym środowiskiem i zegarem testowym. */
function testRuntime(root: string, env: Record<string, string> = {}, clock: FakeClock = fakeClock()): CoreRuntime {
  return {
    env: { TMPDIR: root, HOME: join(root, "home"), ...env },
    clock,
    cwd: root,
    sessionDir: env["DANACO_SESSION"] ?? "",
    sessionId: env["DANACO_CODE_CLI_SESSION_ID"] ?? "test-session",
  };
}

/** Kontekst bez katalogu tymczasowego, z katalogiem `/`. */
function plainRuntime(env: Record<string, string> = {}, clock: FakeClock = fakeClock()): CoreRuntime {
  return { env, clock, cwd: "/", sessionDir: "", sessionId: "test-session" };
}

export { fakeClock, tempRoot, testRuntime, plainRuntime };
export type { FakeClock };
