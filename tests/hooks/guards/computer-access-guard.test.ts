// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { describe, expect, test } from "bun:test";
import { bindAccounts } from "../../../src/hooks/danaco/guards/accounts-guard.ts";
import {
  bindComputerAccessGuard,
  decision,
  evaluateCommand,
  loadProtected,
  processAccount,
} from "../../../src/hooks/danaco/guards/computer-access-guard.ts";
import type { SessionDecision, SessionMarkerPort } from "../../../src/hooks/danaco/guards/computer-access-guard.ts";
import { ENV, label, loadFixture, messages, mockSystem } from "./guard-fixtures.ts";

interface Fixture {
  files: Record<string, string>;
  sessions: Record<string, SessionDecision>;
  builtin: { command: string; expected: string | null }[];
  extended: { command: string; expected: string | null }[];
  decisions: {
    session: string;
    tool: string;
    input: Record<string, unknown>;
    account: string;
    unlocked: boolean;
    expected: string | null;
  }[];
}

const fixture = loadFixture<Fixture>("computer-access-guard");
const system = mockSystem(fixture.files);
const quiet = { env: ENV, system, stderr: () => {} };
const builtin = loadProtected(quiet, "/syntetyczne/nie-ma.json");
const extended = loadProtected(quiet, "/syntetyczne/nodes.json");
const accounts = bindAccounts({ env: { ...ENV, DANACO_GUARD_ACCOUNTS: "/syntetyczne/accounts-pc.conf" }, system, stderr: () => {} });

/** Znacznik sesji zwracający stałą decyzję, z dostępem liczonym jak w module znacznika. */
function markerPort(session: SessionDecision): SessionMarkerPort {
  return {
    decision: () => session,
    computerAccess: (account, value) => {
      if (value.mode === "znacznik") return Boolean(value.marker?.["computer"]);
      if (value.mode === "brak-znacznika") return false;
      return accounts.computerAccess().includes(account);
    },
  };
}

describe("computer access evaluation with built-in values matches the server guard", () => {
  for (const item of fixture.builtin) {
    test(`evaluates ${label(item.command)} with the same reason`, () => {
      expect(evaluateCommand(item.command, builtin, messages)).toBe(item.expected);
    });
  }
});

describe("computer access evaluation with registry values matches the server guard", () => {
  for (const item of fixture.extended) {
    test(`evaluates ${label(item.command)} with the registry entries and the same reason`, () => {
      expect(evaluateCommand(item.command, extended, messages)).toBe(item.expected);
    });
  }
});

describe("computer access decisions match the server guard", () => {
  for (const item of fixture.decisions) {
    const state = item.unlocked ? "an unlocked" : "a locked";
    test(`decides ${item.tool} for ${item.account} in ${state} session with the ${item.session} marker mode`, () => {
      const session = fixture.sessions[item.session] as SessionDecision;
      const deps = { messages, ...quiet, protectedValues: builtin, sessionMarker: markerPort(session), accounts };
      expect(decision(item.tool, item.input, item.account, item.unlocked, deps)).toBe(item.expected);
    });
  }
});

test("a damaged registry keeps the built-in values and reports the problem", () => {
  const lines: string[] = [];
  const damaged = loadProtected({ env: ENV, system: mockSystem({ "/x.json": "{ to nie jest json" }), stderr: (line) => lines.push(line) }, "/x.json");
  expect(lines.some((line) => line.includes("nieczytelny"))).toBe(true);
  expect(evaluateCommand("ssh danaco-official-pc true", damaged, messages)).not.toBeNull();
});

test("a failing evaluation denies only a command that mentions the computer", () => {
  const session = fixture.sessions["konto"] as SessionDecision;
  let stderr = "";
  const deps = {
    messages, env: ENV, system, stderr: (line: string) => (stderr += line), protectedValues: builtin,
    sessionMarker: markerPort(session), accounts,
    evaluator: () => {
      throw new Error("usterka");
    },
  };
  expect(decision("Bash", { command: "ssh danaco-official-pc true" }, "danaco-official", false, deps)).not.toBeNull();
  expect(decision("Bash", { command: "ls /danaco" }, "danaco-official", false, deps)).toBeNull();
  expect(stderr).not.toBe("");
});

test("the process account falls back to the numeric identifier without a name", () => {
  expect(processAccount(() => ({ uid: 1234 }))).toBe("uid-1234");
  const bound = bindComputerAccessGuard(
    { messages, ...quiet, protectedValues: builtin, sessionMarker: markerPort(fixture.sessions["brak"] as SessionDecision), accounts },
    () => ({ uid: 0, name: "root" }),
  );
  expect(bound.processAccount()).toBe("root");
});
