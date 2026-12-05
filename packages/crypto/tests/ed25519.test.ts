// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/ed25519.test.ts
// Responsibility:   Moduł ed25519.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { fingerprintPublicKey, generateEd25519KeyPair, signEd25519, verifyEd25519 } from "@danaco-code-cli/crypto/ed25519.ts";

test("ed25519: podpis i weryfikacja zgadzają się", () => {
  const pair = generateEd25519KeyPair();
  const signature = signEd25519(pair.privateKeyPem, "ładunek wydania");
  expect(verifyEd25519(pair.publicKeyPem, "ładunek wydania", signature)).toBe(true);
});

test("ed25519: zmiana danych unieważnia podpis", () => {
  const pair = generateEd25519KeyPair();
  const signature = signEd25519(pair.privateKeyPem, "oryginał");
  expect(verifyEd25519(pair.publicKeyPem, "podmiana", signature)).toBe(false);
});

test("ed25519: obcy klucz nie weryfikuje podpisu", () => {
  const signer = generateEd25519KeyPair();
  const stranger = generateEd25519KeyPair();
  const signature = signEd25519(signer.privateKeyPem, "dane");
  expect(verifyEd25519(stranger.publicKeyPem, "dane", signature)).toBe(false);
});

test("ed25519: odcisk klucza jest stabilny i zgodny z keyId pary", () => {
  const pair = generateEd25519KeyPair();
  expect(fingerprintPublicKey(pair.publicKeyPem)).toBe(pair.keyId);
  expect(pair.keyId).toMatch(/^[0-9a-f]{64}$/);
});

test("ed25519: błędny podpis nie rzuca wyjątku", () => {
  const pair = generateEd25519KeyPair();
  expect(verifyEd25519(pair.publicKeyPem, "dane", "to-nie-jest-base64-podpis")).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
