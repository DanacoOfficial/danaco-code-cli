// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy wykrywania profilu: jawna zmienna, auto-detekcja server/standalone, marker infrastruktury i
// polityka degradacji guardów.

import { expect, test } from "bun:test";
import { resolveProfile, profileMode, isStandalone, hasDanacoInfra, guardsEnforced } from "../../src/config/profile.ts";

const never = () => false;
const always = () => true;

test("default profile is standalone with warn guards", () => {
  const profile = resolveProfile({ env: {}, hostname: "laptop", exists: never });
  expect(profile.mode).toBe("standalone");
  expect(profile.guardsMode).toBe("warn");
  expect(profile.hasDanacoInfra).toBe(false);
});

test("explicit DANACO_PROFILE overrides detection", () => {
  expect(profileMode({ env: { DANACO_PROFILE: "server" }, hostname: "laptop", exists: never })).toBe("server");
  expect(profileMode({ env: { DANACO_PROFILE: "standalone" }, hostname: "nexus", exists: always })).toBe("standalone");
});

test("auto server requires known host and infrastructure marker", () => {
  const env = { DANACO_KNOWN_SERVERS: "nexus,build", DANACO_INFRA_MARKER: "/infra" };
  expect(profileMode({ env, hostname: "nexus", exists: always })).toBe("server");
  expect(profileMode({ env, hostname: "nexus", exists: never })).toBe("standalone");
  expect(profileMode({ env, hostname: "laptop", exists: always })).toBe("standalone");
});

test("guards mode follows profile but honours explicit override", () => {
  const serverEnv = { DANACO_KNOWN_SERVERS: "nexus", DANACO_INFRA_MARKER: "/infra" };
  expect(resolveProfile({ env: serverEnv, hostname: "nexus", exists: always }).guardsMode).toBe("enforce");
  expect(resolveProfile({ env: { DANACO_GUARDS_MODE: "warn" }, hostname: "nexus", exists: always }).guardsMode).toBe("warn");
  expect(isStandalone({ env: {}, hostname: "laptop", exists: never })).toBe(true);
});

test("guardsEnforced reflects default and strict override", () => {
  expect(guardsEnforced({ env: {}, hostname: "laptop", exists: never })).toBe(false);
  expect(guardsEnforced({ env: { DANACO_CODE_CLI_GUARDS_STRICT: "true" }, hostname: "laptop", exists: never })).toBe(true);
});

test("hasDanacoInfra needs marker variable and present path", () => {
  expect(hasDanacoInfra({ env: {}, exists: always })).toBe(false);
  expect(hasDanacoInfra({ env: { DANACO_INFRA_MARKER: "/infra" }, exists: always })).toBe(true);
  expect(hasDanacoInfra({ env: { DANACO_INFRA_MARKER: "/infra" }, exists: never })).toBe(false);
});
