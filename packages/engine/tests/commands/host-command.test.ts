// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/commands/host-command.test.ts
// Responsibility:   Testy polecenia diagnostycznego „/host”: rejestracja w rejestrze poleceń wbudowanych, raport zdolności, plan provisioningu oraz komunikat o składni.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import { planText, reportText, runHost } from "@danaco-code-cli/engine/commands/builtin/host.ts";
import type { HostCommandDeps } from "@danaco-code-cli/engine/commands/builtin/host.ts";
import { DEFAULT_NATIVE_PROBES, planProvisioning, probeHostCapabilities } from "@danaco-code-cli/engine/core/host-capabilities.ts";

/** Zależności zwracające host z apt-get, z OpenSSH i bez GnuPG oraz komponentów natywnych. */
function incompleteHost(componentIds: readonly string[] | undefined): HostCommandDeps {
  return {
    detect: async () => ({
      report: probeHostCapabilities({
        which: (binary) => ({ ssh: "/usr/bin/ssh", "ssh-keygen": "/usr/bin/ssh-keygen", "apt-get": "/usr/bin/apt-get" })[binary] ?? null,
        native: [...DEFAULT_NATIVE_PROBES],
        resolveModule: () => null,
        platform: "linux",
        arch: "x64",
      }),
      componentIds,
    }),
  };
}

test("polecenie host jest zarejestrowane w rejestrze poleceń wbudowanych", () => {
  const command = createBuiltinRegistry().find("host");
  expect(command?.name).toBe("host");
  expect(command?.kind).toBe("local");
});

test("raport przedstawia dostępne zdolności i liczbę braków", async () => {
  const result = await runHost("", incompleteHost(undefined));
  expect(result.text).toContain("Zdolności hosta (linux x64, menedżer pakietów: apt-get):");
  expect(result.text).toContain("- ssh-client: dostępny (/usr/bin/ssh) [zalecane]");
  expect(result.text).toContain("- gpg: brak — podpisy i weryfikacja artefaktów [zalecane]");
  expect(result.text).toContain("- native-pdf: brak — odczyt dokumentów PDF [wymagane]");
  expect(result.text).toContain("Plan: /host plan.");
});

test("plan wymienia komponenty, pakiety systemowe i ostrzega o braku manifestu", async () => {
  const withoutManifest = await runHost("plan", incompleteHost(undefined));
  expect(withoutManifest.text).toContain("- komponenty dociągane przez provisioning: pdfium, sherpa-onnx-node, node-av-lgpl, tesseract.js");
  expect(withoutManifest.text).toContain("- pakiety systemowe do instalacji przez operatora (apt-get): apt-get install -y gnupg");
  expect(withoutManifest.text).toContain("Manifest komponentów nie jest skonfigurowany");
  const withManifest = await runHost("plan", incompleteHost(["pdfium"]));
  expect(withManifest.text).toContain("- komponenty dociągane przez provisioning: pdfium");
  expect(withManifest.text).toContain("- czynności ręczne: native-speech, native-media, native-ocr");
  expect(withManifest.text).not.toContain("Manifest komponentów nie jest skonfigurowany");
});

test("kompletny host daje plan bez czynności, a nieznany argument komunikat o składni", async () => {
  const complete = probeHostCapabilities({ which: () => "/usr/bin/x", probes: [{ capability: "gpg", binaries: ["gpg"], need: "recommended" }] });
  expect(planText(planProvisioning(complete), true)).toContain("host spełnia wymagania");
  expect(reportText(complete)).toContain("Braków wymaganych i zalecanych: brak.");
  expect((await runHost("instaluj", incompleteHost(undefined))).text).toBe("Użycie: /host [raport | plan]");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
