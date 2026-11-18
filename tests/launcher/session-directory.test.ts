// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przenoszą przypadki launchera w Pythonie dotyczące katalogu konta i katalogu sesji:
// rozpoznanie domu, odnalezienie istniejącej sesji, sesje procesów w tle i sprzątanie po sesji.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  SessionDirectoryError,
  accountDirectory,
  createRuntimeDirectory,
  releaseRuntimeDirectory,
  runtimeDirectory,
} from "../../src/launcher/session-directory.ts";

const NUMBER = "da54c7de-98c4-4633-884a-a59edbc4de82";
const DAY = new Date(Date.UTC(2026, 9, 26));

function home(): string {
  const base = mkdtempSync(join(tmpdir(), "session-dir-"));
  mkdirSync(join(base, "konto", "sessions"), { recursive: true });
  return join(base, "konto");
}

function path(accountDir: string, changes: { role?: string; parent?: string } = {}): string {
  const role = changes.role ?? "main";
  const request = { accountDir, number: NUMBER, role, server: "danaco-nexus" };
  return runtimeDirectory({ ...request, parent: changes.parent, today: DAY });
}

test("a home with a real sessions directory is the account directory", () => {
  const base = mkdtempSync(join(tmpdir(), "account-"));
  mkdirSync(join(base, "acct", "sessions"), { recursive: true });
  expect(accountDirectory(join(base, "acct"))).toBe(join(base, "acct"));
  mkdirSync(join(base, "acct", "files"));
  symlinkSync("../sessions", join(base, "acct", "files", "sessions"));
  expect(accountDirectory(join(base, "acct", "files"))).toBe(join(base, "acct"));
  mkdirSync(join(base, "other", "files"), { recursive: true });
  expect(accountDirectory(join(base, "other", "files"))).toBe(join(base, "other"));
});

test("a new session goes under the server project directory", () => {
  const account = home();
  const session = "2026-10-26-da54c7de";
  const expected = join(account, "sessions", "danaco-nexus-server", session, "runtime");
  expect(path(account)).toBe(expected);
});

test("an existing session directory is found by its suffix with the earliest date", () => {
  const account = home();
  for (const name of ["2026-10-25-da54c7de", "2026-10-23-da54c7de", "2026-10-22-da54c7df"]) {
    mkdirSync(join(account, "sessions", "danaco-test", name), { recursive: true });
  }
  const earliest = join(account, "sessions", "danaco-test", "2026-10-23-da54c7de", "runtime");
  expect(path(account)).toBe(earliest);
});

test("a background process goes under the subagents directory of its parent", () => {
  const account = home();
  const parent = join(account, "sessions", "danaco-test", "2026-10-25-0a1b2c3d");
  mkdirSync(parent, { recursive: true });
  const background = path(account, { role: "background", parent: "0a1b2c3d-0000" });
  expect(background).toBe(join(parent, "subagents", "2026-10-26-da54c7de", "runtime"));
  mkdirSync(join(parent, "subagents", "2026-10-25-da54c7de"), { recursive: true });
  expect(path(account)).toBe(join(parent, "subagents", "2026-10-25-da54c7de", "runtime"));
});

test("creating and releasing leaves no runtime directory and keeps hook files", () => {
  const account = home();
  const runtime = path(account);
  const created = createRuntimeDirectory(runtime);
  expect(created).toEqual([dirname(dirname(runtime)), dirname(runtime), runtime]);
  expect(statSync(dirname(runtime)).mode & 0o7777).toBe(0o2770);
  expect(statSync(runtime).mode & 0o7777).toBe(0o700);
  writeFileSync(join(runtime, "settings.json"), "{}");
  releaseRuntimeDirectory(runtime, created);
  expect(existsSync(dirname(dirname(runtime)))).toBe(false);
  const again = createRuntimeDirectory(runtime);
  writeFileSync(join(dirname(runtime), "session.json"), "{}");
  releaseRuntimeDirectory(runtime, again);
  expect(existsSync(runtime)).toBe(false);
  expect(existsSync(join(dirname(runtime), "session.json"))).toBe(true);
});

test("a missing sessions directory is refused", () => {
  const account = home();
  const runtime = join(dirname(account), "brak", "sessions", "p", "2026-10-26-da54c7de", "runtime");
  expect(() => createRuntimeDirectory(runtime)).toThrow(SessionDirectoryError);
});
