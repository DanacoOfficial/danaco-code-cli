// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy wymuszania komponentów przy starcie oraz wyznaczania katalogu komponentów i ścieżek bibliotek.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ComponentInstallError } from "../../src/components/install.ts";
import { parseComponentManifest } from "../../src/components/manifest.ts";
import { COMPONENTS_DIRECTORY_NAME, componentsDirectory, isCompiledExecutable, librariesRoot, libraryFile, mediaDataDirectory } from "../../src/components/paths.ts";
import { enforceComponents } from "../../src/components/startup.ts";

const CONTENT = "zawartość pliku biblioteki";

let work = "";

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "danaco-startup-"));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function manifest() {
  return parseComponentManifest({
    format: 1,
    components: [
      {
        id: "biblioteka",
        name: "biblioteka-testowa",
        version: "1.0.0",
        kind: "package",
        packages: [],
        targets: { "linux-x64": [{ path: "node_modules/biblioteka/index.js", size: Buffer.byteLength(CONTENT), sha256: createHash("sha256").update(CONTENT).digest("hex") }] },
      },
    ],
  });
}

test("wymuszenie instaluje brakujący plik i zgłasza instalację przez dziennik", async () => {
  const source = join(work, "zrodlo");
  writeFileSync(source, CONTENT);
  const lines: string[] = [];
  const directory = join(work, "components");
  const report = await enforceComponents({ "node_modules/biblioteka/index.js": source }, { manifest: manifest(), directory, platform: "linux", arch: "x64", log: (line) => void lines.push(line) });
  expect(report.restored).toBe(1);
  expect(readFileSync(join(directory, "node_modules/biblioteka/index.js"), "utf8")).toBe(CONTENT);
  expect(lines.length).toBe(2);
  expect(lines[0]).toContain("instalacja komponentów: 1 z 1 plików");
});

test("wymuszenie bez osadzonej zawartości kończy się błędem z nazwą komponentu", async () => {
  const failure = await enforceComponents({}, { manifest: manifest(), directory: join(work, "components"), platform: "linux", arch: "x64" }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ComponentInstallError);
  expect((failure as ComponentInstallError).message).toContain("biblioteka-testowa");
  expect(existsSync(join(work, "components", "node_modules"))).toBe(false);
});

test("wymuszenie dla nieobsługiwanego systemu kończy się błędem", async () => {
  const failure = await enforceComponents({}, { manifest: manifest(), directory: join(work, "components"), platform: "freebsd", arch: "x64" }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ComponentInstallError);
  expect((failure as ComponentInstallError).reason).toContain("freebsd");
});

test("katalog komponentów leży w katalogu danych produktu", () => {
  expect(componentsDirectory({ platform: "linux", env: {}, homeDir: "/dom" })).toBe(join("/dom", ".local", "share", "danaco-code", COMPONENTS_DIRECTORY_NAME));
  expect(componentsDirectory({ platform: "darwin", env: {}, homeDir: "/dom" })).toBe(join("/dom", "Library", "Application Support", "danaco-code", COMPONENTS_DIRECTORY_NAME));
  expect(componentsDirectory({ platform: "win32", env: { APPDATA: "C:\\Dane" }, homeDir: "C:\\Dom" })).toContain(COMPONENTS_DIRECTORY_NAME);
  expect(componentsDirectory({ platform: "linux", env: { DANACO_DATA_ROOT: "/dane" }, homeDir: "/dom" })).toBe(join("/dane", COMPONENTS_DIRECTORY_NAME));
});

test("rozpoznanie skompilowanego pliku wykonywalnego opiera się na adresie modułu", () => {
  expect(isCompiledExecutable("file:///$bunfs/root/src/cli.js")).toBe(true);
  expect(isCompiledExecutable("file:///B:/~BUN/root/src/cli.js")).toBe(true);
  expect(isCompiledExecutable("file:///repozytorium/src/cli.ts")).toBe(false);
});

test("przy uruchomieniu ze źródeł biblioteki i dane mediów pochodzą z repozytorium", () => {
  expect(isCompiledExecutable()).toBe(false);
  expect(librariesRoot()).toBe(join(import.meta.dir, "..", ".."));
  expect(libraryFile("tesseract.js/package.json")).toBe(join(import.meta.dir, "..", "..", "node_modules", "tesseract.js", "package.json"));
  expect(existsSync(libraryFile("@hyzyla/pdfium/dist/pdfium.wasm"))).toBe(true);
  expect(mediaDataDirectory("/zapasowy")).toBe("/zapasowy");
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
