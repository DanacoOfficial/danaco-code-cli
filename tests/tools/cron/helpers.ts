// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pomoce testów podsystemu cron: katalog sesji tymczasowej, zegar sterowany, kontekst narzędzia,
// usługa z ujściem pamięciowym i czekanie na warunek.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "../../../src/config/index.ts";
import type { EnvSource } from "../../../src/config/index.ts";
import type { Clock } from "../../../src/shared/index.ts";
import type { PermissionDecision, ToolContext } from "../../../src/tools/tool.ts";
import { MemorySink, createCronService, readCronSettings } from "../../../src/tools/cron/index.ts";
import type { CronService, PathGuard } from "../../../src/tools/cron/index.ts";
import type { ViewModel } from "../../../src/view/index.ts";

/** Chwila odniesienia testów: 2026-11-08 20:31:45 czasu lokalnego. */
const NOW = new Date(2026, 10, 8, 20, 31, 45).getTime();
/** Liczba milisekund w minucie. */
const MINUTE = 60_000;

/** Zmienne systemowe hosta przekazywane jawnie procesom potomnym w testach. */
const HOST_ENV: EnvSource = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp", TMPDIR: "/tmp" };

/** Zegar z ustawianym czasem ściennym i prawdziwymi odliczeniami. */
interface TestClock extends Clock {
  set(ms: number): void;
}

/** Buduje zegar sterowany: `now` zwraca ustawioną wartość, odliczenia są systemowe. */
function testClock(startMs: number = NOW): TestClock {
  let current = startMs;
  return {
    now: () => current,
    monotonicNow: () => performance.now(),
    setTimeout(callback, ms, options) {
      const timer = setTimeout(callback, ms);
      if (options?.unref) timer.unref();
      return () => clearTimeout(timer);
    },
    set(ms) {
      current = ms;
    },
  };
}

/** Osobny katalog sesji z usługą cron i ujściem pamięciowym; `dispose` usuwa katalog. */
interface Session {
  dir: string;
  env: EnvSource;
  clock: TestClock;
  sink: MemorySink;
  service: CronService;
  dispose(): void;
}

/** Tworzy sesję testową; `env` nadpisuje zmienne środowiska sesji, `guard` politykę ścieżek. */
function makeSession(env: EnvSource = {}, guard?: PathGuard): Session {
  const dir = mkdtempSync(join(tmpdir(), "danaco-cron-"));
  const clock = testClock();
  const sink = new MemorySink();
  const sessionEnv: EnvSource = { ...HOST_ENV, DANACO_TOOLS_CRON_KILL_GRACE_S: "0.3", DANACO_TOOLS_CRON_EXIT_GRACE_S: "0.3", ...env };
  const settings = readCronSettings(sessionEnv);
  const service = createCronService({ sessionDir: dir, env: sessionEnv, cwd: dir, clock, sink, settings, ...(guard ? { guard } : {}) });
  return {
    dir, env: sessionEnv, clock, sink, service,
    dispose() {
      service.scheduler.stop();
      service.actions.terminateAll();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Kontekst narzędzia dla sesji; `decision` steruje bramką uprawnień, `emitted` zbiera widoki. */
function makeContext(session: Session, decision: PermissionDecision = { behavior: "allow" }, emitted: ViewModel[] = []): ToolContext {
  return {
    config: resolveConfig({}),
    env: session.env,
    clock: session.clock,
    signal: new AbortController().signal,
    cwd: session.dir,
    session: { dir: session.dir, id: "test" },
    emit: (view) => {
      emitted.push(view);
    },
    permission: async () => decision,
  };
}

/** Czeka, aż warunek będzie prawdziwy, najdłużej `ms`; zwraca wynik ostatniego sprawdzenia. */
async function waitUntil(condition: () => boolean, ms = 10_000): Promise<boolean> {
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    if (condition()) return true;
    await Bun.sleep(25);
  }
  return condition();
}

/** Czy proces o podanym PID jeszcze istnieje. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export { MINUTE, NOW, alive, makeContext, makeSession, testClock, waitUntil };
export type { Session, TestClock };
