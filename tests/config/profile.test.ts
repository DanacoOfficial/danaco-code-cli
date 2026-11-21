// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy wykrywania profilu: jawna zmienna, auto-detekcja server/standalone oraz marker infrastruktury.

import { expect, test } from "bun:test";
import { resolveProfile, profileMode, isStandalone, hasDanacoInfra } from "../../src/config/profile.ts";

const never = () => false;
const always = () => true;

test("default profile is standalone", () => {
  const profile = resolveProfile({ env: {}, hostname: "laptop", exists: never });
  expect(profile.mode).toBe("standalone");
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

test("standalone is detected for a host without the infrastructure marker", () => {
  expect(isStandalone({ env: {}, hostname: "laptop", exists: never })).toBe(true);
});

test("hasDanacoInfra needs marker variable and present path", () => {
  expect(hasDanacoInfra({ env: {}, exists: always })).toBe(false);
  expect(hasDanacoInfra({ env: { DANACO_INFRA_MARKER: "/infra" }, exists: always })).toBe(true);
  expect(hasDanacoInfra({ env: { DANACO_INFRA_MARKER: "/infra" }, exists: never })).toBe(false);
});
