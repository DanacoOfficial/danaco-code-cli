// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/team-tools.test.ts
// Responsibility:   Testy narzędzi zespołu: tworzenie, rozwiązanie z parkowaniem, stan i kontrola bramki uprawnień.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { ToolError } from "@danaco-code-cli/engine/tools/tool.ts";
import type { PermissionDecision, ToolContext, ToolResult } from "@danaco-code-cli/engine/tools/tool.ts";
import { runTeamCreate, runTeamStatus, runTeamTeardown, teamTools } from "@danaco-code-cli/engine/tools/agents/team-tools.ts";

let sessionDir: string;
beforeEach(() => { sessionDir = mkdtempSync(join(tmpdir(), "danaco-team-tools-")); });
afterEach(() => { rmSync(sessionDir, { recursive: true, force: true }); });

/** Kontekst narzędzia z katalogiem sesji testu i jawną decyzją bramki. */
function ctx(options: { env?: Record<string, string>; decision?: PermissionDecision } = {}): ToolContext {
  return {
    config: resolveConfig({}),
    env: options.env ?? {},
    clock: systemClock,
    signal: new AbortController().signal,
    cwd: "/repo",
    session: { dir: sessionDir, id: "s1" },
    emit: () => {},
    permission: async () => options.decision ?? { behavior: "allow" },
  };
}

async function expectError(promise: Promise<unknown>, code: string): Promise<ToolError> {
  try {
    await promise;
  } catch (failure) {
    expect(failure).toBeInstanceOf(ToolError);
    expect((failure as ToolError).code).toBe(code);
    return failure as ToolError;
  }
  throw new Error("expected error " + code);
}

function teamData(result: ToolResult): { team: { name: string; members: unknown[]; budgetUsd: number } } {
  return result.data as { team: { name: string; members: unknown[]; budgetUsd: number } };
}

test("TeamCreate writes zespol.json with the default roles and TeamStatus reads it back", async () => {
  const created = await runTeamCreate({ team_name: "review" }, ctx());
  expect(existsSync(join(sessionDir, "zespol.json"))).toBe(true);
  expect(teamData(created).team.name).toBe("review");
  expect(teamData(created).team.members.length).toBe(4);
  expect(teamData(created).team.budgetUsd).toBe(30);
  const status = await runTeamStatus({}, ctx());
  expect((status.data as { active: boolean }).active).toBe(true);
  expect(teamData(status).team.members.length).toBe(4);
});

test("TeamCreate honours custom roles and budget", async () => {
  const created = await runTeamCreate({ team_name: "pair", roles: ["researcher", "controller"], budget_usd: 12 }, ctx());
  expect(teamData(created).team.members.map((member) => (member as { name: string }).name)).toEqual(["researcher", "controller"]);
  expect(teamData(created).team.budgetUsd).toBe(12);
});

test("TeamCreate validates the team name and the role list", async () => {
  await expectError(runTeamCreate({}, ctx()), "invalid_argument");
  await expectError(runTeamCreate({ team_name: "x", roles: "nope" }, ctx()), "invalid_argument");
  await expectError(runTeamCreate({ team_name: "x", roles: ["ok", ""] }, ctx()), "invalid_argument");
});

test("a second TeamCreate is blocked while a team is active", async () => {
  await runTeamCreate({ team_name: "first" }, ctx());
  const conflict = await expectError(runTeamCreate({ team_name: "second" }, ctx()), "conflict");
  expect(conflict.message).toContain("already active");
});

test("TeamCreate denied by the gate creates nothing", async () => {
  await expectError(runTeamCreate({ team_name: "review" }, ctx({ decision: { behavior: "deny", reason: "no" } })), "permission");
  expect(existsSync(join(sessionDir, "zespol.json"))).toBe(false);
});

test("TeamTeardown parks the team and a parked team blocks a new one, then TeamStatus shows stopped", async () => {
  await runTeamCreate({ team_name: "review" }, ctx());
  const torn = await runTeamTeardown({}, ctx());
  expect((torn.data as { parkUntil: number }).parkUntil).toBeGreaterThan(Date.now());
  const blocked = await expectError(runTeamCreate({ team_name: "again" }, ctx()), "conflict");
  expect(blocked.message).toContain("parked");
  const status = await runTeamStatus({}, ctx());
  expect((status.data as { active: boolean }).active).toBe(false);
});

test("TeamTeardown reports no team and is idempotent on an already stopped team", async () => {
  await expectError(runTeamTeardown({}, ctx()), "not_found");
  await runTeamCreate({ team_name: "review" }, ctx());
  await runTeamTeardown({}, ctx());
  const again = await runTeamTeardown({}, ctx());
  expect((again.data as { alreadyStopped: boolean }).alreadyStopped).toBe(true);
});

test("TeamTeardown allows a fresh team once the park window elapsed", async () => {
  await runTeamCreate({ team_name: "review" }, ctx({ env: { DANACO_CODE_CLI_TEAM_TEARDOWN_PARK_MS: "0" } }));
  await runTeamTeardown({}, ctx({ env: { DANACO_CODE_CLI_TEAM_TEARDOWN_PARK_MS: "0" } }));
  const fresh = await runTeamCreate({ team_name: "next" }, ctx({ env: { DANACO_CODE_CLI_TEAM_TEARDOWN_PARK_MS: "0" } }));
  expect(teamData(fresh).team.name).toBe("next");
});

test("TeamStatus without a team returns a null team", async () => {
  const status = await runTeamStatus({}, ctx());
  expect((status.data as { team: unknown }).team).toBeNull();
  expect(status.text).toContain("No team");
});

test("teamTools exposes the three team tools with their side effects and schemas", () => {
  const tools = teamTools();
  expect(tools.map((tool) => tool.name)).toEqual(["TeamCreate", "TeamTeardown", "TeamStatus"]);
  expect(tools[0]!.sideEffects).toBe("write");
  expect(tools[0]!.inputSchema.required).toEqual(["team_name"]);
  expect(JSON.stringify(tools[0]!.inputSchema.properties["task"])).toContain("\"maxLength\":4000");
  expect(JSON.stringify(tools[0]!.inputSchema.properties["notes"])).toContain("\"maxLength\":2000");
  expect(tools[1]!.annotations?.idempotentHint).toBe(true);
  expect(tools[2]!.sideEffects).toBe("read");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
