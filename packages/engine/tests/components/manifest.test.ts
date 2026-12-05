// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/components/manifest.test.ts
// Responsibility:   Testy manifestu komponentów: walidacja struktury, wybór plików celu, jednostki paczek oraz zgodność manifestu zapisanego w repozytorium z podziałem na komponenty osadzone i pobierane.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { bundledComponentManifest } from "@danaco-code-cli/engine/components/bundled.ts";
import { ComponentManifestError, archiveName, downloadUnits, filesForTarget, isSafeComponentPath, parseComponentManifest, unitsOfComponent } from "@danaco-code-cli/engine/components/manifest.ts";
import { COMPONENT_TARGETS } from "@danaco-code-cli/engine/components/target.ts";

const SHA = "a".repeat(64);

function component(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "demo", name: "demo", version: "1.0.0", kind: "data", delivery: "download", purpose: "próba", packages: [], shared: [{ path: "media/a.bin", size: 3, sha256: SHA }], targets: {}, ...overrides };
}

function manifest(...components: Array<Record<string, unknown>>): unknown {
  return { format: 2, components };
}

describe("manifest komponentów zapisany w repozytorium", () => {
  const parsed = bundledComponentManifest();

  test("osadza wyłącznie małe komponenty wspólne, a biblioteki natywne, program rg i modele są pobierane", () => {
    const embedded = parsed.components.filter((item) => item.delivery === "embedded").map((item) => item.id);
    const downloaded = parsed.components.filter((item) => item.delivery === "download").map((item) => item.id);
    expect(embedded.sort()).toEqual(["pdfium", "tesseract.js"]);
    expect(downloaded.sort()).toEqual(["models-speech", "models-vision", "models-voice", "natives", "ripgrep"]);
  });

  test("każdy cel ma biblioteki natywne i program rg, a modele są wspólne dla wszystkich celów", () => {
    for (const target of COMPONENT_TARGETS) {
      const natives = parsed.components.find((item) => item.id === "natives");
      const tools = parsed.components.find((item) => item.id === "ripgrep");
      expect(natives?.targets[target]?.some((file) => file.path.startsWith("node_modules/onnxruntime-node/"))).toBe(true);
      expect(natives?.targets[target]?.some((file) => file.path.startsWith("node_modules/sherpa-onnx"))).toBe(true);
      expect(natives?.targets[target]?.some((file) => file.path.startsWith("node_modules/node-av-lgpl/") || file.path.includes("node-av-lgpl"))).toBe(true);
      expect(tools?.targets[target]?.[0]?.path).toBe(target === "windows-x64" ? "bin/rg.exe" : "bin/rg");
    }
    for (const id of ["models-vision", "models-speech", "models-voice"]) {
      const entry = parsed.components.find((item) => item.id === id);
      expect(entry?.shared.length).toBeGreaterThan(0);
      expect(Object.keys(entry?.targets ?? {})).toEqual([]);
    }
  });

  test("zawartość osadzona w pliku nie przekracza stu megabajtów dla żadnego celu", () => {
    for (const target of COMPONENT_TARGETS) {
      const bytes = filesForTarget(parsed, target)
        .filter((item) => item.component.delivery === "embedded")
        .reduce((sum, item) => sum + item.file.size, 0);
      expect(bytes).toBeLessThan(100 * 1_048_576);
    }
  });

  test("natywne pliki każdego celu pochodzą wyłącznie z pakietu tego celu", () => {
    const natives = parsed.components.find((item) => item.id === "natives");
    expect(natives?.targets["linux-x64"]?.some((file) => file.path.includes("win32") || file.path.includes("darwin"))).toBe(false);
    expect(natives?.targets["windows-x64"]?.some((file) => file.path.includes("/linux/"))).toBe(false);
  });

  test("każdy komponent ma przeznaczenie, a ścieżki plików nie powtarzają się w obrębie celu", () => {
    for (const item of parsed.components) expect(item.purpose.length).toBeGreaterThan(10);
    for (const target of COMPONENT_TARGETS) {
      const paths = filesForTarget(parsed, target).map((item) => item.file.path);
      expect(new Set(paths).size).toBe(paths.length);
    }
  });

  test("paczki celu mają jednoznaczne nazwy z wersją komponentu", () => {
    const units = downloadUnits(parsed, "linux-x64");
    const names = units.map((unit) => unit.archive);
    expect(new Set(names).size).toBe(names.length);
    expect(names.some((name) => /^natives-linux-x64-1\.1\.0-[0-9a-f]{8}\.tar\.gz$/.test(name))).toBe(true);
    expect(names.some((name) => /^models-speech-shared-1\.1\.0-[0-9a-f]{8}\.tar\.gz$/.test(name))).toBe(true);
    expect(units.filter((unit) => unit.scope === "shared").length).toBe(3);
  });
});

describe("walidacja manifestu", () => {
  test("przyjmuje poprawny manifest i wybiera pliki wspólne oraz pliki celu", () => {
    const value = parseComponentManifest(manifest(component({ targets: { "linux-x64": [{ path: "bin/x", size: 1, sha256: SHA }] } })));
    expect(filesForTarget(value, "linux-x64").map((item) => item.file.path)).toEqual(["media/a.bin", "bin/x"]);
    expect(filesForTarget(value, "darwin-arm64").map((item) => item.file.path)).toEqual(["media/a.bin"]);
    const entry = value.components[0];
    expect(entry === undefined ? [] : unitsOfComponent(entry, "linux-x64").map((unit) => unit.scope)).toEqual(["shared", "linux-x64"]);
    expect(entry === undefined ? "" : archiveName(entry, "shared")).toBe("demo-shared-1.0.0.tar.gz");
  });

  test.each([
    ["format 1", { format: 1, components: [component()] }, "format"],
    ["pusta lista", { format: 2, components: [] }, "components"],
    ["powtórzony identyfikator", manifest(component(), component()), "się powtarza"],
    ["nieznany sposób dostarczenia", manifest(component({ delivery: "inny" })), "delivery"],
    ["nieznany cel", manifest(component({ targets: { "linux-riscv": [{ path: "a", size: 1, sha256: SHA }] } })), "nie jest obsługiwany"],
    ["ścieżka poza katalogiem", manifest(component({ shared: [{ path: "../a", size: 1, sha256: SHA }] })), "niedozwolona"],
    ["zła suma", manifest(component({ shared: [{ path: "a", size: 1, sha256: "xyz" }] })), "sha256"],
    ["brak plików", manifest(component({ shared: [] })), "żadnych plików"],
    ["brak przeznaczenia", manifest(component({ purpose: "" })), "purpose"],
  ])("odrzuca manifest: %s", (_name, value, fragment) => {
    expect(() => parseComponentManifest(value)).toThrow(ComponentManifestError);
    expect(() => parseComponentManifest(value)).toThrow(fragment);
  });

  test("rozpoznaje bezpieczne ścieżki plików", () => {
    expect(isSafeComponentPath("node_modules/a/b.js")).toBe(true);
    for (const path of ["", "/etc/passwd", "../a", "a/../b", "a\\b", "C:/a", "a/./b"]) expect(isSafeComponentPath(path)).toBe(false);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
