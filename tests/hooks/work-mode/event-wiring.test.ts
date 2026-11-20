// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie złożonego handlera hooków z nagraniem pierwowzoru: wynik i stan sesji dla każdego kroku scenariusza.

import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { gunzipSync } from "node:zlib";
import { createEventHandler } from "../../../src/hooks/danaco/work-mode/event-wiring-main.ts";
import type { SessionMarkers } from "../../../src/hooks/danaco/work-mode/session-role.ts";
import { buildSteps, normalize, resolveEvent } from "./event-wiring-steps.ts";

interface RecordedStep {
  name: string;
  mode: string;
  code: number;
  stdout: string;
  stderr: string;
  state: Record<string, string>;
}

const recorded = JSON.parse(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "event-wiring.json.gz"))).toString("utf8")) as { steps: RecordedStep[]; config: Record<string, string> };
const root = mkdtempSync(join(tmpdir(), "wm-wiring-"));
const codeDirectory = join(root, "server", "hooks", "work-mode");
const stateDirectory = join(root, "state");
const unlocksDirectory = join(root, "unlocks");
/** Konto sesji z nagrania; test nie czyta konta rzeczywistego procesu. */
const RECORDED_ACCOUNT = "danaco-official";

afterAll(() => rmSync(root, { recursive: true, force: true }));

function prepare(): void {
  for (const name of ["state", "home", "tmp", "cwd"]) mkdirSync(join(root, name), { recursive: true });
  mkdirSync(join(codeDirectory, "scripts"), { recursive: true });
  for (const [name, text] of Object.entries(recorded.config)) writeFileSync(join(codeDirectory, name), text, "utf8");
  writeFileSync(join(stateDirectory, "klucz"), Buffer.alloc(32, 0x4b));
  chmodSync(join(stateDirectory, "klucz"), 0o600);
}

/**
 * Znacznik zakresu sesji z nagrania: konto sesji i odblokowanie ważne przez cały test. Stan
 * odblokowania i roli pochodzi z tego znacznika, a nie z rzeczywistego stanu hosta.
 */
const RECORDED_MARKERS: SessionMarkers = {
  MODE_MARKER: "znacznik",
  decision: () => ({ mode: "znacznik", marker: { account: RECORDED_ACCOUNT, unlocked_until: Number.MAX_SAFE_INTEGER } }),
  unlockedByMarker: () => true,
};

function snapshot(directory: string): Record<string, string> {
  const result: Record<string, string> = {};
  const walk = (path: string): void => {
    for (const name of readdirSync(path).sort()) {
      const full = join(path, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (relative(directory, full) !== "klucz") result[relative(directory, full)] = normalize(readFileSync(full, "utf8"), root);
    }
  };
  walk(directory);
  return result;
}

async function runStep(mode: string, event: Record<string, unknown>): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const stateVariable = ["DANACO", "WORK", "STATE"].join("_");
  const handler = createEventHandler({
    env: {
      PATH: "/usr/bin:/bin",
      HOME: join(root, "home"),
      TMPDIR: join(root, "tmp"),
      [stateVariable]: stateDirectory,
      DANACO_PROFILE: "server",
      DANACO_WORK_OBSERVER: "0",
      DANACO_SUPERVISOR_PROCESS: "0",
      DANACO_MCP_DIRECTORY: join(root, "mcp"),
      DANACO_PASSWORD_DIRECTORY: join(root, "password"),
      DANACO_PASSWORD_UNLOCKS_DIRECTORY: unlocksDirectory,
      DANACO_SESSION_MARKER_DIRECTORY: join(root, "markers"),
      DANACO_SESSION_MARKER_PROC_ROOT: join(root, "proc"),
      DANACO_ACCOUNTS_FILE: join(root, "accounts.conf"),
    },
    account: () => RECORDED_ACCOUNT,
    sessionMarkers: RECORDED_MARKERS,
    codeDirectory,
    random: () => 0.5,
    io: {
      stdout: (text) => void (stdout += text),
      stderr: (text) => void (stderr += text),
      readStdin: () => JSON.stringify(event),
      stdinIsTerminal: () => false,
    },
  });
  const code = await handler.run(["event_handler", mode]);
  return { code, stdout: normalize(stdout, root), stderr: normalize(stderr, root) };
}

test("the assembled hook handler reproduces the original output and state for every step of the session scenario", async () => {
  prepare();
  const steps = buildSteps();
  expect(steps.length).toBe(recorded.steps.length);
  for (const [index, step] of steps.entries()) {
    const expected = recorded.steps[index] as RecordedStep;
    const received = await runStep(step.mode, resolveEvent(step.event, root));
    expect({ step: step.name, ...received, state: snapshot(stateDirectory) }).toEqual({
      step: step.name,
      code: expected.code,
      stdout: expected.stdout,
      stderr: expected.stderr,
      state: expected.state,
    });
  }
});
