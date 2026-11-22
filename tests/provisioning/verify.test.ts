// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy weryfikacji podpisu komponentu wobec magazynu zaufanych kluczy i polityki akceptacji.

import { expect, test } from "bun:test";
import { generateEd25519KeyPair, loadTrustStore, resolveCryptoConfig, signEd25519 } from "../../src/crypto/index.ts";
import type { VerifyPolicy } from "../../src/crypto/index.ts";
import { verifyComponentSignature } from "../../src/provisioning/verify.ts";
import type { VerificationContext } from "../../src/provisioning/verify.ts";
import type { RequiredComponent } from "../../src/provisioning/manifest.ts";

const BYTES = new TextEncoder().encode("signed-model-artifact");
const KEY_ID = "trusted-ed25519";
const pair = generateEd25519KeyPair();
const signature = signEd25519(pair.privateKeyPem, BYTES);

async function context(policy: VerifyPolicy): Promise<VerificationContext> {
  const cryptoConfig = resolveCryptoConfig({ DANACO_CRYPTO_TRUSTED_KEYS: `ed25519:${KEY_ID}:${pair.publicKeyPem}` });
  const trustStore = await loadTrustStore(cryptoConfig);
  return { policy, cryptoConfig, trustStore };
}

function componentWithoutSignature(): RequiredComponent {
  return {
    id: "voice-core",
    version: "1.0.0",
    purpose: "tryb głosowy",
    sizeBytes: BYTES.length,
    checksum: { algorithm: "sha256", value: "aa" },
  };
}

function component(): RequiredComponent {
  return {
    ...componentWithoutSignature(),
    signature,
    signatureAlgorithm: "ed25519",
    signatureKeyId: KEY_ID,
  };
}

test("akceptuje komponent z ważnym podpisem zaufanego klucza przy polityce wymagającej", async () => {
  const result = await verifyComponentSignature(BYTES, component(), await context("require"));
  expect(result.valid).toBe(true);
  expect(result.trusted).toBe(true);
  expect(result.accepted).toBe(true);
});

test("odrzuca komponent z podpisem niepasującym do zawartości przy polityce wymagającej", async () => {
  const tampered = new TextEncoder().encode("modified-artifact");
  const result = await verifyComponentSignature(tampered, component(), await context("require"));
  expect(result.valid).toBe(false);
  expect(result.accepted).toBe(false);
});

test("odrzuca komponent bez podpisu przy polityce wymagającej", async () => {
  const withoutSignature = componentWithoutSignature();
  const result = await verifyComponentSignature(BYTES, withoutSignature, await context("require"));
  expect(result.accepted).toBe(false);
  expect(result.reason).toContain("podpis");
});

test("polityka ostrzegawcza akceptuje komponent bez ważnego podpisu i sygnalizuje ostrzeżenie", async () => {
  const withoutSignature = componentWithoutSignature();
  const result = await verifyComponentSignature(BYTES, withoutSignature, await context("warn"));
  expect(result.accepted).toBe(true);
  expect(result.warn).toBe(true);
});
