// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie portu pętli obserwatora, nadzorcy i debuggera z nagraniami pierwowzoru oraz ustawień czasowych pętli.

import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { CommandCatalog } from "../../../src/hooks/danaco/work-mode/commands.ts";
import { interruptedTurn, lastsTool, messages } from "../../../src/hooks/danaco/work-mode/command-queue.ts";
import {
  armDebuggerSafely, armObserverSafely, armSupervisorSafely, armWhenSupervisionEnabled, handleDebugger, handleObserver, handleSupervisor, lockFree, reprOsError,
} from "../../../src/hooks/danaco/work-mode/event-loops.ts";
import type { LockFile, LoopDeps, LoopStore } from "../../../src/hooks/danaco/work-mode/event-loops.ts";
import { openFlockLock, realLoopSystem, spawnDetachedLauncher } from "../../../src/hooks/danaco/work-mode/event-loops-system.ts";
import { resolveLoopSettings, secondsFrom } from "../../../src/hooks/danaco/work-mode/event-loops-settings.ts";
import { deepCopy, parsePythonJson } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict } from "../../../src/hooks/danaco/work-mode/python-value.ts";

interface Action {
  at: number;
  op: "append" | "write" | "truncate" | "delete" | "alive" | "release";
  data?: string;
  size?: number;
  pid?: number;
  value?: boolean;
}

interface Spec {
  kind: string;
  env?: Record<string, string>;
  event?: PyDict;
  client?: number | null;
  pid_client?: number | null;
  transcript?: string | null;
  state?: PyDict;
  alive?: Record<string, boolean>;
  interrupt_result?: boolean;
  resume_result?: boolean;
  row_commands?: Record<string, string>;
  kill_raises?: boolean;
  kill_releases?: boolean;
  fork_raises?: boolean;
  supervisor_process?: boolean;
  loop_result?: number;
  holder?: { file: string; claim: string } | null;
  actions?: Action[];
  max_sleeps?: number;
}

interface Scenario {
  name: string;
  spec: Spec;
  expected: { result: number | boolean | null; error: string | null; trace: unknown[][]; files: Record<string, string>; diag: string[] };
  resumeText: string;
  settings: { interval: number; interrupt: boolean; delay: number; resume: number; observer: boolean; idle: number; supervisor: boolean };
}

class Cutoff extends Error {}

const read = (name: string): unknown => parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", name))).toString("utf8"));
const scenarios = JSON.parse(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "event-loops.json.gz"))).toString("utf8")) as Scenario[];
const catalog = new CommandCatalog(read("command-catalog.json.gz") as PyDict);

function osFailure(code: string, errno: number, message: string): Error {
  return Object.assign(new Error(message), { code, errno });
}

