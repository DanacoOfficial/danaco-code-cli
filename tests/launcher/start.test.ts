// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy sprawdzają start z profilem od opcji wywołania do zapisanych plików katalogu sesji.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareProfileLaunch, sessionNumber } from "../../src/launcher/start.ts";
import { OVERLAY_PROFILE, launch, plugin } from "./helpers.ts";

function host() {
  const base = mkdtempSync(join(tmpdir(), "start-"));
  const store = join(base, "store");
  const directory = join(store, "profiles", ...OVERLAY_PROFILE.split("/"));
  mkdirSync(join(directory, "plugin"), { recursive: true });
  writeFileSync(join(directory, "launch.json"), JSON.stringify(launch(), null, 2), { mode: 0o600 });
  for (const [path, bytes] of Object.entries(plugin())) {
    const target = join(directory, "plugin", path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, bytes);
  }
  const catalog = join(base, "danaco-nexus/danaco-config/danaco-code-cli-config/variables");
  mkdirSync(catalog, { recursive: true });
  writeFileSync(join(catalog, "code-cli-variables.json"), JSON.stringify({ variables: {} }));
  const home = join(base, "konto");
  mkdirSync(join(home, "sessions"), { recursive: true });
  return {
    account: "danaco-official",
    home,
    server: "danaco-nexus",
    cwd: "/work",
    configRoot: join(base, "etc"),
    variablesRoot: base,
    requireRoot: false,
    store,
  };
}

test("the session number comes from the session flags unless the session is forked", () => {
  expect(sessionNumber(["--session-id", "da54c7de-98c4"])).toBe("da54c7de-98c4");
  expect(sessionNumber(["--resume=da54c7de-98c4"])).toBe("da54c7de-98c4");
  expect(sessionNumber(["-r", "da54c7de-98c4", "--fork-session"])).toBeUndefined();
  expect(sessionNumber(["--session-id", "bad"])).toBeUndefined();
});

test("a profile launch writes the session files and returns the engine environment", () => {
  const given = host();
  const argv = ["danaco-code", "--", "--session-id", "da54c7de-98c4"];
  const prepared = prepareProfileLaunch(argv, given);
  expect(prepared.profile).toBe(OVERLAY_PROFILE);
  expect(prepared.runtime.endsWith("-da54c7de/runtime")).toBe(true);
  expect(statSync(prepared.runtime).mode & 0o777).toBe(0o700);
  expect(existsSync(join(prepared.runtime, "settings.json"))).toBe(true);
  expect(prepared.environment.DANACO_CODE_SESSIONS_ID).toBe("da54c7de-98c4");
  expect(prepared.environment.DANACO_PROFILE).toBe(OVERLAY_PROFILE);
  expect(prepared.cwd).toBe("/work");
  expect(prepared.environment.DANACO_ENGINE_SESSION_DIR).toBe(join(prepared.runtime, ".."));
  expect(prepared.environment.DANACO_ENGINE_SYSTEM_PROMPT?.length).toBeGreaterThan(0);
  expect(prepared.environment.TERM).toBe("xterm-256color");
});

test("the terminal type of the host replaces the default terminal type", () => {
  const given = { ...host(), term: "screen-256color" };
  const prepared = prepareProfileLaunch(["danaco-code", "--", "--session-id", "da54c7de-98c4"], given);
  expect(prepared.environment.TERM).toBe("screen-256color");
});

test("an account without a default profile needs the profile option", () => {
  const given = { ...host(), account: "guest" };
  const start = () => prepareProfileLaunch(["danaco-code"], given);
  expect(start).toThrow("requires the --profile option");
});
