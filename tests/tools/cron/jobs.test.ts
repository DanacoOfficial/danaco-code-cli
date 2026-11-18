// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy operacji na zadaniach cyklicznych: walidacja tworzenia, zgoda na polecenie, limity,
// polityka ścieżek, wykaz i usuwanie.

import { afterEach, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { ToolError } from "../../../src/tools/tool.ts";
import { actionText, defaultPathGuard, readCronSettings } from "../../../src/tools/cron/index.ts";
import { NOW, makeSession } from "./helpers.ts";
import type { Session } from "./helpers.ts";

/** Sesja bieżącego testu, usuwana po każdym teście. */
let session: Session;
afterEach(() => session?.dispose());

/** Wykonuje funkcję i zwraca rzucony przez nią błąd narzędzia. */
function failure(run: () => unknown): ToolError {
  try {
    run();
  } catch (caught) {
    if (caught instanceof ToolError) return caught;
    throw caught;
  }
  throw new Error("expected a ToolError");
}

describe("job creation validation", () => {
  test("It rejects a job without an action, with both actions, with a bad schedule, expiry, max_runs or an oversized command.", () => {
    session = makeSession();
    const specs = [
      { schedule: "every 1m" },
      { schedule: "every 1m", command: "a", message: "b" },
      { schedule: "zły", message: "b" },
      { schedule: "every 1m", message: "b", expires: "kiedyś" },
      { schedule: "every 1m", message: "b", max_runs: 0 },
      { schedule: "every 1m", message: "b", max_runs: "abc" },
      { schedule: "every 1m", message: "b", max_runs: 1.5 },
      { schedule: "every 1m", command: "x".repeat(5000), confirm_command: true },
      { schedule: "every 1m", message: "y".repeat(2001) },
    ];
    for (const spec of specs) expect(failure(() => session.service.jobs.create(spec, NOW)).code).toBe("invalid_argument");
    expect(failure(() => session.service.jobs.create({ schedule: "every 1m" }, NOW)).message).toMatch(/exactly one of: command .* or message/);
    expect(failure(() => session.service.jobs.create({ schedule: "every 1m", message: "b", max_runs: 0 }, NOW)).message).toBe("Field max_runs must be an integer from 1 to 100000.");
  });

  test("It requires explicit confirmation for a command and leaves the store empty when it is missing.", () => {
    session = makeSession();
    const error = failure(() => session.service.jobs.create({ schedule: "every 1m", command: "true" }, NOW));
    expect(error.code).toBe("invalid_argument");
    expect(error.message).toContain("confirm_command");
    expect(error.message).toContain("hooks");
    expect(session.service.store.snapshot()).toEqual([]);
  });

  test("It stores the timeout and the confirmation flag, falling back to the configured default timeout.", () => {
    session = makeSession({ DANACO_TOOLS_CRON_TIMEOUT_S: "42" });
    const explicit = session.service.jobs.create({ schedule: "every 1m", command: "true", confirm_command: true, timeout_s: 5 }, NOW);
    expect(explicit.action).toMatchObject({ type: "bash", timeout_s: 5, confirmed: true });
    const fallback = session.service.jobs.create({ schedule: "every 1m", command: "true", confirm_command: true }, NOW);
    expect(fallback.action).toMatchObject({ timeout_s: 42 });
    expect(readCronSettings({}).timeoutS).toBe(900);
  });

  test("It rejects timeout_s outside 1..MAX_TIMEOUT_S or non-integer and max_runs strings that are not integers.", () => {
    session = makeSession();
    for (const extra of [{ timeout_s: 0 }, { timeout_s: "abc" }, { timeout_s: 86401 }, { max_runs: "abc" }, { max_runs: 0 }, { max_runs: 100001 }])
      expect(failure(() => session.service.jobs.create({ schedule: "every 1m", command: "true", confirm_command: true, ...extra }, NOW)).code).toBe("invalid_argument");
    expect(failure(() => session.service.jobs.create({ schedule: "every 1m", command: "true", confirm_command: true, timeout_s: 0 }, NOW)).message).toBe("Field timeout_s must be an integer from 1 to 86400.");
    const numericString = session.service.jobs.create({ schedule: "every 1m", message: "m", max_runs: "3" }, NOW);
    expect(numericString.max_runs).toBe(3);
  });

  test("It checks cwd through the path guard, stores the resolved path and maps denial to protected_path.", () => {
    session = makeSession({}, () => {
      throw new ToolError("protected_path", "Protected path: access denied by policy.");
    });
    expect(failure(() => session.service.jobs.create({ schedule: "every 1m", command: "ls", cwd: "/chroniony", confirm_command: true }, NOW)).code).toBe("protected_path");
    session.dispose();
    session = makeSession();
    const created = session.service.jobs.create({ schedule: "every 1m", command: "ls", cwd: session.dir, confirm_command: true }, NOW);
    expect(created.action).toMatchObject({ cwd: realpathSync(session.dir) });
  });

  test("Default path guard denies missing paths, files, protected roots and resolves relative paths against cwd.", () => {
    session = makeSession();
    const guard = defaultPathGuard([session.dir + "/secret"], session.dir);
    expect(() => guard("read", session.dir + "/missing", "T")).toThrow(ToolError);
    expect(() => guard("read", "/etc/hostname", "T")).toThrow(/Protected path/);
    Bun.spawnSync(["mkdir", "-p", session.dir + "/secret/deep", session.dir + "/open"]);
    expect(() => guard("read", session.dir + "/secret/deep", "T")).toThrow(/Protected path/);
    expect(guard("read", "open", "T")).toBe(realpathSync(session.dir + "/open"));
  });

  test("It enforces the active job limit with code limit and falls back to the default for a non-numeric variable.", () => {
    expect(readCronSettings({ DANACO_TOOLS_CRON_MAX_JOBS: "x" }).maxJobs).toBe(50);
    expect(readCronSettings({ DANACO_TOOLS_CRON_MAX_JOBS: "0" }).maxJobs).toBe(1);
    session = makeSession({ DANACO_TOOLS_CRON_MAX_JOBS: "2" });
    session.service.jobs.create({ schedule: "every 1m", message: "a" }, NOW);
    session.service.jobs.create({ schedule: "every 1m", message: "b" }, NOW);
    const error = failure(() => session.service.jobs.create({ schedule: "every 1m", message: "c" }, NOW));
    expect(error.code).toBe("limit");
    expect(error.message).toContain("CronDelete");
  });

  test("It fills the new job record: id, trimmed name cut to 80 chars, first run after now, counters and audit.", () => {
    session = makeSession();
    const job = session.service.jobs.create({ schedule: "0 8 * * *", message: " x ", name: " " + "n".repeat(100), max_runs: 2, expires: "2h" }, NOW);
    expect(job).toMatchObject({ id: "cron-1", schedule: "0 8 * * *", state: "active", created: "2026-11-08T20:31:45", next_run: "2026-11-09T08:00:00", last_run: "", runs: 0, max_runs: 2, expires: "2026-11-08T22:31:45" });
    expect(job.name).toBe("n".repeat(80));
    expect(job.action).toEqual({ type: "message", text: "x" });
    expect(session.sink.audits.at(-1)).toEqual({ event: "cron_create", tool: "CronCreate", job: "cron-1", action: "message" });
    const second = session.service.jobs.create({ schedule: "every 1m", message: "y" }, NOW);
    expect(second.max_runs).toBeNull();
    expect(second.expires).toBe("");
  });
});

describe("listing and deleting", () => {
  test("It lists all jobs or filters by state, deletes by id, reports not_found afterwards and renders action text.", () => {
    session = makeSession();
    const first = session.service.jobs.create({ schedule: "every 1m", message: "a", name: "pierwsze" }, NOW);
    session.service.jobs.create({ schedule: "0 8 * * *", command: "true", confirm_command: true, max_runs: 2, expires: "2h" }, NOW);
    expect(session.service.jobs.list()).toHaveLength(2);
    expect(session.service.jobs.list("active")).toHaveLength(2);
    expect(session.service.jobs.list("expired")).toHaveLength(0);
    expect(session.service.jobs.delete(first.id).id).toBe("cron-1");
    expect(session.sink.audits.at(-1)).toEqual({ event: "cron_delete", tool: "CronDelete", job: "cron-1" });
    expect(failure(() => session.service.jobs.delete("cron-1")).code).toBe("not_found");
    expect(actionText(session.service.jobs.list()[0]!)).toBe("bash: true");
    expect(actionText(first)).toBe("message: a");
  });
});