async function execute(scenario: Scenario): Promise<Scenario["expected"]> {
  const { spec } = scenario;
  const root = mkdtempSync(join(tmpdir(), "wm-loops-"));
  try {
    const directory = join(root, "state");
    mkdirSync(directory, { recursive: true });
    const transcript = join(root, "t.jsonl");
    const trace: unknown[][] = [];
    const diagnostics: string[] = [];
    const alive = new Map(Object.entries(spec.alive ?? {}));
    let holder: LockFile | null = null;
    const clock = { now: 1000, sleeps: 0 };
    const real = realLoopSystem({ now: () => 0, monotonicNow: () => 0, setTimeout: () => () => undefined });
    const releaseHolder = (): void => {
      holder?.close();
      holder = null;
    };
    const apply = (action: Action): void => {
      if (action.op === "append") appendFileSync(transcript, action.data ?? "");
      else if (action.op === "write") writeFileSync(transcript, action.data ?? "");
      else if (action.op === "truncate") truncateSync(transcript, action.size ?? 0);
      else if (action.op === "delete") unlinkSync(transcript);
      else if (action.op === "alive") alive.set(String(action.pid), Boolean(action.value));
      else releaseHolder();
    };
    const system = {
      ...real,
      monotonic: () => clock.now,
      sleep: async (seconds: number) => {
        clock.sleeps += 1;
        trace.push(["sleep", seconds]);
        if (clock.sleeps > (spec.max_sleeps ?? 400)) throw new Cutoff();
        clock.now += seconds;
        for (const action of spec.actions ?? []) if (action.at === clock.sleeps) apply(action);
      },
      pathExists: (path: string) => {
        trace.push(["exists", path]);
        return alive.get(path.slice("/proc/".length)) ?? false;
      },
      kill: (pid: number, signal: "SIGTERM") => {
        trace.push(["kill", pid, signal === "SIGTERM" ? 15 : 0]);
        if (spec.kill_raises) throw osFailure("EPERM", -1, "Operation not permitted");
        if (spec.kill_releases) releaseHolder();
      },
    };
    const store = (): LoopStore => ({
      katalog: directory,
      load: (session: string) => {
        trace.push(["load", session]);
        return deepCopy(spec.state ?? { praca: { wlaczona: false }, nadzor: {}, debug: {} });
      },
    });
    const deps: LoopDeps = {
      pid: 4242,
      settings: resolveLoopSettings(spec.env ?? {}),
      system,
      processes: {
        pidClient: () => {
          trace.push(["pid_client"]);
          return spec.pid_client ?? null;
        },
        interruptTurn: (client) => {
          trace.push(["interrupt", client]);
          return spec.interrupt_result ?? true;
        },
        resumeTurn: (client, text, session) => {
          trace.push(["resume", client, text, session]);
          return spec.resume_result ?? true;
        },
        rowCommands: (pid) => {
          trace.push(["rowcmd", pid]);
          return spec.row_commands?.[String(pid)] ?? "";
        },
      },
      transcripts: { messages, lastsTool, interruptedTurn: (path) => interruptedTurn(path) },
      launcher: {
        launch: () => {
          if (spec.fork_raises) throw osFailure("EAGAIN", -11, "Resource temporarily unavailable");
          trace.push(["fork"]);
        },
      },
      catalog,
      diagnostics: (text) => void diagnostics.push(text),
      openStore: store,
      resumeText: () => scenario.resumeText,
      supervisorProcess: () => spec.supervisor_process ?? false,
      supervisorLoop: (_event, client, _store, session, report) => {
        trace.push(["supervisor_loop", client, session, report === deps.diagnostics]);
        return spec.loop_result ?? 7;
      },
      debuggerLoop: (_event, client, _store, session, report) => {
        trace.push(["debugger_loop", client, session, report === deps.diagnostics]);
        return spec.loop_result ?? 7;
      },
    };
    if (spec.transcript !== undefined && spec.transcript !== null) writeFileSync(transcript, spec.transcript);
    const event = JSON.parse(JSON.stringify(spec.event ?? {}).replaceAll("@T", transcript)) as PyDict;
    if (spec.holder) {
      real.prepareStateDirectory(directory);
      holder = openFlockLock(join(directory, spec.holder.file));
      holder.tryLock();
      holder.claim(spec.holder.claim);
    }
    let result: number | boolean | null = null;
    let error: string | null = null;
    try {
      const client = spec.client ?? null;
      if (spec.kind === "observer") result = await handleObserver(deps, event, client);
      else if (spec.kind === "supervisor") result = await handleSupervisor(deps, event, client);
      else if (spec.kind === "debugger") result = await handleDebugger(deps, event, client);
      else if (spec.kind === "lock_free") {
        real.prepareStateDirectory(directory);
        const lock = real.openLock(join(directory, "obserwator-s1.blokada"));
        try {
          result = await lockFree(deps, lock, client);
        } finally {
          lock.close();
        }
      } else if (spec.kind === "arm_observer") await armObserverSafely(deps, event, "s1", store());
      else if (spec.kind === "arm_supervisor") await armSupervisorSafely(deps, event, "s1", store());
      else if (spec.kind === "arm_debugger") await armDebuggerSafely(deps, event, "s1", store());
      else if (spec.kind === "arm_when") await armWhenSupervisionEnabled(deps, event);
    } catch (failure) {
      if (!(failure instanceof Cutoff)) throw failure;
      error = "cutoff";
    }
    releaseHolder();
    const files: Record<string, string> = {};
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      if (statSync(path).isFile()) files[name] = readFileSync(path, "utf8");
    }
    const normalize = (value: unknown): unknown => (typeof value === "string" ? value.replaceAll(root, "<DIR>") : Array.isArray(value) ? value.map(normalize) : value);
    return { result, error, trace: normalize(trace) as unknown[][], files, diag: diagnostics.map((line) => line.replaceAll(root, "<DIR>")) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

for (const scenario of scenarios) {
  test(`the loop port reproduces the original for the scenario "${scenario.name}"`, async () => {
    expect(await execute(scenario)).toEqual(scenario.expected);
    const settings = resolveLoopSettings(scenario.spec.env ?? {});
    expect({
      interval: settings.observerInterval, interrupt: settings.interrupt, delay: settings.interruptionDelay, resume: settings.resumeAfter,
      observer: settings.observer, idle: settings.idleness, supervisor: settings.supervisorInBackground,
    }).toEqual(scenario.settings);
  });
}

test("a seconds setting keeps an explicit zero and falls back to the default for unreadable text", () => {
  expect(secondsFrom("0", 5, 0)).toBe(0);
  expect(secondsFrom("0.001", 0.05, 0.02)).toBe(0.02);
  expect(secondsFrom("abc", 0.05, 0.02)).toBe(0.05);
  expect(secondsFrom("", 0.05, 0.02)).toBe(0.05);
  expect(secondsFrom(undefined, 1, 0)).toBe(1);
  expect(secondsFrom("nan", 1, 0)).toBe(0);
});

test("a system error is described like the original exception for the common error codes", () => {
  expect(reprOsError(osFailure("EAGAIN", -11, "x"))).toBe("BlockingIOError(11, 'Resource temporarily unavailable')");
  expect(reprOsError(osFailure("ENOENT", -2, "x"))).toBe("FileNotFoundError(2, 'No such file or directory')");
  expect(reprOsError(osFailure("EACCES", -13, "x"))).toBe("PermissionError(13, 'Permission denied')");
});

test("the detached launcher rejects with the system error when the program does not exist", async () => {
  const launcher = spawnDetachedLauncher(() => ["/nonexistent-danaco-program/launcher"]);
  const failure = await Promise.resolve(launcher.launch("observer", {}, null)).then(() => null, (error: unknown) => error);
  expect((failure as NodeJS.ErrnoException | null)?.code).toBe("ENOENT");
  expect(reprOsError(failure)).toContain("FileNotFoundError");
});

test("the detached launcher starts an existing program and resolves after it has been spawned", async () => {
  const launcher = spawnDetachedLauncher((kind) => ["cat", kind]);
  await expect(Promise.resolve(launcher.launch("nadzor", { event: "x" }, 7))).resolves.toBeUndefined();
});

test("the detached launcher refuses an empty command synchronously", () => {
  const launcher = spawnDetachedLauncher(() => []);
  expect(() => launcher.launch("debug", {}, null)).toThrow("Brak polecenia");
});
