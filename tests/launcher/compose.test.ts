// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy sprawdzają, że profil z katalogu kont przechodzi pełną kontrolę z pluginem, a złożenie
// sesji daje środowisko, argumenty, pliki katalogu sesji i listę serwerów aplikacji.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composeSession, loadProfile } from "../../src/launcher/compose.ts";
import { OVERLAY_PROFILE, context, launch, plugin } from "./helpers.ts";

function installProfile(): { store: string; layout: { root: string; serverStore: boolean } } {
  const base = mkdtempSync(join(tmpdir(), "compose-"));
  const root = join(base, "etc");
  const directory = join(root, "danaco-official", ...OVERLAY_PROFILE.split("/"));
  mkdirSync(join(directory, "plugin"), { recursive: true });
  writeFileSync(join(directory, "launch.json"), JSON.stringify(launch(), null, 2), { mode: 0o600 });
  for (const [path, bytes] of Object.entries(plugin())) {
    const target = join(directory, "plugin", path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, bytes);
  }
  return { store: join(base, "store"), layout: { root, serverStore: true } };
}

test("a profile from the accounts directory is loaded with its plugin checked", () => {
  const { store, layout } = installProfile();
  const loaded = loadProfile(store, OVERLAY_PROFILE, layout, false);
  expect(loaded.profile).toBe(OVERLAY_PROFILE);
});

test("composing a session yields environment, arguments, files and application servers", () => {
  const composed = composeSession({
    launch: launch(),
    callerArguments: ["-p", "--input-format", "stream-json", "--output-format", "stream-json"],
    context: context("application"),
    server: "danaco-nexus",
    forbidden: new Set(),
    cwd: "/work",
    newId: "11111111-1111-4111-8111-111111111111",
  });
  expect(composed.environment.HOME).toBe("/srv/konto/files");
  expect(composed.arguments).toContain("--input-format");
  expect(Object.keys(composed.files).length).toBeGreaterThan(0);
  expect(composed.startDirectory).toBe("/work");
  expect(composed.applicationServers).toEqual([]);
  const terminal = composeSession({
    launch: launch(),
    callerArguments: [],
    context: context("terminal"),
    server: "danaco-nexus",
    forbidden: new Set(),
    cwd: "/work",
    newId: "11111111-1111-4111-8111-111111111111",
  });
  expect(terminal.applicationServers).toBeNull();
});
