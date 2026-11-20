// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy skryptu przenoszenia narzędzi natywnych: wybór plików, wykaz, manifesty, zależności i kontrola.

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  DEFAULT_SOURCE,
  EXIT_CHANGED,
  EXIT_DRIFT,
  EXIT_OK,
  EXIT_USAGE,
  IMPORT_FILE,
  SOURCE_VARIABLE,
  listFiles,
  main,
  parseOptions,
  withDependencies,
} from "../../scripts/tools-import.ts";
import type { ImportRecord } from "../../scripts/tools-import.ts";

let root = "";
let source = "";
let target = "";
let packageFile = "";
let output: string[] = [];
let restore: Array<() => void> = [];

const PACKAGE_TEXT = '{\n  "name": "sample",\n  "devDependencies": {\n    "typescript": "7.0.2"\n  }\n}\n';

const SOURCE_FILES: Record<string, string> = {
  "index.ts": "export const tools = [];\n",
  "LICENSE": "licence\n",
  "README.md": "working document\n",
  "package.json": JSON.stringify({ name: "native", dependencies: { "tesseract.js": "7.0.0" }, devDependencies: { typescript: "7.0.2" } }),
  "tsconfig.json": "{}\n",
  "bun.lock": "lock\n",
  "bunfig.toml": "[test]\n",
  "core/contract.ts": "export const contract = 1;\n",
  "core/scripts/check.ts": "export {};\n",
  "core/tests/contract.test.ts": "export {};\n",
  "files/index.ts": "export const tools = [];\n",
  "files/PROGRAM.md": "program\n",
  "files/LICENSE": "licence\n",
  "files/README.md": "program document\n",
  "files/tests/fixtures/sample.txt": "fixture\n",
  "files/stat.test.ts": "export {};\n",
  "media/assets/manifest.json": "{}\n",
  "media/assets/store/voice/model.onnx": "binary\n",
  "bench/run.ts": "export {};\n",
  "docs/acceptance.md": "document\n",
  "node_modules/dependency/index.js": "module.exports = 1;\n",
  "plugins/README.md": "standard\n",
  "plugins/files/plugin.json": JSON.stringify({ name: "files", title: "Pliki", version: "1.1.0", description: "Praca na plikach.", skills: [{ name: "stat" }] }),
  "plugins/files/plugin.source.json": "{}\n",
  "plugins/files/LICENSE": "licence\n",
  "plugins/files/tools/Stat/tool.json": JSON.stringify({ name: "Stat", plugin: "files", short: "Metadane.", program: { key: "files" }, operator: false }),
  "plugins/files/tools/Stat/schema.json": "{}\n",
  "plugins/files/tools/Stat/SKILL.md": "# Stat\n",
  "plugins/prompt-query/plugin.json": JSON.stringify({ name: "prompt-query", title: "Kolejka", version: "1.1.0" }),
  "plugins/prompt-query/tools/PromptQuery/tool.json": JSON.stringify({ name: "PromptQuery", plugin: "prompt-query", program: { key: "prompt-query" }, operator: true }),
};

function writeTree(base: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(base, path)), { recursive: true });
    writeFileSync(join(base, path), content);
  }
}

function run(...extra: string[]): number {
  return main(["--source", source, "--target", target, "--package", packageFile, ...extra], {}, () => new Date("2026-11-19T10:00:00.000Z"));
}

function record(): ImportRecord {
  return JSON.parse(readFileSync(join(target, IMPORT_FILE), "utf8")) as ImportRecord;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "danaco-tools-import-"));
  source = join(root, "native");
  target = join(root, "copy");
  packageFile = join(root, "package.json");
  writeTree(source, SOURCE_FILES);
  writeFileSync(packageFile, PACKAGE_TEXT);
  output = [];
  const capture = (...parts: unknown[]): void => void output.push(parts.join(" "));
  const log = spyOn(console, "log").mockImplementation(capture);
  const error = spyOn(console, "error").mockImplementation(capture);
  restore = [() => log.mockRestore(), () => error.mockRestore()];
});

afterEach(() => {
  for (const undo of restore) undo();
  rmSync(root, { recursive: true, force: true });
});

test("the source comes from the option, then from the variable, then from the default path", () => {
  expect(parseOptions([], {}).source).toBe(DEFAULT_SOURCE);
  expect(parseOptions([], { [SOURCE_VARIABLE]: "/srv/native" }).source).toBe("/srv/native");
  expect(parseOptions(["--source=/opt/native"], { [SOURCE_VARIABLE]: "/srv/native" }).source).toBe("/opt/native");
  expect(parseOptions(["--source", "/opt/other", "--check", "--no-source"], {})).toMatchObject({ source: "/opt/other", check: true, checkSource: false });
  expect(main(["--unknown"], {})).toBe(EXIT_USAGE);
  expect(main(["--source"], {})).toBe(EXIT_USAGE);
  expect(main(["--source", join(root, "absent"), "--target", target, "--package", packageFile], {})).toBe(EXIT_USAGE);
});

