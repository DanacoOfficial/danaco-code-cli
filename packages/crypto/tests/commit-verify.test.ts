// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/commit-verify.test.ts
// Responsibility:   Moduł commit-verify.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { CommandRunner } from "@danaco-code-cli/crypto/command.ts";
import { parseSignedCommit, verifyCommitSignature } from "@danaco-code-cli/crypto/commit-verify.ts";
import { resolveCryptoConfig } from "@danaco-code-cli/crypto/settings.ts";
import { TrustStore } from "@danaco-code-cli/crypto/trust-store.ts";

const signedCommit = [
  "tree 1111",
  "parent 2222",
  "author A <a@x> 1 +0000",
  "committer C <c@x> 1 +0000",
  "gpgsig -----BEGIN SSH SIGNATURE-----",
  " AAAAblobline",
  " -----END SSH SIGNATURE-----",
  "",
  "wiadomość commita",
].join("\n");

const unsignedCommit = ["tree 1111", "committer C <c@x> 1 +0000", "", "bez podpisu"].join("\n");

test("parseSignedCommit: wydziela ładunek, podpis i adres zatwierdzającego", () => {
  const parsed = parseSignedCommit(signedCommit);
  expect(parsed.signed).toBe(true);
  expect(parsed.algorithm).toBe("ssh");
  expect(parsed.committerEmail).toBe("c@x");
  expect(parsed.payload).not.toContain("gpgsig");
  expect(parsed.payload).toContain("wiadomość commita");
  expect(parsed.signature).toContain("BEGIN SSH SIGNATURE");
  expect(parsed.signature).toContain("END SSH SIGNATURE");
});

test("parseSignedCommit: rewizja bez nagłówka gpgsig jest niepodpisana", () => {
  expect(parseSignedCommit(unsignedCommit).signed).toBe(false);
});

test("verifyCommitSignature: rewizja bez podpisu zwraca brak podpisu", async () => {
  const runner: CommandRunner = async () => ({ exitCode: 0, stdout: unsignedCommit, stderr: "" });
  const config = resolveCryptoConfig({ DANACO_CODE_CLI_CRYPTO_ALGORITHMS: "ssh" });
  const result = await verifyCommitSignature({ ref: "HEAD", config, trustStore: new TrustStore(), runner });
  expect(result).toMatchObject({ signed: false, reason: "rewizja bez podpisu" });
});

test("verifyCommitSignature: podpisana rewizja SSH weryfikuje się przez runner", async () => {
  const runner: CommandRunner = async ({ argv }) => {
    if (argv.includes("cat-file")) return { exitCode: 0, stdout: signedCommit, stderr: "" };
    if (argv.includes("verify")) return { exitCode: 0, stdout: 'Good "git" signature for c@x', stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const store = new TrustStore();
  store.add({ keyId: "ssh-1", algorithm: "ssh", material: "ssh-ed25519 AAAAblob", source: "inline" });
  const config = resolveCryptoConfig({ DANACO_CODE_CLI_CRYPTO_ALGORITHMS: "ssh" });
  const result = await verifyCommitSignature({ ref: "HEAD", config, trustStore: store, runner });
  expect(result.signed).toBe(true);
  expect(result.result?.valid).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
