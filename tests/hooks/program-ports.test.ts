// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy portów programów hooków: pokrycie katalogu, rejestracja przez adapter i zachowanie bram.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  danacoHookRegistrations,
  portedPrograms,
} from "../../src/hooks/danaco/adapter.ts";
import type { DanacoHookRuntime } from "../../src/hooks/danaco/adapter.ts";
import {
  PROGRAM_PORT_PROGRAMS,
  danacoProgramPorts,
  remainingUnportedPrograms,
} from "../../src/hooks/danaco/program-ports.ts";
import type { GatePortResources, StopPortResources } from "../../src/hooks/danaco/program-ports.ts";
import { hookPrograms } from "../../src/hooks/danaco/catalog.ts";
import { danacoMessages } from "../../src/hooks/danaco/messages-source.ts";
import { HookState } from "../../src/hooks/danaco/state.ts";
import type { HookContext } from "../../src/hooks/types.ts";

const GATE_PROGRAMS = ["dcc_programs_hook", "dcc_review_mandatory_hook", "dcc_studio_mandatory_hook"];
const STOP_PROGRAMS = ["dcc_request_agent", "dcc_compliance_agent", "dcc_brevity_agent"];

const CLOCK = { now: () => 0, monotonicNow: () => 0, setTimeout: () => () => undefined };

let workspace = "";
let counter = 0;

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-program-ports-"));
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

function runtimeFor(env: Record<string, string> = {}): DanacoHookRuntime {
  counter += 1;
  const stateDirectory = join(workspace, "hook-state-" + counter);
  mkdirSync(stateDirectory, { recursive: true });
  return {
    messages: danacoMessages(),
    env: { HOME: join(workspace, "home"), ...env },
    clock: CLOCK,
    account: "tester",
    hostName: "host.example",
    workingDirectory: join(workspace, "work"),
    profile: "other/x",
    stateDirectory,
    state: new HookState(stateDirectory),
  };
}

function contextFor(target: HookContext["target"]): HookContext {
  return { target, sessionId: "sesja-1", signal: new AbortController().signal, clock: CLOCK, hardKillOnBudget: false };
}

function gateResources(configuration: string, catalog: string): GatePortResources {
  return { configurationDirectory: configuration, catalogDirectory: catalog };
}

function stopResources(): StopPortResources {
  return {
    roleFile: join(workspace, "role.json"),
    processAccount: () => "tester",
    stateFallbackDirectory: join(workspace, "state-fallback"),
  };
}

test("the module ports exactly the six programs the adapter core leaves without a port", () => {
  expect([...PROGRAM_PORT_PROGRAMS].sort()).toEqual([...GATE_PROGRAMS, ...STOP_PROGRAMS].sort());
  const core = portedPrograms();
  expect(PROGRAM_PORT_PROGRAMS.every((program) => !core.includes(program))).toBe(true);
});

test("each resource group wires its own ports and both groups wire all six", () => {
  const stop = stopResources();
  const gate = gateResources(join(workspace, "config"), join(workspace, "catalog"));
  expect([...danacoProgramPorts({ gate }).keys()].sort()).toEqual([...GATE_PROGRAMS].sort());
  expect([...danacoProgramPorts({ stop }).keys()].sort()).toEqual([...STOP_PROGRAMS].sort());
  expect([...danacoProgramPorts({ gate, stop }).keys()].sort()).toEqual([...PROGRAM_PORT_PROGRAMS].sort());
  expect(danacoProgramPorts({}).size).toBe(0);
});

test("with the module ports the catalog leaves only the guard, work and post-write programs", () => {
  expect(remainingUnportedPrograms().sort()).toEqual(
    ["dcc_guard_hook", "dcc_session_postwrite_hook", "dcc_work_hook"],
  );
  const covered = new Set([...portedPrograms(), ...PROGRAM_PORT_PROGRAMS, ...remainingUnportedPrograms()]);
  expect([...covered].sort()).toEqual(hookPrograms().sort());
});

test("the extra ports register through the adapter under their catalog events", () => {
  const extra = danacoProgramPorts({ gate: gateResources(join(workspace, "config"), join(workspace, "catalog")), stop: stopResources() });
  const names = danacoHookRegistrations(runtimeFor(), extra).map((item) => item.target + ":" + item.handler.name);
  expect(names).toContain("PreToolUse:dcc_programs_hook:before");
  expect(names).toContain("PreToolUse:dcc_review_mandatory_hook:before");
  expect(names).toContain("PreToolUse:dcc_studio_mandatory_hook:before");
  expect(names).toContain("Stop:dcc_request_agent");
  expect(names).toContain("Stop:dcc_compliance_agent");
  expect(names).toContain("Stop:dcc_brevity_agent");
  expect(names).toContain("PostToolUse:dcc_programs_hook:after");
});

test("the programs port denies a required-skill program that was not described", async () => {
  const root = join(workspace, "deny");
  const catalog = join(root, "catalog");
  mkdirSync(join(catalog, "registry"), { recursive: true });
  writeFileSync(
    join(catalog, "registry", "graphics.json"),
    JSON.stringify({ tools: [{ command: "inkscape", skill: "grafika", skill_required: true }] }),
  );
  const extra = danacoProgramPorts({ gate: gateResources(join(root, "config"), catalog) });
  const handler = danacoHookRegistrations(runtimeFor(), extra).find(
    (item) => item.target === "PreToolUse" && item.handler.name === "dcc_programs_hook:before",
  );
  expect(handler).toBeDefined();
  const decision = await handler?.handler.run(
    { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "inkscape" }, session_id: "s1" },
    contextFor("PreToolUse"),
  );
  expect(decision?.action).toBe("deny");
});

test("the programs port passes when the catalog registry is empty", async () => {
  const catalog = join(workspace, "empty-catalog");
  mkdirSync(catalog, { recursive: true });
  const extra = danacoProgramPorts({ gate: gateResources(join(workspace, "config-empty"), catalog) });
  const handler = danacoHookRegistrations(runtimeFor(), extra).find(
    (item) => item.target === "PreToolUse" && item.handler.name === "dcc_programs_hook:before",
  );
  const decision = await handler?.handler.run(
    { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "inkscape" }, session_id: "s1" },
    contextFor("PreToolUse"),
  );
  expect(decision).toBeUndefined();
});

test("a disabled Stop agent port passes without a decision", async () => {
  const runtime = runtimeFor({
    DCC_REQUEST_AGENT: "off",
    DCC_COMPLIANCE_AGENT: "off",
    DCC_BREVITY_AGENT: "off",
    DANACO_WORK_STATE: join(workspace, "work-state"),
  });
  const extra = danacoProgramPorts({ stop: stopResources() });
  const registrations = danacoHookRegistrations(runtime, extra);
  for (const program of STOP_PROGRAMS) {
    const handler = registrations.find((item) => item.target === "Stop" && item.handler.name === program);
    expect(handler).toBeDefined();
    const decision = await handler?.handler.run(
      { hook_event_name: "Stop", session_id: "s1" },
      contextFor("Stop"),
    );
    expect(decision).toBeUndefined();
  }
});