test("the import copies code, plugins and licences without tests, documents, the benchmark and dependencies", () => {
  expect(run()).toBe(EXIT_OK);
  expect(listFiles(target, false)).toEqual([
    IMPORT_FILE,
    "LICENSE",
    "core/contract.ts",
    "files/LICENSE",
    "files/PROGRAM.md",
    "files/index.ts",
    "index.ts",
    "media/assets/manifest.json",
    "plugins/files/.danaco-plugin/plugin.json",
    "plugins/files/LICENSE",
    "plugins/files/plugin.json",
    "plugins/files/tools/Stat/SKILL.md",
    "plugins/files/tools/Stat/schema.json",
    "plugins/files/tools/Stat/tool.json",
    "plugins/prompt-query/.danaco-plugin/plugin.json",
    "plugins/prompt-query/plugin.json",
    "plugins/prompt-query/tools/PromptQuery/tool.json",
  ]);
  expect(readFileSync(join(target, "core/contract.ts"), "utf8")).toBe(SOURCE_FILES["core/contract.ts"] ?? "");
  expect(output.join("\n")).toContain("pluginów 2, programów 2, narzędzi 2");
});

test("the record lists every file with its digest, the tools, the plugins and the source state", () => {
  run();
  const written = record();
  expect(written.counts).toEqual({ files: 14, generated: 2, plugins: 2, programs: 2, tools: 2 });
  expect(written.importedAt).toBe("2026-11-19T10:00:00.000Z");
  expect(written.source.path).toBe(source);
  expect(written.tools).toEqual([
    { name: "PromptQuery", plugin: "prompt-query", program: "prompt-query", operator: true },
    { name: "Stat", plugin: "files", program: "files", operator: false },
  ]);
  expect(written.plugins).toEqual([
    { name: "files", title: "Pliki", tools: ["Stat"] },
    { name: "prompt-query", title: "Kolejka", tools: ["PromptQuery"] },
  ]);
  expect(written.files.map((entry) => entry.path)).not.toContain(IMPORT_FILE);
  expect(written.files.every((entry) => /^[0-9a-f]{64}$/.test(entry.sha256))).toBe(true);
  expect(written.dependencies).toEqual({ "tesseract.js": "7.0.0" });
});

test("a plugin gets a manifest in the Code CLI format whose skill directories are the tool directories", () => {
  run();
  const manifest = JSON.parse(readFileSync(join(target, "plugins/files/.danaco-plugin/plugin.json"), "utf8")) as Record<string, unknown>;
  expect(manifest).toEqual({ name: "files", version: "1.1.0", description: "Praca na plikach.", displayName: "Pliki", author: { name: "Danaco Official" }, keywords: ["Stat"], skills: "tools" });
});

test("runtime dependencies of the source are merged into the package file and repeated imports change nothing", () => {
  run();
  const first = readFileSync(packageFile, "utf8");
  expect(JSON.parse(first)).toEqual({ name: "sample", dependencies: { "tesseract.js": "7.0.0" }, devDependencies: { typescript: "7.0.2" } });
  const importedAt = record().importedAt;
  expect(main(["--source", source, "--target", target, "--package", packageFile], {}, () => new Date("2027-01-01T00:00:00.000Z"))).toBe(EXIT_OK);
  expect(readFileSync(packageFile, "utf8")).toBe(first);
  expect(record().importedAt).toBe(importedAt);
  expect(withDependencies(first, { "tesseract.js": "8.0.0", alpha: "1.0.0" })).toContain('"dependencies": {\n    "alpha": "1.0.0",\n    "tesseract.js": "8.0.0"\n  }');
  expect(withDependencies(PACKAGE_TEXT, {})).toBe(PACKAGE_TEXT);
  expect(() => withDependencies("{}", { alpha: "1.0.0" })).toThrow();
});

test("a file removed from the source disappears from the copy together with its empty directory", () => {
  run();
  rmSync(join(source, "plugins/prompt-query"), { recursive: true });
  writeFileSync(join(target, "core/left-over.ts"), "export {};\n");
  expect(run()).toBe(EXIT_OK);
  expect(existsSync(join(target, "plugins/prompt-query"))).toBe(false);
  expect(existsSync(join(target, "core/left-over.ts"))).toBe(false);
  expect(record().counts.tools).toBe(1);
});

test("the check passes on a fresh copy and reports a manual change, a missing file and a foreign file", () => {
  expect(run("--check")).toBe(EXIT_CHANGED);
  run();
  expect(run("--check")).toBe(EXIT_OK);
  writeFileSync(join(target, "core/contract.ts"), "export const contract = 2;\n");
  rmSync(join(target, "files/PROGRAM.md"));
  writeFileSync(join(target, "files/extra.ts"), "export {};\n");
  output = [];
  expect(run("--check")).toBe(EXIT_CHANGED);
  expect(output).toContain("kopia: zmieniony plik core/contract.ts");
  expect(output).toContain("kopia: brak pliku files/PROGRAM.md");
  expect(output).toContain("kopia: plik spoza wykazu files/extra.ts");
});

test("the check reports a generated manifest edited by hand and a dependency missing from the package file", () => {
  run();
  writeFileSync(join(target, "plugins/files/.danaco-plugin/plugin.json"), "{}\n");
  expect(run("--check")).toBe(EXIT_CHANGED);
  run();
  writeFileSync(packageFile, PACKAGE_TEXT);
  output = [];
  expect(run("--check")).toBe(EXIT_CHANGED);
  expect(output.join("\n")).toContain("zależność tesseract.js@7.0.0 (w package.json: brak)");
});

test("the check reports drift from the source and skips the source on request", () => {
  run();
  writeFileSync(join(source, "core/contract.ts"), "export const contract = 3;\n");
  writeFileSync(join(source, "core/new.ts"), "export {};\n");
  output = [];
  expect(run("--check")).toBe(EXIT_DRIFT);
  expect(output).toContain("źródło: zmieniony plik core/contract.ts");
  expect(output).toContain("źródło: plik spoza wykazu core/new.ts");
  expect(run("--check", "--no-source")).toBe(EXIT_OK);
});
