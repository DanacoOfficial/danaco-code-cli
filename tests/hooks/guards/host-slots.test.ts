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
import {
  SERVER_CONFIG_RELATIVE,
  configPath,
  degradedDecision,
  hostPath,
  hostRoots,
  nexusName,
  programsPath,
  programsRoot,
  serverConfigPathOf,
  serverRootOf,
  serverStatePathOf,
  sessionsCache,
  sessionsRoot,
  systemStatePath,
} from "../../../src/hooks/danaco/guards/host-slots.ts";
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
  const missing = Object.assign(new Error("brak pliku"), { code: "ENOENT" });
  const env = { ...STANDALONE, DANACO_CONFIG_ROOT: "/config/product" };
  const deps = { env, system: { readText: () => { throw missing; } }, stderr: (line: string) => lines.push(line) };
  expect(accountsFilePath(deps)).toBe("/config/product/guards/accounts.conf");
  expect(loadAccounts(deps).zawsze_odblokowane).toEqual([]);
  expect(bindAccounts(deps).computerAccess()).toEqual([]);
  expect(lines).toEqual([]);
});

test("plik kont wskazuje zmienna DANACO_ACCOUNTS_FILE, a w profilu server brak pliku jest zgłaszany", () => {
  const lines: string[] = [];
  const missing = Object.assign(new Error("brak pliku"), { code: "ENOENT" });
  const deps = { env: { ...SERVER, DANACO_ACCOUNTS_FILE: "/etc/own/accounts.conf" }, system: { readText: () => { throw missing; } }, stderr: (line: string) => lines.push(line) };
  expect(accountsFilePath(deps)).toBe("/etc/own/accounts.conf");
  expect(loadAccounts(deps).zawsze_odblokowane).toEqual([]);
  expect(lines.length).toBe(1);
});

test("ścieżki konfiguracji, programów i stanu zależą od profilu i slotów", () => {
  const standalone = { ...STANDALONE, DANACO_CONFIG_ROOT: "/config/p", DANACO_STATE_ROOT: "/state/p", DANACO_DATA_ROOT: "/data/p" };
  expect(configPath("guards/x.conf", standalone)).toBe("/config/p/guards/x.conf");
  expect(systemStatePath("hook-rules", standalone)).toBe("/state/p/system/hook-rules");
  expect(programsRoot(standalone)).toBe("/data/p/programs");
  expect(programsPath("bin", { ...standalone, DANACO_PROGRAMS_ROOT: "/srv/programs" })).toBe("/srv/programs/bin");
  const server = { ...SERVER, DANACO_HOST_NEXUS_ROOT: "/srv/a" };
  expect(configPath("guards/x.conf", server)).toBe(`/srv/a/${SERVER_CONFIG_RELATIVE}/guards/x.conf`);
  expect(systemStatePath("hook-rules", server)).toBe("/srv/a/danaco-cache/system/hook-rules");
  expect(programsRoot(server)).toBe("/srv/a/danaco-programs");
});

test("sesje i serwery bez slotów nie dają ścieżek serwerowych poza profilem server", () => {
  const standalone = { ...STANDALONE, DANACO_DATA_ROOT: "/data/p", DANACO_CACHE_ROOT: "/cache/p", DANACO_CONFIG_ROOT: "/config/p" };
  expect(serverRootOf("host-a", standalone)).toBe("");
  expect(serverRootOf("host-a", SERVER)).toBe("/host-a");
  expect(sessionsRoot("host-a.example", standalone)).toBe("/data/p/sessions");
  expect(sessionsCache("host-a", standalone)).toBe("/cache/p/accounts");
  expect(sessionsRoot("host-a.example", SERVER)).toBe("/host-a/danaco-users/sessions");
  expect(sessionsRoot("host-a", { ...SERVER, DANACO_SESSIONS_ROOT: "/own/sessions" })).toBe("/own/sessions");
  expect(sessionsCache("host-a", { ...SERVER, DANACO_SESSIONS_ROOT: "/own/sessions" })).toBe("");
  expect(serverConfigPathOf("host-a", "rules/x.md", standalone)).toBe("/config/p/rules/x.md");
  expect(serverStatePathOf("host-a", "hook-rules", { ...standalone, DANACO_STATE_ROOT: "/state/p" })).toBe("/state/p/hook-rules");
});

test("opakowania kosza zależą od profilu", () => {
  const command = "sudo /danaco-nexus/danaco-programs/bin/rm -rf /tmp/x";
  expect(evaluateDelete(command, { messages, env: SERVER })).toBeNull();
  expect(evaluateDelete(command, { messages, env: STANDALONE })).not.toBeNull();
});
