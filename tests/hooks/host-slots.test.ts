// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy slotów położenia infrastruktury w profilach `standalone` i `server`.

import { expect, test } from "bun:test";
import {
  SERVER_CONFIG_RELATIVE,
  configPath,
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
} from "../../src/hooks/danaco/host-slots.ts";

const STANDALONE = { DANACO_PROFILE: "standalone" };
const SERVER = { DANACO_PROFILE: "server" };

test("standalone bez slotów nie zakłada infrastruktury serwera", () => {
  expect(hostRoots(STANDALONE)).toEqual([]);
  expect(hostPath("nexus", "x", STANDALONE)).toBe("");
  expect(nexusName(STANDALONE)).toBe("");
});

test("profil server zachowuje wartości historyczne, a slot je zastępuje", () => {
  expect(hostRoots(SERVER)).toEqual(["/danaco-nexus", "/danaco-server"]);
  expect(hostRoots({ ...SERVER, DANACO_HOST_NEXUS_ROOT: "/srv/a" })).toEqual(["/srv/a", "/danaco-server"]);
  expect(hostRoots({ ...STANDALONE, DANACO_HOST_SERVER_ROOT: "/srv/b" })).toEqual(["/srv/b"]);
  expect(hostPath("nexus", "/a/b", { ...STANDALONE, DANACO_HOST_NEXUS_ROOT: "/srv/a" })).toBe("/srv/a/a/b");
});

test("ścieżki konfiguracji, programów i stanu zależą od profilu i slotów", () => {
  const standalone = { ...STANDALONE, DANACO_CONFIG_ROOT: "/config/p", DANACO_STATE_ROOT: "/state/p", DANACO_DATA_ROOT: "/data/p" };
  expect(configPath("modes/x.conf", standalone)).toBe("/config/p/modes/x.conf");
  expect(systemStatePath("hook-rules", standalone)).toBe("/state/p/system/hook-rules");
  expect(programsRoot(standalone)).toBe("/data/p/programs");
  expect(programsPath("bin", { ...standalone, DANACO_PROGRAMS_ROOT: "/srv/programs" })).toBe("/srv/programs/bin");
  const server = { ...SERVER, DANACO_HOST_NEXUS_ROOT: "/srv/a" };
  expect(configPath("modes/x.conf", server)).toBe(`/srv/a/${SERVER_CONFIG_RELATIVE}/modes/x.conf`);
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

