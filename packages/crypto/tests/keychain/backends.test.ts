// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/keychain/backends.test.ts
// Responsibility:   Moduł backends.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandInput, CommandResult, CommandRunner } from "@danaco-code-cli/crypto/command.ts";
import { FileKeychain } from "@danaco-code-cli/crypto/keychain/file.ts";
import { LibsecretKeychain } from "@danaco-code-cli/crypto/keychain/libsecret.ts";
import { MacosKeychain } from "@danaco-code-cli/crypto/keychain/macos.ts";
import { WindowsKeychain } from "@danaco-code-cli/crypto/keychain/windows.ts";

function recorder(reply: (input: CommandInput) => CommandResult): { runner: CommandRunner; calls: CommandInput[] } {
  const calls: CommandInput[] = [];
  return { calls, runner: async (input) => (calls.push(input), reply(input)) };
}

test("MacosKeychain: mapuje operacje na narzędzie security i parsuje listę", async () => {
  const dump = 'keychain: "login"\nclass: "genp"\n    "acct"<blob>="alice"\n    "svce"<blob>="danaco-code"\nkeychain: "login"\n    "acct"<blob>="bob"\n    "svce"<blob>="inna"\n';
  const { runner, calls } = recorder((input) => {
    if (input.argv.includes("find-generic-password")) return { exitCode: 0, stdout: "sekret\n", stderr: "" };
    if (input.argv.includes("dump-keychain")) return { exitCode: 0, stdout: dump, stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  });
  const keychain = new MacosKeychain("danaco-code", runner);
  await keychain.set("alice", "sekret");
  expect(await keychain.get("alice")).toBe("sekret");
  expect(await keychain.delete("alice")).toBe(true);
  expect(await keychain.list()).toEqual(["alice"]);
  expect(calls.some((call) => call.argv.includes("add-generic-password"))).toBe(true);
});

test("LibsecretKeychain: lookup, store przez stdin i parsowanie search", async () => {
  const { runner, calls } = recorder((input) => {
    if (input.argv.includes("lookup")) return { exitCode: 0, stdout: "sekret\n", stderr: "" };
    if (input.argv.includes("search")) return { exitCode: 0, stdout: "attribute.account = alice\nattribute.account = bob\n", stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  });
  const keychain = new LibsecretKeychain("danaco-code", runner);
  await keychain.set("alice", "sekret");
  expect(await keychain.get("alice")).toBe("sekret");
  expect(await keychain.list()).toEqual(["alice", "bob"]);
  expect(calls.find((call) => call.argv.includes("store"))?.stdin).toBe("sekret");
});

test("WindowsKeychain: szyfruje przez DPAPI i odzyskuje sekret ze składu plikowego", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-win-"));
  try {
    // Fałszywe DPAPI zwraca wejście bez zmian, więc test sprawdza samo przejście przez skład.
    const runner: CommandRunner = async (input) => ({ exitCode: 0, stdout: input.env?.DANACO_CODE_CLI_KC_INPUT ?? "", stderr: "" });
    const keychain = new WindowsKeychain(new FileKeychain(join(dir, "kc.json")), { runner });
    await keychain.set("konto", "tajne-hasło");
    expect(await keychain.get("konto")).toBe("tajne-hasło");
    expect(await keychain.get("brak")).toBeUndefined();
    expect(await keychain.list()).toEqual(["konto"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
