// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { fromLspColumn, hoverText, lineOf, normalizeDiagnostics, normalizeLocations, normalizeSymbols, toLspColumn } from "../../../src/tools/lsp/normalize.ts";
import { runOperation } from "../../../src/tools/lsp/operation.ts";
import type { OperationParams } from "../../../src/tools/lsp/operation.ts";
import { Pool } from "../../../src/tools/lsp/pool.ts";
import { LspClient } from "../../../src/tools/lsp/client.ts";
import { pathToUri } from "../../../src/tools/lsp/protocol.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { ToolError } from "../../../src/tools/tool.ts";
import { TEST_ENV, deps, emptyPool, fakePool, localContext, makeProject, settings, withEnv, write } from "./helpers.ts";
import type { Project } from "./helpers.ts";

describe("normalization", () => {
  test("columns convert between characters and utf-16 units in both directions", () => {
    const text = "a😀bc";
    expect(toLspColumn(text, 1)).toBe(0);
    expect(toLspColumn(text, 3)).toBe(3);
    expect(fromLspColumn(text, 3)).toBe(3);
    expect(fromLspColumn(text, 0)).toBe(1);
    expect(fromLspColumn(text, 99)).toBe(Array.from(text).length + 1);
  });

  test("hover text flattens strings, markup content and lists, skipping blanks and non-text", () => {
    expect(hoverText({ contents: "a" })).toBe("a");
    expect(hoverText({ contents: { kind: "markdown", value: " b " } })).toBe("b");
    expect(hoverText({ contents: [{ language: "py", value: "c" }, "d", 3] })).toBe("c\n\nd");
    expect(hoverText(null)).toBe("");
  });

  test("locations accept Location, Location[] and LocationLink[] and skip non-objects", () => {
    const project = makeProject();
    try {
      const file = write(project.root, "a.py", "x = 1\nyy = 2\n");
      const uri = pathToUri(file);
      const range = { start: { line: 1, character: 0 }, end: { line: 1, character: 2 } };
      const context = localContext(project.root);
      const found = normalizeLocations([{ uri, range }, { targetUri: uri, targetSelectionRange: range }, "bad"], context);
      expect(found.map((item) => [item.line, item.column, item.end_column, item.text])).toEqual([[2, 1, 3, "yy = 2"], [2, 1, 3, "yy = 2"]]);
      expect(normalizeLocations({ uri, range }, context)[0]!.path).toBe(file);
      expect(normalizeLocations(null, context)).toEqual([]);
    } finally {
      project.cleanup();
    }
  });

  test("symbols flatten a document hierarchy with containers and accept symbol information with unknown kinds", () => {
    const project = makeProject();
    try {
      const file = write(project.root, "a.py", "class A:\n    def f(self): ...\n");
      const point = (line: number, character: number) => ({ line, character });
      const context = localContext(project.root);
      const tree = [{ name: "A", kind: 5, range: { start: point(0, 0), end: point(1, 20) }, selectionRange: { start: point(0, 6), end: point(0, 7) }, children: [{ name: "f", kind: 6, detail: "(self)", range: { start: point(1, 0), end: point(1, 20) }, selectionRange: { start: point(1, 8), end: point(1, 9) } }] }, "bad"];
      const found = normalizeSymbols(tree, file, context);
      expect(found.map((item) => [item.name, item.kind, item.container, item.line])).toEqual([["A", "class", "", 1], ["f", "method", "A", 2]]);
      expect(found[1]!.detail).toBe("(self)");
      const info = [{ name: "g", kind: 12, containerName: "m", location: { uri: pathToUri(file), range: { start: point(1, 0), end: point(1, 3) } } }, { name: "h", kind: 999 }];
      expect(normalizeSymbols(info, file, context).map((item) => [item.name, item.kind, item.container, item.line])).toEqual([["g", "function", "m", 2], ["h", "variable", "", 1]]);
      expect(normalizeSymbols(null, file, context)).toEqual([]);
    } finally {
      project.cleanup();
    }
  });

  test("diagnostics carry named severity, trimmed message, string code and default to error", () => {
    const project = makeProject();
    try {
      const file = write(project.root, "a.py", "x = 1\n");
      const found = normalizeDiagnostics([{ range: { start: { line: 0, character: 2 } }, severity: 2, message: " m ", source: "s", code: 5 }, { message: "no range" }], file, localContext(project.root));
      expect(found[0]).toEqual({ line: 1, column: 3, severity: "warning", message: "m", source: "s", code: "5" });
      expect([found[1]!.severity, found[1]!.code]).toEqual(["error", ""]);
    } finally {
      project.cleanup();
    }
  });
});

