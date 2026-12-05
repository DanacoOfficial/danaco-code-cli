// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/host-capabilities-runtime.test.ts
// Responsibility:   Testy jednego wykrywacza zdolności hosta: sprawdzenie działania programów przez odczyt wersji, tożsamość OpenSSH, komponenty natywne, raport braków oraz plan provisioningu przekazywany do sektora provisioning. Wszystkie operacje zewnętrzne są wstrzyknięte, więc testy nie zależą od hosta.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  DEFAULT_NATIVE_PROBES,
  DEFAULT_PROBES,
  missingCapabilities,
  planProvisioning,
  probeHostCapabilities,
  probeHostRuntime,
} from "@danaco-code-cli/engine/core/host-capabilities.ts";
import type { RunOutcome } from "@danaco-code-cli/engine/core/host-capabilities.ts";

/** Buduje wyszukiwarkę PATH z wykazu nazw i ścieżek. */
function whichFrom(found: Record<string, string>): (binary: string) => string | null {
  return (binary) => found[binary] ?? null;
}

/** Buduje procedurę uruchamiania zwracającą zadane wyjście dla ścieżki programu. */
function runFrom(outputs: Record<string, RunOutcome>): (argv: string[]) => Promise<RunOutcome> {
  return async (argv) => outputs[argv[0] ?? ""] ?? { exitCode: null, output: "" };
}

const NO_MODULES = (): string | null => null;

test("odczyt wersji uzupełnia raport o wersję programu", async () => {
  const report = await probeHostRuntime({
    which: whichFrom({ gpg: "/usr/bin/gpg" }),
    run: runFrom({ "/usr/bin/gpg": { exitCode: 0, output: "gpg (GnuPG) 2.4.4\nCopyright\n" } }),
    resolveModule: NO_MODULES,
    native: [],
    platform: "linux",
    arch: "x64",
  });
  const gpg = report.capabilities.find((status) => status.capability === "gpg");
  expect(gpg).toMatchObject({ available: true, path: "/usr/bin/gpg", version: "gpg (GnuPG) 2.4.4" });
  expect(report.platform).toBe("linux");
  expect(report.arch).toBe("x64");
});

test("klient ssh bez tożsamości OpenSSH jest niedostępny z przyczyną", async () => {
  const report = await probeHostRuntime({
    which: whichFrom({ ssh: "/usr/bin/ssh" }),
    run: runFrom({ "/usr/bin/ssh": { exitCode: 0, output: "inny klient ssh 1.0\n" } }),
    native: [],
  });
  const ssh = report.capabilities.find((status) => status.capability === "ssh-client");
  expect(ssh?.available).toBe(false);
  expect(ssh?.reason).toBe("program nie jest oczekiwaną implementacją");
  expect(ssh?.version).toBe("inny klient ssh 1.0");
});

test("klient OpenSSH jest rozpoznawany po wyjściu odczytu wersji", async () => {
  const report = await probeHostRuntime({
    which: whichFrom({ ssh: "/usr/bin/ssh" }),
    run: runFrom({ "/usr/bin/ssh": { exitCode: 255, output: "OpenSSH_9.6p1 Ubuntu-3, OpenSSL 3.0.13\n" } }),
    native: [],
  });
  expect(report.capabilities.find((status) => status.capability === "ssh-client")).toMatchObject({ available: true, version: "OpenSSH_9.6p1 Ubuntu-3, OpenSSL 3.0.13" });
});

test("program, który nie uruchamia się, jest niedostępny", async () => {
  const report = await probeHostRuntime({
    which: whichFrom({ docker: "/usr/bin/docker" }),
    run: async () => ({ exitCode: null, output: "" }),
    native: [],
  });
  const containers = report.capabilities.find((status) => status.capability === "containers");
  expect(containers).toMatchObject({ available: false, reason: "program nie uruchamia się" });
});

test("komponenty natywne są wykrywane przez rozwiązanie modułu albo skład provisioningu", async () => {
  const report = await probeHostRuntime({
    which: () => null,
    run: runFrom({}),
    resolveModule: (module) => (module === "tesseract.js" ? "/modules/tesseract.js/index.js" : null),
    isProvisioned: async (component) => component === "pdfium",
  });
  const byName = (name: string) => report.capabilities.find((status) => status.capability === name);
  expect(byName("native-ocr")).toMatchObject({ available: true, path: "/modules/tesseract.js/index.js", source: "native" });
  expect(byName("native-pdf")?.available).toBe(true);
  expect(byName("native-speech")?.available).toBe(false);
  expect(byName("native-media")?.available).toBe(false);
});

