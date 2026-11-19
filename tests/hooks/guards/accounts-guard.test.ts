// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { describe, expect, test } from "bun:test";
import { bindAccounts, loadAccounts, sshPasswordAccount } from "../../../src/hooks/danaco/guards/accounts-guard.ts";
import { ENV, loadFixture, mockSystem } from "./guard-fixtures.ts";

interface Fixture {
  files: Record<string, string>;
  unreadable: string[];
  cases: { path: string; lists: Record<string, string[]>; sshAccount: string; stderr: string }[];
}

const fixture = loadFixture<Fixture>("accounts-guard");
const system = mockSystem(fixture.files, fixture.unreadable);

describe("accounts file reading matches the server guard", () => {
  for (const item of fixture.cases) {
    test(`reads the accounts file ${item.path} into the same lists, account and error lines`, () => {
      let stderr = "";
      const deps = { env: { ...ENV, DANACO_GUARD_ACCOUNTS: item.path }, system, stderr: (line: string) => (stderr += line + "\n") };
      expect(loadAccounts(deps)).toEqual(item.lists as never);
      let account: string;
      try {
        account = sshPasswordAccount(deps);
      } catch (error) {
        account = (error as Error).name + ": " + (error as Error).message;
      }
      expect(account).toBe(item.sshAccount);
      expect(stderr).toBe(item.stderr);
    });
  }
});

test("the bound accounts lists answer membership questions from the same file", () => {
  const first = fixture.cases[0];
  const bound = bindAccounts({ env: { ...ENV, DANACO_GUARD_ACCOUNTS: first?.path }, system, stderr: () => {} });
  expect(bound.alwaysUnlocked("e")).toBe(true);
  expect(bound.alwaysUnlocked("uwaga")).toBe(false);
  expect(bound.computerAccess()).toEqual(first?.lists["dostep_do_komputera"] ?? []);
});
