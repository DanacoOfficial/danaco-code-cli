// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/team.test.ts
// Responsibility:   Testy stanu zespołu: projekcja natywnego dokumentu, budowa i rozwiązanie zespołu, magazyn pliku oraz zdarzenia TeammateIdle i TaskCompleted z szyną i przekazaniem do hooków.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  TEAM,
  TEAM_VERSION,
  TeamStore,
  buildCreateDoc,
  isActive,
  isNativeTeamDoc,
  nodeTeamIo,
  orderMembers,
  parkExpired,
  projectTeamState,
  readTeamSettings,
  roleMembers,
  teamFilePath,
  teamMembers,
  teamVariableNames,
  teardownDoc,
} from "@danaco-code-cli/engine/agents/team.ts";
import type { CreateInput, NativeTeamDoc, TeamIo } from "@danaco-code-cli/engine/agents/team.ts";
import { TeamEventBus, forwardToHook, taskCompleted, teammateIdle } from "@danaco-code-cli/engine/agents/team-events.ts";

/** Dokument natywny z definicjami ról i jednym zleceniem. */
function sampleDoc(overrides: Partial<NativeTeamDoc> = {}): NativeTeamDoc {
  return {
    version: TEAM_VERSION,
    id: "ab12cd34",
    name: "review",
    session: "s1",
    state: "active",
    budget_usd: 12,
    since: "2026-11-18T10:00:00Z",
    roles: { researcher: { label: "badacz", type: "rozpoznanie" }, executor: { label: "wykonawca", type: "wykonawca" } },
    orders: [{ nr: 3, rola: "executor", stan: "pracuje", nazwa: "executor-3" }],
    ...overrides,
  };
}

test("the TEAM group exposes the head variable and short member names and reads overrides", () => {
  expect(TEAM.head).toBe("DANACO_CODE_CLI_TEAM");
  const names = teamVariableNames();
  expect(names[0]).toBe("DANACO_CODE_CLI_TEAM");
  expect(names).toContain("DANACO_CODE_CLI_TEAM_TEARDOWN_PARK_MS");
  expect(names).toContain("DANACO_CODE_CLI_TEAM_BROADCAST_MAX");
  const defaults = readTeamSettings({});
  expect(defaults.TEARDOWN_PARK_MS).toBe(30000);
  expect(defaults.INBOX_POLL_MS).toBe(700);
  expect(defaults.REMOTE_SESSION).toBe(false);
  expect(defaults.BROADCAST_MAX).toBe(20);
  const custom = readTeamSettings({ DANACO_CODE_CLI_TEAM_BROADCAST_MAX: "3", DANACO_CODE_CLI_TEAM_REMOTE_SESSION: "true" });
  expect(custom.BROADCAST_MAX).toBe(3);
  expect(custom.REMOTE_SESSION).toBe(true);
});

test("isNativeTeamDoc accepts the right version and rejects other shapes", () => {
  expect(isNativeTeamDoc(sampleDoc())).toBe(true);
  expect(isNativeTeamDoc({ version: 2, state: "active" })).toBe(false);
  expect(isNativeTeamDoc({ version: TEAM_VERSION })).toBe(false);
  expect(isNativeTeamDoc(null)).toBe(false);
  expect(isNativeTeamDoc("doc")).toBe(false);
});

test("the projection maps roles and orders into members and the port fields", () => {
  const state = projectTeamState(sampleDoc());
  expect(state.name).toBe("review");
  expect(state.budgetUsd).toBe(12);
  expect(state.createdAt).toBe("2026-11-18T10:00:00Z");
  expect(state.members).toEqual([
    { name: "researcher", role: "rozpoznanie", state: "idle" },
    { name: "executor", role: "wykonawca", state: "idle" },
    { name: "executor-3", role: "executor", state: "pracuje", agentNumber: 3 },
  ]);
});

test("member helpers tolerate missing and malformed entries", () => {
  expect(roleMembers(undefined)).toEqual([]);
  expect(orderMembers(undefined)).toEqual([]);
  expect(orderMembers([null, "text", { role: "r", number: 7 }])).toEqual([{ name: "r", role: "r", state: "working", agentNumber: 7 }]);
  const fallback = projectTeamState({ version: TEAM_VERSION, state: "stopped" });
  expect(fallback.name).toBe("team");
  expect(fallback.members).toEqual([]);
  expect(teamMembers(sampleDoc()).length).toBe(3);
});

