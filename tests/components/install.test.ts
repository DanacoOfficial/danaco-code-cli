// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy instalacji komponentów: pierwszy start przywraca wszystkie pliki, kolejny nie zmienia niczego,
// brakujący albo zmieniony plik jest przywracany, a błąd zapisu zgłasza nazwę komponentu i przyczynę.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ComponentInstallError, ensureComponents, inspectComponents } from "../../src/components/install.ts";
import type { EmbeddedSources } from "../../src/components/install.ts";
import { parseComponentManifest } from "../../src/components/manifest.ts";
import type { ComponentManifest } from "../../src/components/manifest.ts";

const CONTENTS: Readonly<Record<string, string>> = {
  "node_modules/alpha/index.js": "module.exports = 1;\n",
  "node_modules/alpha/native.node": "binarne dane biblioteki natywnej",
  "media/model.onnx": "dane modelu".repeat(1000),
};

let work = "";
let directory = "";
let sources: EmbeddedSources = {};
let manifest: ComponentManifest = { format: 1, components: [] };

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "danaco-components-"));
  directory = join(work, "components");
  const embedded: Record<string, string> = {};
  for (const [path, text] of Object.entries(CONTENTS)) {
    const source = join(work, "embedded", path.replaceAll("/", "_"));
    mkdirSync(join(work, "embedded"), { recursive: true });
    writeFileSync(source, text);
    embedded[path] = source;
  }
  sources = embedded;
  const file = (path: string) => ({ path, size: Buffer.byteLength(CONTENTS[path] ?? ""), sha256: digest(CONTENTS[path] ?? "") });
  manifest = parseComponentManifest({
    format: 1,
    components: [
      { id: "alpha", name: "alpha", version: "1.0.0", kind: "package", packages: [{ name: "alpha", version: "1.0.0" }], targets: { "linux-x64": [file("node_modules/alpha/index.js"), file("node_modules/alpha/native.node")] } },
      { id: "model", name: "model-testowy", version: "1", kind: "data", packages: [], targets: { "linux-x64": [file("media/model.onnx")] } },
    ],
  });
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function install() {
  return ensureComponents({ manifest, target: "linux-x64", directory, sources });
}

function allFiles(): string[] {
  return existsSync(directory) ? readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)) : [];
}

test("pierwszy start przywraca wszystkie pliki komponentów", async () => {
  const report = await install();
  expect(report).toEqual({ checked: 3, restored: 3, restoredBytes: Object.values(CONTENTS).reduce((sum, text) => sum + Buffer.byteLength(text), 0) });
  for (const [path, text] of Object.entries(CONTENTS)) expect(readFileSync(join(directory, path), "utf8")).toBe(text);
  expect(await inspectComponents(manifest, "linux-x64", directory)).toEqual([]);
});

test("drugi start niczego nie instaluje i nie zmienia plików", async () => {
  await install();
  const before = new Map(allFiles().map((path) => [path, statSync(path).mtimeMs]));
  const lines: string[] = [];
  const report = await ensureComponents({ manifest, target: "linux-x64", directory, sources, log: (line) => void lines.push(line) });
  expect(report.restored).toBe(0);
  expect(lines).toEqual([]);
  expect(new Map(allFiles().map((path) => [path, statSync(path).mtimeMs]))).toEqual(before);
});

test("usunięty plik komponentu jest przywracany", async () => {
  await install();
  rmSync(join(directory, "node_modules/alpha/native.node"));
  const report = await install();
  expect(report.restored).toBe(1);
  expect(readFileSync(join(directory, "node_modules/alpha/native.node"), "utf8")).toBe(CONTENTS["node_modules/alpha/native.node"]!);
});

test("plik o zmienionej treści i tym samym rozmiarze jest przywracany", async () => {
  await install();
  const path = join(directory, "node_modules/alpha/index.js");
  const original = readFileSync(path);
  const changed = Buffer.from(original);
  changed[0] = (changed[0] ?? 0) ^ 0xff;
  writeFileSync(path, changed);
  const issues = await inspectComponents(manifest, "linux-x64", directory);
  expect(issues.map((issue) => issue.reason)).toEqual(["digest"]);
  expect((await install()).restored).toBe(1);
  expect(readFileSync(path)).toEqual(original);
});

test("plik o zmienionym rozmiarze jest przywracany", async () => {
  await install();
  writeFileSync(join(directory, "media/model.onnx"), "ucięty");
  const issues = await inspectComponents(manifest, "linux-x64", directory);
  expect(issues.map((issue) => issue.reason)).toEqual(["size"]);
  expect((await install()).restored).toBe(1);
});

test("po instalacji nie zostają pliki tymczasowe", async () => {
  await install();
  expect(allFiles().filter((path) => path.endsWith(".part"))).toEqual([]);
});

test("brak osadzonej zawartości zgłasza błąd z nazwą komponentu", async () => {
  const incomplete: Record<string, string> = { ...sources };
  delete incomplete["media/model.onnx"];
  const failure = await ensureComponents({ manifest, target: "linux-x64", directory, sources: incomplete }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ComponentInstallError);
  expect((failure as ComponentInstallError).component).toBe("model-testowy");
  expect((failure as ComponentInstallError).message).toContain("model-testowy");
});

test("zawartość niezgodna z sumą z manifestu nie trafia do katalogu komponentów", async () => {
  writeFileSync(sources["media/model.onnx"] ?? "", "x".repeat(Buffer.byteLength(CONTENTS["media/model.onnx"] ?? "")));
  const failure = await install().catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ComponentInstallError);
  expect((failure as ComponentInstallError).reason).toContain("SHA-256");
  expect(existsSync(join(directory, "media/model.onnx"))).toBe(false);
  expect(allFiles().filter((path) => path.endsWith(".part"))).toEqual([]);
});

test("błąd zapisu zgłasza nazwę komponentu i przyczynę", async () => {
  mkdirSync(join(directory, "node_modules/alpha/native.node"), { recursive: true });
  writeFileSync(join(directory, "node_modules/alpha/native.node/zajete"), "x");
  const failure = await install().catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ComponentInstallError);
  expect((failure as ComponentInstallError).component).toBe("alpha");
  expect((failure as ComponentInstallError).path).toBe("node_modules/alpha/native.node");
  expect((failure as ComponentInstallError).reason).toContain("zapis nie powiódł się");
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
