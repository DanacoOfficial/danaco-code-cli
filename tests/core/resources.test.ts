// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy loadera zasobów: odczyt kopii wbudowanej w procesie uruchomionym poza repozytorium,
// pierwszeństwo zmiany operatora w katalogu konfiguracji właściwym dla systemu operacyjnego,
// walidacja ścieżek logicznych oraz wyliczanie zasobów wbudowanych.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  ResourceError,
  hasResource,
  listResources,
  readResource,
  readResourceBytes,
  resourceOverrideDirectory,
  resourceSource,
  tryReadResource,
} from "../../src/core/resources.ts";

const SOURCE_ROOT = join(import.meta.dir, "..", "..", "src");
const RESOURCES_MODULE = join(SOURCE_ROOT, "core", "resources.ts");
const GUIDE = "tools/native/vm/guides/linux-local.md";

let workspace: string;
let configRoot: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-resources-"));
  configRoot = join(workspace, "config");
  mkdirSync(configRoot, { recursive: true });
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

function writeOverride(logicalPath: string, content: string | Uint8Array): void {
  const path = join(configRoot, "resources", ...logicalPath.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

test("a process started outside the repository reads the embedded copy", () => {
  const emptyDirectory = join(workspace, "elsewhere");
  mkdirSync(emptyDirectory);
  const program = [
    `import { readResource, resourceSource } from ${JSON.stringify(RESOURCES_MODULE)};`,
    `process.stdout.write(JSON.stringify({ source: resourceSource(${JSON.stringify(GUIDE)}), text: readResource(${JSON.stringify(GUIDE)}) }));`,
  ].join("\n");
  const result = Bun.spawnSync([process.execPath, "-e", program], {
    cwd: emptyDirectory,
    env: { ...process.env, DANACO_CONFIG_ROOT: configRoot },
  });
  expect(result.exitCode).toBe(0);
  const parsed = JSON.parse(result.stdout.toString()) as { source: string; text: string };
  expect(parsed.source).toBe("embedded");
  expect(parsed.text).toBe(readFileSync(join(SOURCE_ROOT, ...GUIDE.split("/")), "utf8"));
});

test("embedded copies of the native tool plugins and the import record are available", () => {
  const options = { env: { DANACO_CONFIG_ROOT: configRoot } };
  expect(JSON.parse(readResource("tools/native/IMPORT.json", options)).tools.length).toBeGreaterThan(0);
  expect(readResource("tools/native/programs/data/categories.json", options).length).toBeGreaterThan(0);
  expect(readResource("tools/native/sub-assist/prompts/subprom-assist.md", options).trim()).not.toBe("");
  expect(listResources("tools/native/plugins/").length).toBeGreaterThan(100);
});

test("an operator change has precedence over the embedded copy", () => {
  const options = { env: { DANACO_CONFIG_ROOT: configRoot } };
  const embedded = readResource(GUIDE, options);
  expect(resourceSource(GUIDE, options)).toBe("embedded");
  writeOverride(GUIDE, "Treść zmieniona przez operatora.\n");
  expect(readResource(GUIDE, options)).toBe("Treść zmieniona przez operatora.\n");
  expect(resourceSource(GUIDE, options)).toBe("operator");
  expect(embedded).not.toBe("Treść zmieniona przez operatora.\n");
  expect(readResourceBytes(GUIDE, options)).toEqual(new TextEncoder().encode("Treść zmieniona przez operatora.\n"));
});

test("an operator change may supply a resource absent from the embedded copy", () => {
  const options = { env: { DANACO_CONFIG_ROOT: configRoot } };
  expect(hasResource("custom/extra.md", options)).toBe(false);
  writeOverride("custom/extra.md", "dodatkowy zasób");
  expect(hasResource("custom/extra.md", options)).toBe(true);
  expect(readResource("custom/extra.md", options)).toBe("dodatkowy zasób");
});

test("operator changes of binary resources are returned byte for byte", () => {
  const options = { env: { DANACO_CONFIG_ROOT: configRoot } };
  const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
  writeOverride("custom/blob.bin", bytes);
  expect(readResourceBytes("custom/blob.bin", options)).toEqual(bytes);
});

test("the override directory follows the configuration directory of each operating system", () => {
  const linux = resourceOverrideDirectory({ platform: "linux", env: { XDG_CONFIG_HOME: "/xdg" }, homeDir: "/home/u" });
  expect(linux).toBe(join("/xdg", "danaco-code", "resources"));
  const windows = resourceOverrideDirectory({ platform: "win32", env: { APPDATA: "C:\\Roaming" }, homeDir: "C:\\Users\\u" });
  expect(windows).toBe(join("C:\\Roaming", "danaco-code", "resources"));
  const darwin = resourceOverrideDirectory({ platform: "darwin", env: {}, homeDir: "/Users/u" });
  expect(darwin).toBe(join("/Users/u", "Library", "Application Support", "danaco-code", "resources"));
  const explicit = resourceOverrideDirectory({ platform: "linux", env: { DANACO_CONFIG_ROOT: "/etc/custom" }, homeDir: "/home/u" });
  expect(explicit).toBe(join("/etc/custom", "resources"));
});

test("missing resources are reported and optional reads return null", () => {
  const options = { env: { DANACO_CONFIG_ROOT: configRoot } };
  expect(() => readResource("tools/native/missing.md", options)).toThrow(ResourceError);
  expect(() => readResourceBytes("tools/native/missing.md", options)).toThrow(ResourceError);
  expect(tryReadResource("tools/native/missing.md", options)).toBeNull();
  expect(resourceSource("tools/native/missing.md", options)).toBeNull();
  expect(hasResource("tools/native/missing.md", options)).toBe(false);
});

test("logical paths that could leave the resource tree are rejected", () => {
  const options = { env: { DANACO_CONFIG_ROOT: configRoot } };
  for (const path of ["", "/etc/passwd", "../outside", "tools/../../outside", "tools//native", "tools\\native", "tools/./native", "a\0b"]) {
    expect(() => readResource(path, options)).toThrow(ResourceError);
    try {
      readResource(path, options);
    } catch (error) {
      expect((error as ResourceError).reason).toBe("invalid-path");
    }
  }
});

test("listing embedded resources is sorted and limited to the prefix", () => {
  const guides = listResources("tools/native/vm/guides/");
  expect(guides.length).toBe(8);
  expect([...guides].sort()).toEqual(guides);
  expect(guides.every((path) => path.startsWith("tools/native/vm/guides/"))).toBe(true);
  expect(listResources().length).toBeGreaterThanOrEqual(guides.length);
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