test("isActive and parkExpired follow the document state and park window", () => {
  expect(isActive(sampleDoc())).toBe(true);
  expect(isActive(sampleDoc({ state: "stopped" }))).toBe(false);
  expect(parkExpired(sampleDoc({ state: "active" }), 0)).toBe(false);
  expect(parkExpired(sampleDoc({ state: "stopped", park_until: 5000 }), 4000)).toBe(false);
  expect(parkExpired(sampleDoc({ state: "stopped", park_until: 5000 }), 6000)).toBe(true);
  expect(parkExpired(sampleDoc({ state: "stopped", park_until: null }), 0)).toBe(true);
});

test("buildCreateDoc produces an active document and teardownDoc parks it", () => {
  const input: CreateInput = { name: "review", session: "s1", cwd: "/repo", budgetUsd: 8, task: "check", roles: { researcher: { label: "badacz", type: "rozpoznanie" } }, id: "deadbeef" };
  const doc = buildCreateDoc(input, "2026-11-19T00:00:00Z");
  expect(doc.version).toBe(TEAM_VERSION);
  expect(doc.state).toBe("active");
  expect(doc.id).toBe("deadbeef");
  expect(doc.orders).toEqual([]);
  expect(doc.roles).toEqual({ researcher: { label: "badacz", type: "rozpoznanie" } });
  const stopped = teardownDoc(doc, "2026-11-19T00:10:00Z", 600000, 30000);
  expect(stopped.state).toBe("stopped");
  expect(stopped.stopped_at).toBe("2026-11-19T00:10:00Z");
  expect(stopped.park_until).toBe(630000);
});

test("TeamStore reads, projects and writes documents over injected io", () => {
  const files = new Map<string, string>();
  const io: TeamIo = { readText: (p) => files.get(p) ?? null, writeText: (p, c) => { files.set(p, c); }, exists: (p) => files.has(p) };
  const store = new TeamStore(io);
  const path = teamFilePath("/session");
  expect(path).toBe("/session/zespol.json");
  expect(store.read(path)).toBeNull();
  store.writeDoc(path, sampleDoc());
  expect(store.readDoc(path)?.name).toBe("review");
  expect(store.read(path)?.name).toBe("review");
  files.set(path, "{ not json");
  expect(store.readDoc(path)).toBeNull();
  files.set(path, JSON.stringify({ version: 9, state: "active" }));
  expect(store.readDoc(path)).toBeNull();
});

test("nodeTeamIo round-trips a document on disk and reports a missing file as null", () => {
  const root = mkdtempSync(join(tmpdir(), "danaco-team-io-"));
  try {
    const io = nodeTeamIo();
    const path = join(root, "nested", "zespol.json");
    expect(io.readText(path)).toBeNull();
    expect(io.exists(path)).toBe(false);
    io.writeText(path, JSON.stringify(sampleDoc()));
    expect(io.exists(path)).toBe(true);
    const store = new TeamStore(io);
    expect(store.read(path)?.name).toBe("review");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("team event builders and the bus route by kind, to any and keep a bounded log", () => {
  expect(teammateIdle("worker-1", 10)).toEqual({ kind: "TeammateIdle", agent: "worker-1", at: 10 });
  expect(taskCompleted("worker-1", "5", 10)).toEqual({ kind: "TaskCompleted", agent: "worker-1", taskId: "5", at: 10 });
  const bus = new TeamEventBus({ logLimit: 2 });
  const idle: string[] = [];
  const any: string[] = [];
  const stop = bus.on("TeammateIdle", (event) => idle.push(event.agent));
  bus.onAny((event) => any.push(event.kind));
  bus.emit(teammateIdle("a", 1));
  bus.emit(taskCompleted("b", "2", 2));
  stop();
  bus.emit(teammateIdle("c", 3));
  expect(idle).toEqual(["a"]);
  expect(any).toEqual(["TeammateIdle", "TaskCompleted", "TeammateIdle"]);
  expect(bus.recent().length).toBe(2);
  expect(bus.recent(1).length).toBe(1);
  expect(bus.recent(0)).toEqual([]);
  expect(bus.recent(-1)).toEqual([]);
});

test("forwardToHook forwards only TaskCompleted events carrying a task id", () => {
  const bus = new TeamEventBus();
  const forwarded: Array<{ taskId: string }> = [];
  const stop = forwardToHook(bus, { emitTaskEvent: (_kind, payload) => forwarded.push({ taskId: payload.taskId }) });
  bus.emit(teammateIdle("a", 1));
  bus.emit(taskCompleted("b", "7", 2));
  bus.emit({ kind: "TaskCompleted", agent: "c", at: 3 });
  stop();
  bus.emit(taskCompleted("d", "9", 4));
  expect(forwarded).toEqual([{ taskId: "7" }]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
