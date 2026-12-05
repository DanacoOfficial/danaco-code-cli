// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/ssh-signature.test.ts
// Responsibility:   Moduł ssh-signature.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { CommandRunner } from "@danaco-code-cli/crypto/command.ts";
import { allowedSignersLine, verifySshSignature } from "@danaco-code-cli/crypto/ssh-signature.ts";

const request = {
  data: "ładunek",
  signature: "-----BEGIN SSH SIGNATURE-----\nAAA\n-----END SSH SIGNATURE-----",
  identity: "osoba@przyklad",
  namespace: "git",
  allowedSigners: ["osoba@przyklad ssh-ed25519 AAAAblob"],
};

test("allowedSignersLine: nie dubluje identyfikatora obecnego w kluczu", () => {
  expect(allowedSignersLine("a@x", "ssh-ed25519 AAAA")).toBe("a@x ssh-ed25519 AAAA");
  expect(allowedSignersLine("a@x", "a@x ssh-ed25519 AAAA")).toBe("a@x ssh-ed25519 AAAA");
});

test("verifySshSignature: poprawny wynik ssh-keygen", async () => {
  const runner: CommandRunner = async () => ({ exitCode: 0, stdout: 'Good "git" signature for osoba@przyklad', stderr: "" });
  const result = await verifySshSignature({ ...request, runner });
  expect(result).toMatchObject({ available: true, valid: true, identity: "osoba@przyklad" });
});

test("verifySshSignature: niezgodny podpis daje wynik nieważny", async () => {
  const runner: CommandRunner = async () => ({ exitCode: 1, stdout: "", stderr: "signature verification failed" });
  const result = await verifySshSignature({ ...request, runner });
  expect(result.valid).toBe(false);
  expect(result.available).toBe(true);
});

test("verifySshSignature: brak binarki zgłasza niedostępność", async () => {
  const runner: CommandRunner = async () => {
    throw new Error("spawn ssh-keygen ENOENT");
  };
  const result = await verifySshSignature({ ...request, runner });
  expect(result).toMatchObject({ available: false, valid: false });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
