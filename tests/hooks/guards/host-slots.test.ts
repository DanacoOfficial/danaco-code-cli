// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy slotów położenia infrastruktury i degradacji guardów w profilu `standalone`.

import { expect, test } from "bun:test";
import { bindAccounts, accountsFilePath, loadAccounts } from "../../../src/hooks/danaco/guards/accounts-guard.ts";
import { evaluate as evaluateDelete } from "../../../src/hooks/danaco/guards/delete-guard.ts";
import { dataRoots, diskGuardHook } from "../../../src/hooks/danaco/guards/disk-guard.ts";
import { degradedDecision, hostPath, hostRoots, nexusName } from "../../../src/hooks/danaco/guards/host-slots.ts";
import { messages } from "./guard-fixtures.ts";

const STANDALONE = { DANACO_PROFILE: "standalone" };
const SERVER = { DANACO_PROFILE: "server" };

test("standalone bez slotów nie zakłada infrastruktury serwera", () => {
  expect(hostRoots(STANDALONE)).toEqual([]);
  expect(hostPath("nexus", "x", STANDALONE)).toBe("");
  expect(nexusName(STANDALONE)).toBe("");
  expect(dataRoots(STANDALONE)).toEqual([]);
});

test("profil server zachowuje wartości historyczne, a slot je zastępuje", () => {
  expect(hostRoots(SERVER)).toEqual(["/danaco-nexus", "/danaco-server"]);
  expect(hostRoots({ ...SERVER, DANACO_HOST_NEXUS_ROOT: "/srv/a" })).toEqual(["/srv/a", "/danaco-server"]);
  expect(hostRoots({ ...STANDALONE, DANACO_HOST_SERVER_ROOT: "/srv/b" })).toEqual(["/srv/b"]);
  expect(hostPath("nexus", "/a/b", { ...STANDALONE, DANACO_HOST_NEXUS_ROOT: "/srv/a" })).toBe("/srv/a/a/b");
});

test("odmowa degraduje do warn poza wymuszonym guardem", () => {
  expect(degradedDecision("deny", STANDALONE)).toBe("warn");
  expect(degradedDecision("deny", SERVER)).toBe("deny");
  expect(degradedDecision("deny", { ...STANDALONE, DANACO_GUARDS_MODE: "enforce" })).toBe("deny");
  expect(degradedDecision("ask", STANDALONE)).toBe("ask");
});

test("guard dysku w standalone przepuszcza zapis bez tablicy infrastruktury serwera", () => {
  const event = { tool_name: "Write", tool_input: { file_path: "/opt/x.txt" }, cwd: "/root" };
  const run = diskGuardHook(event, { messages, env: STANDALONE, mounts: [["/", "8:1"], ["/danaco-nexus", "8:2"]] });
  expect(run.output).toBeUndefined();
});

test("guard dysku w standalone ze slotem ostrzega zamiast odmawiać", () => {
  const event = { tool_name: "Write", tool_input: { file_path: "/opt/x.txt" }, cwd: "/root" };
  const env = { ...STANDALONE, DANACO_HOST_NEXUS_ROOT: "/danaco-nexus" };
  const run = diskGuardHook(event, { messages, env, mounts: [["/", "8:1"], ["/danaco-nexus", "8:2"]] });
  expect(run.output?.hookSpecificOutput).toBeUndefined();
  expect(run.output?.systemMessage).toContain("ostrzeżenie");
});

test("lista kont bez infrastruktury jest pusta i nie zgłasza błędu", () => {
  const lines: string[] = [];
  const deps = { env: STANDALONE, system: { readText: () => { throw new Error("nie powinno być odczytu"); } }, stderr: (line: string) => lines.push(line) };
  expect(accountsFilePath(deps)).toBe("");
  expect(loadAccounts(deps).zawsze_odblokowane).toEqual([]);
  expect(bindAccounts(deps).computerAccess()).toEqual([]);
  expect(lines).toEqual([]);
});

test("opakowania kosza zależą od profilu", () => {
  const command = "sudo /danaco-nexus/danaco-programs/bin/rm -rf /tmp/x";
  expect(evaluateDelete(command, { messages, env: SERVER })).toBeNull();
  expect(evaluateDelete(command, { messages, env: STANDALONE })).not.toBeNull();
});
