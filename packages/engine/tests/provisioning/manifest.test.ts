// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/provisioning/manifest.test.ts
// Responsibility:   Testy parsowania i walidacji manifestu obowiązkowych komponentów oraz odczytu manifestu ze źródła wskazanego konfiguracją.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { componentFileName, loadManifest, parseManifest, parseManifestText } from "@danaco-code-cli/engine/provisioning/manifest.ts";
import { ManifestError } from "@danaco-code-cli/engine/provisioning/errors.ts";
import { resolveProvisioningConfig } from "@danaco-code-cli/engine/provisioning/source.ts";

const VALID = {
  components: [
    { id: "voice-core", version: "1.0.0", purpose: "tryb głosowy", sizeBytes: 10, checksum: { algorithm: "sha256", value: "ABCDEF" } },
    { id: "stt-core", version: "2.1.0", purpose: "rozpoznawanie mowy", sizeBytes: 20, checksum: { algorithm: "sha512", value: "00ff" }, fileName: "stt.bin" },
  ],
};

test("parseManifest akceptuje poprawny manifest i normalizuje sumę kontrolną do małych liter", () => {
  const manifest = parseManifest(VALID);
  expect(manifest.components).toHaveLength(2);
  expect(manifest.components[0]?.checksum.value).toBe("abcdef");
  expect(manifest.components[0]?.checksum.algorithm).toBe("sha256");
});

test("componentFileName stosuje nazwę jawną albo nazwę domyślną z identyfikatora i wersji", () => {
  const manifest = parseManifest(VALID);
  expect(componentFileName(manifest.components[0]!)).toBe("voice-core-1.0.0.bin");
  expect(componentFileName(manifest.components[1]!)).toBe("stt.bin");
});

test("parseManifest odrzuca pustą listę komponentów", () => {
  expect(() => parseManifest({ components: [] })).toThrow(ManifestError);
});

test("parseManifest odrzuca powtórzone identyfikatory", () => {
  const duplicate = { components: [VALID.components[0], VALID.components[0]] };
  expect(() => parseManifest(duplicate)).toThrow(ManifestError);
});

test("parseManifest odrzuca nieobsługiwany algorytm sumy kontrolnej", () => {
  const bad = { components: [{ ...VALID.components[0], checksum: { algorithm: "md5", value: "ab" } }] };
  expect(() => parseManifest(bad)).toThrow(ManifestError);
});

test("parseManifest odrzuca wartość sumy kontrolnej spoza zapisu szesnastkowego", () => {
  const bad = { components: [{ ...VALID.components[0], checksum: { algorithm: "sha256", value: "xyz" } }] };
  expect(() => parseManifest(bad)).toThrow(ManifestError);
});

test("parseManifest odrzuca ujemny rozmiar", () => {
  const bad = { components: [{ ...VALID.components[0], sizeBytes: -1 }] };
  expect(() => parseManifest(bad)).toThrow(ManifestError);
});

test("parseManifestText odrzuca niepoprawny dokument JSON", () => {
  expect(() => parseManifestText("{")).toThrow(ManifestError);
});

test("loadManifest preferuje treść wbudowaną przed pozostałymi źródłami", async () => {
  const config = resolveProvisioningConfig({ DANACO_CODE_CLI_PROVISIONING_MANIFEST_INLINE: JSON.stringify(VALID) });
  const manifest = await loadManifest(config, { readFile: async () => "{}", fetchText: async () => "{}" });
  expect(manifest.components).toHaveLength(2);
});

test("loadManifest odczytuje manifest z pliku, gdy brak treści wbudowanej", async () => {
  const config = resolveProvisioningConfig({ DANACO_CODE_CLI_PROVISIONING_MANIFEST_PATH: "/manifest.json" });
  const manifest = await loadManifest(config, { readFile: async () => JSON.stringify(VALID), fetchText: async () => "{}" });
  expect(manifest.components[0]?.id).toBe("voice-core");
});

test("loadManifest zgłasza błąd przy braku skonfigurowanego źródła", async () => {
  const config = resolveProvisioningConfig({});
  await expect(loadManifest(config, { readFile: async () => "{}", fetchText: async () => "{}" })).rejects.toThrow(ManifestError);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
