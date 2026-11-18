// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pomocniki testów podsystemu session: kontekst narzędzia z zegarem wirtualnym, katalog tymczasowy
// sesji, zapis zdarzeń dziennika i pliku stanu zadań jak w pierwowzorze.

import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "../../../src/config/index.ts";
import type { Clock } from "../../../src/shared/index.ts";
import type { PermissionDecision, ToolContext } from "../../../src/tools/tool.ts";
import { formatRow, iso } from "../../../src/tools/session/activity.ts";
import type { ActivityEvent } from "../../../src/tools/session/activity.ts";

/** Chwila początkowa testów: 2026-10-26T07:33:20Z. */
const NOW_MS = 1_793_000_000_000;
/** Identyfikator sesji testowej. */
const SESSION = "sess-session";
/** Katalog tymczasowy systemu, w którym powstają korzenie środowisk testowych. */
const BASE_TMP = tmpdir();

/** Zegar wirtualny z ręcznym przesuwaniem czasu. */
function fakeClock(start = NOW_MS): Clock & { advance(ms: number): void } {
  let current = start;
  return {
    now: () => current,
    monotonicNow: () => current,
    setTimeout: (callback) => {
      callback();
      return () => {};
    },
    advance(ms: number) {
      current += ms;
    },
  };
}

/**
 * Środowisko testowe: korzeń tymczasowy, katalog sesji, zmienne kontekstu, kontekst narzędzia
 * i decyzje uprawnień.
 */
interface Fixture {
  root: string;
  sessionDir: string;
  tasksDir: string;
  clock: ReturnType<typeof fakeClock>;
  vars: Record<string, string | undefined>;
  ctx: ToolContext;
  decision: PermissionDecision;
  permissions: { tool: string; target?: string }[];
  cleanup(): void;
}

/**
 * Tworzy środowisko testowe z osobnym korzeniem wyników i katalogiem zadań; zmienne podsystemu
 * trafiają do jawnego środowiska kontekstu (`vars`).
 */
function fixture(session = SESSION): Fixture {
  const root = mkdtempSync(join(BASE_TMP, "danaco-session-test-"));
  const sessionDir = join(root, "results", session);
  const tasksDir = join(root, "tasks");
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(tasksDir, { recursive: true });
  const vars: Record<string, string | undefined> = {
    DANACO_TOOLS_SESSION_TASKS_DIR: tasksDir,
    DANACO_TOOLS_SESSION_RESULTS_DIR: join(root, "results"),
    TMPDIR: root,
    HOME: root,
  };
  const clock = fakeClock();
  const permissions: { tool: string; target?: string }[] = [];
  const state: Fixture = {
    root,
    sessionDir,
    tasksDir,
    clock,
    vars,
    decision: { behavior: "allow" },
    permissions,
    ctx: {
      config: resolveConfig({}),
      env: vars,
      clock,
      signal: new AbortController().signal,
      cwd: root,
      session: { dir: sessionDir, id: session },
      emit: () => {},
      permission: async (request) => {
        permissions.push(request.target === undefined ? { tool: request.tool } : { tool: request.tool, target: request.target });
        return state.decision;
      },
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
  return state;
}

/**
 * Zapisuje zdarzenie do `activity.jsonl` i `activity.md` sesji jak `activity.record`
 * pierwowzoru.
 */
function record(sessionDir: string, event: Partial<ActivityEvent> & { tool: string }, seq: number, nowMs = NOW_MS): ActivityEvent {
  const full: ActivityEvent = { v: 1, seq, ts: iso(nowMs), session: SESSION, kind: "read", phase: "end", status: "ok", target: "-", digest: "Wykonano", ...event };
  mkdirSync(sessionDir, { recursive: true });
  appendFileSync(join(sessionDir, "activity.jsonl"), JSON.stringify(full) + "\n");
  const markdownPath = join(sessionDir, "activity.md");
  appendFileSync(markdownPath, (seq === 1 ? "Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official\n" : "") + formatRow(full, { rowLimit: 200, statusWidth: 10, toolWidth: 13 }) + "\n");
  return full;
}

/** Zapisuje plik stanu zadań sesji w katalogu zadań. */
function writeTasks(tasksDir: string, session: string, tasks: Record<string, Record<string, unknown>>): string {
  const path = join(tasksDir, session + ".json");
  writeFileSync(path, JSON.stringify({ tasks }));
  return path;
}

/** Zadanie testowe z polami domyślnymi pierwowzoru. */
function task(id: string, subject: string, status = "pending", fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, subject, status, priority: "normal", tags: [], blockedBy: [], blocks: [], updated_at: "2026-10-26T07:00:00Z", ...fields };
}

export { NOW_MS, SESSION, fakeClock, fixture, record, writeTasks, task };
export type { Fixture };