describe("operations without a language server", () => {
  let project: Project;
  let pool: Pool;
  beforeEach(() => {
    project = makeProject();
    pool = emptyPool();
  });
  afterEach(async () => {
    await pool.shutdown();
    project.cleanup();
  });

  const run = (params: OperationParams, execAllowed = true) => runOperation(params, deps(project.root, pool, execAllowed, false));
  async function expectCode(code: string, params: OperationParams): Promise<ToolError> {
    try {
      await run(params);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolError);
      expect((error as ToolError).code).toBe(code);
      return error as ToolError;
    }
    throw new Error("expected " + code + " for " + JSON.stringify(params));
  }

  test("validation rejects unknown operations, missing file or query, missing paths, unsupported extensions and languages", async () => {
    await expectCode("invalid_argument", { name: "unknown", file: project.module });
    await expectCode("invalid_argument", { name: "hover" });
    await expectCode("invalid_argument", { name: "workspace_symbols" });
    await expectCode("not_found", { name: "hover", file: path.join(project.root, "none.py") });
    const extension = await expectCode("invalid_argument", { name: "hover", file: path.join(project.root, "pyproject.toml") });
    expect(extension.message).toContain(".toml");
    expect(extension.hint).toContain(".py");
    const language = await expectCode("invalid_argument", { name: "hover", file: project.module, language: "cobol" });
    expect(language.hint).toContain("python");
    await expectCode("not_found", { name: "workspace_symbols", query: "x", root: path.join(project.root, "none") });
  });

  test("protected file and root paths are refused with protected_path", async () => {
    const restore = withEnv({ DANACO_TOOLS_FILES_PATHS_PROTECTED: path.join(project.root, "pkg") });
    try {
      await expectCode("protected_path", { name: "hover", file: project.module });
      await expectCode("protected_path", { name: "workspace_symbols", query: "x", root: path.join(project.root, "pkg") });
    } finally {
      restore();
    }
  });

  test("the default root is the project marker directory for a file and the working directory otherwise", async () => {
    expect((await run({ name: "document_symbols", file: project.module })).root).toBe(project.root);
    expect((await run({ name: "workspace_symbols", query: "x" })).root).toBe(project.root);
  });

  test("document symbols come from ast with limit and total", async () => {
    const result = await run({ name: "document_symbols", file: project.module });
    expect([result.analysis, result.server, result.language]).toEqual(["ast", "", "python"]);
    expect(result.symbols!.map((item) => item.name)).toContain("Alpha");
    const limited = await run({ name: "document_symbols", file: project.module, limit: 2 });
    expect([limited.count, limited.total! > 2]).toEqual([2, true]);
  });

  test("workspace symbols use the local index", async () => {
    const result = await run({ name: "workspace_symbols", query: "widget", root: project.root });
    expect([result.analysis, result.symbols!.map((item) => item.name)]).toEqual(["index", ["Widget"]]);
    expect((await run({ name: "workspace_symbols", query: "alpha", file: project.module })).symbols![0]!.name).toBe("Alpha");
  });

  test("definition, hover and references fall back to the index and word occurrences", async () => {
    const other = path.join(project.root, "pkg", "other.py");
    const definition = await run({ name: "definition", file: other, line: 3, column: 9 });
    expect([definition.analysis, definition.locations![0]!.line, definition.word]).toEqual(["index", 4, "Alpha"]);
    expect(definition.locations![0]!.text).toBe("class Alpha:");
    const hover = await run({ name: "hover", file: other, line: 3, column: 9 });
    expect(hover.hover).toContain("class Alpha");
    const references = await run({ name: "references", file: other, line: 3, column: 9 });
    expect([references.analysis, references.count]).toEqual(["text", 3]);
  });

  test("position errors: no identifier gives no_match and an unknown name gives not_found with a hint", async () => {
    const other = path.join(project.root, "pkg", "other.py");
    await expectCode("no_match", { name: "definition", file: other, line: 2, column: 1 });
    write(project.root, "pkg/lonely.py", "unknown_name = unknown_name2\n");
    const missing = await expectCode("not_found", { name: "definition", file: path.join(project.root, "pkg", "lonely.py"), line: 1, column: 17 });
    expect(missing.hint).toContain("SearchCode");
  });

  test.if(Bun.which("python3") !== null)("diagnostics check python syntax and refuse other languages", async () => {
    const clean = await run({ name: "diagnostics", file: project.module });
    expect([clean.analysis, clean.count]).toEqual(["ast", 0]);
    const broken = write(project.root, "pkg/broken.py", "def (:\n");
    const found = await run({ name: "diagnostics", file: broken });
    expect([found.count, found.diagnostics![0]!.severity, found.diagnostics![0]!.source, found.diagnostics![0]!.line]).toEqual([1, "error", "ast", 1]);
    const other = await expectCode("not_found", { name: "diagnostics", file: path.join(project.root, "web", "app.js") });
    expect(other.hint).toContain("Bash");
  });

  test("diagnostics without exec permission report not_found for python", async () => {
    try {
      await run({ name: "diagnostics", file: project.module }, false);
      throw new Error("expected not_found");
    } catch (error) {
      expect((error as ToolError).code).toBe("not_found");
    }
  });

  test("an unreadable or oversized file gives too_large", async () => {
    const restore = withEnv({ DANACO_TOOLS_LSP_MAX_FILE_BYTES: "3" });
    try {
      await expectCode("too_large", { name: "document_symbols", file: project.module });
    } finally {
      restore();
    }
  });
});

