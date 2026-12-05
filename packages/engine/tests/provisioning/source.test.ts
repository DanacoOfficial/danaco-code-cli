// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/provisioning/source.test.ts
// Responsibility:   Testy rozwiązania konfiguracji źródła komponentów, wyznaczania katalogu składu per-OS, budowy adresu artefaktu oraz wymuszenia szyfrowanego transportu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { join } from "node:path";
import { assertSecureUrl, componentUrl, resolveProvisioningConfig } from "@danaco-code-cli/engine/provisioning/source.ts";
import { InsecureSourceError, ProvisioningError } from "@danaco-code-cli/engine/provisioning/errors.ts";
import type { RequiredComponent } from "@danaco-code-cli/engine/provisioning/manifest.ts";

const COMPONENT: RequiredComponent = {
  id: "ocr-core",
  version: "3.0.0",
  purpose: "rozpoznawanie znaków",
  sizeBytes: 5,
  checksum: { algorithm: "sha256", value: "aa" },
};

test("domyślna konfiguracja ma neutralne wartości i wyłączoną weryfikację", () => {
  const config = resolveProvisioningConfig({});
  expect(config.concurrency).toBe(4);
  expect(config.maxRetries).toBe(3);
  expect(config.verifyPolicy).toBe("off");
  expect(config.allowInsecure).toBe(false);
  expect(config.digest).toBe("sha256");
});

test("katalog składu bierze się z jawnego nadpisania", () => {
  const config = resolveProvisioningConfig({ DANACO_CODE_CLI_PROVISIONING_STORE_DIR: "/data/components" });
  expect(config.storeDir).toBe("/data/components");
});

test("katalog składu domyślny leży w katalogu danych per-OS z podkatalogiem", () => {
  const config = resolveProvisioningConfig({ XDG_DATA_HOME: "/xdg/data", HOME: "/home/tester" });
  expect(config.storeDir).toBe(join("/xdg/data", "danaco-code", "components"));
});

test("liczby poniżej minimum wracają do wartości domyślnej", () => {
  const config = resolveProvisioningConfig({ DANACO_CODE_CLI_PROVISIONING_CONCURRENCY: "0", DANACO_CODE_CLI_PROVISIONING_TIMEOUT_MS: "0" });
  expect(config.concurrency).toBe(4);
  expect(config.timeoutMs).toBe(60000);
});

test("componentUrl buduje adres HTTPS z korzenia źródła", () => {
  const config = resolveProvisioningConfig({ DANACO_CODE_CLI_PROVISIONING_BASE_URL: "https://dystrybucja.example/komponenty" });
  expect(componentUrl(config, COMPONENT)).toBe("https://dystrybucja.example/komponenty/ocr-core/3.0.0/ocr-core-3.0.0.bin");
});

test("componentUrl zgłasza błąd przy braku skonfigurowanego źródła", () => {
  const config = resolveProvisioningConfig({});
  expect(() => componentUrl(config, COMPONENT)).toThrow(ProvisioningError);
});

test("assertSecureUrl odrzuca adres bez szyfrowania, gdy transport nieszyfrowany nie jest dopuszczony", () => {
  expect(() => assertSecureUrl("http://dystrybucja.example/a", false)).toThrow(InsecureSourceError);
});

test("assertSecureUrl dopuszcza transport nieszyfrowany po jawnym włączeniu", () => {
  expect(() => assertSecureUrl("http://dystrybucja.example/a", true)).not.toThrow();
});

test("assertSecureUrl zgłasza błąd przy nieprawidłowym adresie", () => {
  expect(() => assertSecureUrl("://zle", false)).toThrow(ProvisioningError);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
