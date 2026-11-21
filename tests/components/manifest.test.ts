// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy manifestu komponentów: walidacja struktury, wybór plików celu, cele komponentów oraz zgodność
// manifestu zapisanego w repozytorium z wymaganiami produktu.

import { expect, test } from "bun:test";
import { bundledComponentManifest } from "../../src/components/bundled.ts";
import { ComponentManifestError, filesForTarget, isSafeComponentPath, parseComponentManifest } from "../../src/components/manifest.ts";
import { COMPONENT_TARGETS, componentTargetOfBun, currentComponentTarget } from "../../src/components/target.ts";

const SHA = "a".repeat(64);

function valid(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 1,
    components: [{ id: "x", name: "x", version: "1", kind: "package", packages: [], targets: { "linux-x64": [{ path: "node_modules/x/a.js", size: 1, sha256: SHA }] } }],
    ...overrides,
  };
}

test("manifest o poprawnej strukturze jest przyjmowany", () => {
  const manifest = parseComponentManifest(valid());
  expect(filesForTarget(manifest, "linux-x64").map((item) => item.file.path)).toEqual(["node_modules/x/a.js"]);
  expect(filesForTarget(manifest, "darwin-arm64")).toEqual([]);
});

test("manifest o niepoprawnej strukturze jest odrzucany", () => {
  const bad = (value: unknown) => expect(() => parseComponentManifest(value)).toThrow(ComponentManifestError);
  bad(null);
  bad(valid({ format: 2 }));
  bad(valid({ components: [] }));
  bad(valid({ components: [{ id: "x", name: "x", version: "1", kind: "inne", packages: [], targets: {} }] }));
  bad(valid({ components: [{ id: "x", name: "x", version: "1", kind: "data", packages: [], targets: { "linux-x64": [{ path: "../poza", size: 1, sha256: SHA }] } }] }));
  bad(valid({ components: [{ id: "x", name: "x", version: "1", kind: "data", packages: [], targets: { "linux-x64": [{ path: "a", size: 1, sha256: "krótka" }] } }] }));
  bad(valid({ components: [{ id: "x", name: "x", version: "1", kind: "data", packages: [], targets: { "solaris-sparc": [{ path: "a", size: 1, sha256: SHA }] } }] }));
});

test("powtórzony identyfikator komponentu jest odrzucany", () => {
  const entry = { id: "x", name: "x", version: "1", kind: "data", packages: [], targets: { "linux-x64": [{ path: "a", size: 1, sha256: SHA }] } };
  expect(() => parseComponentManifest({ format: 1, components: [entry, entry] })).toThrow(/powtarza/);
});

test("ścieżki wychodzące poza katalog komponentów są niedozwolone", () => {
  expect(isSafeComponentPath("node_modules/a/b.js")).toBe(true);
  for (const path of ["", "/etc/passwd", "../a", "a/../../b", "a\\b", "C:/a", "a/./b"]) expect(isSafeComponentPath(path)).toBe(false);
});

test("cel komponentów wynika z systemu i architektury", () => {
  expect(currentComponentTarget("linux", "x64")).toBe("linux-x64");
  expect(currentComponentTarget("win32", "x64")).toBe("windows-x64");
  expect(currentComponentTarget("darwin", "arm64")).toBe("darwin-arm64");
  expect(currentComponentTarget("freebsd", "x64")).toBeUndefined();
  expect(componentTargetOfBun("bun-windows-x64")).toBe("windows-x64");
  expect(componentTargetOfBun("bun-linux-x64-baseline")).toBe("linux-x64");
  expect(componentTargetOfBun("bun-linux-riscv64")).toBeUndefined();
});

test("manifest zapisany w repozytorium obejmuje wszystkie cele i wymagane biblioteki", () => {
  const manifest = bundledComponentManifest();
  const names = manifest.components.map((component) => component.name);
  for (const required of ["@hyzyla/pdfium", "sherpa-onnx-node", "node-av-lgpl", "tesseract.js"]) expect(names).toContain(required);
  for (const target of COMPONENT_TARGETS) {
    const files = filesForTarget(manifest, target);
    expect(files.length).toBeGreaterThan(0);
    for (const component of manifest.components) expect(component.targets[target]?.length ?? 0).toBeGreaterThan(0);
  }
});

test("pakiety binarne celów zawierają pliki natywne właściwe dla celu", () => {
  const manifest = bundledComponentManifest();
  const paths = (target: (typeof COMPONENT_TARGETS)[number]) => filesForTarget(manifest, target).map((item) => item.file.path);
  expect(paths("linux-x64")).toContain("node_modules/sherpa-onnx-linux-x64/sherpa-onnx.node");
  expect(paths("linux-arm64")).toContain("node_modules/@seydx/node-av-lgpl-linux-arm64/node-av.node");
  expect(paths("darwin-x64")).toContain("node_modules/@seydx/node-av-lgpl-darwin-x64/node-av.node");
  expect(paths("darwin-arm64")).toContain("node_modules/sherpa-onnx-darwin-arm64/sherpa-onnx.node");
  expect(paths("windows-x64")).toContain("node_modules/sherpa-onnx-win-x64/sherpa-onnx.node");
  expect(paths("windows-x64")).toContain("node_modules/@seydx/node-av-lgpl-win32-x64-msvc/node-av.node");
  expect(paths("linux-x64")).not.toContain("node_modules/sherpa-onnx-win-x64/sherpa-onnx.node");
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