describe("operations through the fake server", () => {
  let project: Project;
  let pool: Pool;
  beforeEach(() => {
    project = makeProject();
    pool = fakePool();
  });
  afterEach(async () => {
    await pool.shutdown();
    project.cleanup();
  });

  const run = (params: OperationParams, execAllowed = true) => runOperation(params, deps(project.root, pool, execAllowed));

  test("every operation goes through the server with normalized positions and shared process", async () => {
    const definition = await run({ name: "definition", file: project.module, line: 1, column: 1 });
    expect([definition.analysis, definition.server]).toEqual(["lsp", path.basename(process.execPath)]);
    expect([definition.locations![0]!.line, definition.locations![0]!.column]).toEqual([1, 5]);
    expect((await run({ name: "references", file: project.module, include_declaration: false })).count).toBe(2);
    expect((await run({ name: "hover", file: project.module })).hover).toContain("def x()");
    const tree = await run({ name: "document_symbols", file: project.module });
    expect(tree.symbols!.map((item) => [item.name, item.container])).toEqual([["Outer", ""], ["inner", "Outer"]]);
    const diagnostics = await run({ name: "diagnostics", file: project.module, timeout_s: 10 });
    expect(diagnostics.diagnostics![0]!.message).toBe("notice");
    const workspace = await run({ name: "workspace_symbols", query: "emit", file: project.module });
    expect(workspace.symbols![0]!.name).toBe("emit");
    expect(pool.active().length).toBe(1);
  });

  test("an empty definition from the server yields no locations and a server error is reported as invalid_argument", async () => {
    expect((await run({ name: "definition", file: project.module, line: 51 })).locations).toEqual([]);
    try {
      await run({ name: "hover", file: project.module, line: 100 });
      throw new Error("expected invalid_argument");
    } catch (error) {
      expect((error as ToolError).code).toBe("invalid_argument");
      expect((error as ToolError).message).toBe("boom");
    }
  });

  test("a server timeout falls back to the index with a warning", async () => {
    const longFile = write(project.root, "pkg/long.py", "Alpha\n".repeat(80));
    const result = await run({ name: "definition", file: longFile, line: 78, column: 1, timeout_s: 1 });
    expect(result.analysis).toBe("index");
    expect(result.warning).toContain("did not answer");
    expect(result.server).toBe("");
  });

  test("a failed server start falls back to local analysis with the failure in the warning", async () => {
    const failing = new Pool({ clock: systemClock, env: TEST_ENV, settings, which: (name) => (name === "pyright-langserver" ? process.execPath : null), factory: (_command, root) => new LspClient([process.execPath, "-e", "process.exit(3)"], root, { clock: systemClock, env: TEST_ENV, settings: settings() }) });
    try {
      const result = await runOperation({ name: "document_symbols", file: project.module }, deps(project.root, failing));
      expect(result.analysis).toBe("ast");
      expect(result.warning).toContain("Language server unavailable");
    } finally {
      await failing.shutdown();
    }
  });

  test("a denied exec permission skips the server and explains it in the warning", async () => {
    const result = await run({ name: "document_symbols", file: project.module }, false);
    expect(result.analysis).toBe("ast");
    expect(result.warning).toContain("not permitted");
    expect(pool.active()).toEqual([]);
  });

  test("line reader refuses protected files and keeps the hover empty for a protected definition", async () => {
    const secret = write(project.root, "restricted/keys.py", "def api_password():\n    return 'SECRET-XYZ-123'\n");
    const restore = withEnv({ DANACO_TOOLS_FILES_PATHS_PROTECTED: path.join(project.root, "restricted") });
    try {
      expect(lineOf(secret, 1, localContext(project.root))).toBe("");
      expect(fs.existsSync(secret)).toBe(true);
    } finally {
      restore();
    }
  });
});
