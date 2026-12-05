// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/openpgp.test.ts
// Responsibility:   Moduł openpgp.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { CommandRunner } from "@danaco-code-cli/crypto/command.ts";
import { openpgpAvailable, parseStatus, verifyOpenpgp } from "@danaco-code-cli/crypto/openpgp.ts";

test("parseStatus: rozpoznaje VALIDSIG, GOODSIG, BADSIG i brak", () => {
  expect(parseStatus("[GNUPG:] VALIDSIG FFEE 2026")).toEqual({ valid: true, keyId: "FFEE" });
  expect(parseStatus("[GNUPG:] GOODSIG 1234 osoba")).toEqual({ valid: true, keyId: "1234" });
  expect(parseStatus("[GNUPG:] BADSIG 9999 osoba")).toEqual({ valid: false, keyId: "9999" });
  expect(parseStatus("bez statusu")).toEqual({ valid: false, keyId: undefined });
});

test("openpgpAvailable: brak binarki zwraca false", async () => {
  const runner: CommandRunner = async () => {
    throw new Error("spawn gpg ENOENT");
  };
  expect(await openpgpAvailable("gpg", runner)).toBe(false);
});

test("verifyOpenpgp: niedostępne gpg zgłasza brak bez weryfikacji", async () => {
  const runner: CommandRunner = async () => {
    throw new Error("ENOENT");
  };
  const result = await verifyOpenpgp({ data: "x", signature: "y", publicKeys: [], runner });
  expect(result).toMatchObject({ available: false, valid: false });
});

test("verifyOpenpgp: poprawny status gpg daje podpis ważny", async () => {
  const runner: CommandRunner = async ({ argv }) => {
    if (argv.includes("--version")) return { exitCode: 0, stdout: "gpg 2.4", stderr: "" };
    if (argv.includes("--verify")) return { exitCode: 0, stdout: "[GNUPG:] VALIDSIG AABBCC 2026", stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const result = await verifyOpenpgp({ data: "dane", signature: "sig", publicKeys: ["klucz"], runner });
  expect(result).toMatchObject({ available: true, valid: true, keyId: "AABBCC" });
});

test("verifyOpenpgp: błędny podpis daje wynik nieważny", async () => {
  const runner: CommandRunner = async ({ argv }) => {
    if (argv.includes("--version")) return { exitCode: 0, stdout: "gpg 2.4", stderr: "" };
    if (argv.includes("--verify")) return { exitCode: 1, stdout: "[GNUPG:] BADSIG 00 osoba", stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const result = await verifyOpenpgp({ data: "dane", signature: "sig", publicKeys: ["klucz"], runner });
  expect(result.valid).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
