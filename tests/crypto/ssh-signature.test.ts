// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import type { CommandRunner } from "../../src/crypto/command.ts";
import { allowedSignersLine, verifySshSignature } from "../../src/crypto/ssh-signature.ts";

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
