// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przenoszą przypadki launchera w Pythonie: wyszukiwanie profili pomija katalogi
// zastrzeżone, dowiązanie etapu nie może wskazywać pliku spoza katalogu usługi, a wykaz zmiennych
// jest wymagany.

import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ProfileError,
  forbiddenVariables,
  isServerStore,
  localServer,
  profileDirectory,
  renderedProfiles,
  stageProgram,
  stageVersion,
} from "../../src/launcher/profiles.ts";

function accounts() {
  const base = mkdtempSync(join(tmpdir(), "profiles-"));
  const store = join(base, "store");
  const root = join(base, "etc");
  const relatives = [
    "account/project/profile",
    "account/keys/keys",
    "account/desktop/settings",
    "account/rules/policy",
    "rules/project/other",
  ];
  for (const relative of relatives) {
    mkdirSync(join(root, relative), { recursive: true });
    writeFileSync(join(root, relative, "launch.json"), "{}");
  }
  return { base, store, root, layout: { root, serverStore: true } };
}

test("rendered profiles list project profiles only", () => {
  const { store, root, layout } = accounts();
  expect([...renderedProfiles(store, layout).entries()]).toEqual([
    ["project/profile", join(root, "account/project/profile")],
  ]);
});

test("the profile directory skips reserved account subdirectories", () => {
  const { store, root, layout } = accounts();
  const expected = join(root, "account/project/profile");
  expect(profileDirectory(store, "project/profile", layout)).toBe(expected);
  expect(profileDirectory(store, "keys/keys", layout)).toBe(join(store, "profiles/keys/keys"));
  expect(profileDirectory(store, "project/profile", layout, "other")).toBe(
    join(root, "other/project/profile"),
  );
});

test("a profile found under two accounts is refused", () => {
  const { store, root, layout } = accounts();
  mkdirSync(join(root, "second/project/profile"), { recursive: true });
  writeFileSync(join(root, "second/project/profile/launch.json"), "{}");
  expect(() => profileDirectory(store, "project/profile", layout)).toThrow(ProfileError);
});

test("a test store keeps profiles in its profiles directory", () => {
  const { store } = accounts();
  mkdirSync(join(store, "profiles/p/a"), { recursive: true });
  const layout = { root: "/nonexistent", serverStore: false };
  expect(profileDirectory(store, "p/a", layout)).toBe(join(store, "profiles/p/a"));
  expect([...renderedProfiles(store, layout).keys()]).toEqual(["p/a"]);
});

test("only the server service directory counts as a server store", () => {
  expect(isServerStore("/danaco-nexus/danaco-services/danaco-code-cli")).toBe(true);
  expect(isServerStore("/tmp/danaco-code-cli")).toBe(false);
  expect(localServer("danaco-nexus.local")).toBe("danaco-nexus");
  expect(() => localServer("laptop")).toThrow("Server 'laptop' is not supported");
});

test("the stage link must point to an executable file inside the service directory", () => {
  const { base, store } = accounts();
  const version = join(store, "versions/2.1.308");
  mkdirSync(version, { recursive: true });
  mkdirSync(join(store, "bin"), { recursive: true });
  writeFileSync(join(version, "danaco-code-cli"), "#!/bin/sh\n");
  chmodSync(join(version, "danaco-code-cli"), 0o755);
  symlinkSync(join(version, "danaco-code-cli"), join(store, "bin/danaco-code-cli-production"));
  const production = stageProgram(store, "production");
  expect(production).toBe(join(store, "bin/danaco-code-cli-production"));
  expect(stageVersion(production)).toBe("2.1.308");
  const outside = join(base, "outside");
  writeFileSync(outside, "#!/bin/sh\n");
  chmodSync(outside, 0o755);
  symlinkSync(outside, join(store, "bin/danaco-code-cli-staging"));
  expect(() => stageProgram(store, "staging")).toThrow("outside the Code CLI service directory");
});

test("forbidden variables come from the catalog and a missing catalog stops the start", () => {
  const { base } = accounts();
  const catalog = join(base, "srv/danaco-config/danaco-code-cli-config/variables");
  mkdirSync(catalog, { recursive: true });
  const variables = {
    HTTPS_PROXY: { class: "forbid" },
    NODE_OPTIONS: { class: "forbid" },
    LANG: { class: "set" },
  };
  writeFileSync(join(catalog, "code-cli-variables.json"), JSON.stringify({ variables }));
  expect(forbiddenVariables("srv", base)).toEqual(new Set(["HTTPS_PROXY", "NODE_OPTIONS"]));
  expect(() => forbiddenVariables("missing", base)).toThrow("The session start was stopped.");
});