test("wykrywanie synchroniczne obejmuje komponenty natywne tylko na żądanie", () => {
  expect(probeHostCapabilities({ which: () => null }).capabilities.some((status) => status.source === "native")).toBe(false);
  const withNative = probeHostCapabilities({ which: () => null, native: [...DEFAULT_NATIVE_PROBES], resolveModule: NO_MODULES });
  expect(withNative.capabilities.filter((status) => status.source === "native")).toHaveLength(DEFAULT_NATIVE_PROBES.length);
});

test("menedżer pakietów jest rozpoznawany po nazwie programu", () => {
  const report = probeHostCapabilities({ which: whichFrom({ dnf: "/usr/bin/dnf" }) });
  expect(report.packageManager).toBe("dnf");
  expect(probeHostCapabilities({ which: () => null }).packageManager).toBeUndefined();
});

test("braki pomijają zdolności opcjonalne, o ile nie zażądano ich włączenia", () => {
  const report = probeHostCapabilities({ which: () => null });
  const names = missingCapabilities(report).map((status) => status.capability);
  expect(names).toContain("ssh-client");
  expect(names).toContain("gpg");
  expect(names).not.toContain("containers");
  expect(missingCapabilities(report, { includeOptional: true }).map((status) => status.capability)).toContain("containers");
});

test("plan dla menedżera apt-get wskazuje pakiety systemowe i komponenty", () => {
  const report = probeHostCapabilities({
    which: whichFrom({ "apt-get": "/usr/bin/apt-get" }),
    native: [...DEFAULT_NATIVE_PROBES],
    resolveModule: (module) => (module === "node-av-lgpl" ? "/modules/node-av-lgpl" : null),
    platform: "linux",
    arch: "x64",
  });
  const plan = planProvisioning(report, { componentIds: ["pdfium", "sherpa-onnx-node", "tesseract.js"] });
  expect(plan.complete).toBe(false);
  expect(plan.packageManager).toBe("apt-get");
  expect(plan.components).toEqual(["pdfium", "sherpa-onnx-node", "tesseract.js"]);
  expect(plan.systemPackages).toEqual([{ manager: "apt-get", packages: ["openssh-client", "gnupg"], command: "apt-get install -y openssh-client gnupg" }]);
  expect(plan.steps.find((step) => step.capability === "native-pdf")).toMatchObject({ action: "install-component", componentId: "pdfium", need: "required" });
  expect(plan.manual).toEqual([]);
});

test("komponent nieobecny w manifeście daje krok ręczny z przyczyną", () => {
  const report = probeHostCapabilities({ which: () => null, probes: [], native: [...DEFAULT_NATIVE_PROBES], resolveModule: NO_MODULES });
  const plan = planProvisioning(report, { componentIds: ["pdfium"] });
  expect(plan.components).toEqual(["pdfium"]);
  expect(plan.manual).toEqual(["native-speech", "native-media", "native-ocr"]);
  expect(plan.steps.find((step) => step.capability === "native-ocr")?.reason).toContain("nie występuje w manifeście");
});

test("brak manifestu zakłada dostępność komponentów, a brak menedżera pakietów daje kroki ręczne", () => {
  const report = probeHostCapabilities({ which: () => null, native: [...DEFAULT_NATIVE_PROBES], resolveModule: NO_MODULES });
  const plan = planProvisioning(report);
  expect(plan.components).toHaveLength(DEFAULT_NATIVE_PROBES.length);
  expect(plan.systemPackages).toEqual([]);
  expect(plan.manual).toContain("ssh-client");
  expect(plan.manual).toContain("gpg");
  expect(plan.steps.find((step) => step.capability === "gpg")?.reason).toContain("brak znanego pakietu");
});

test("kompletny host daje plan bez kroków", () => {
  const found: Record<string, string> = {};
  for (const probe of DEFAULT_PROBES) found[probe.binaries[0] as string] = "/usr/bin/" + probe.binaries[0];
  const report = probeHostCapabilities({ which: whichFrom(found), native: [...DEFAULT_NATIVE_PROBES], resolveModule: () => "/modules/x" });
  const plan = planProvisioning(report, { includeOptional: true });
  expect(plan.complete).toBe(true);
  expect(plan.steps).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
