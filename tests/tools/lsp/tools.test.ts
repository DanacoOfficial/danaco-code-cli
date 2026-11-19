// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import { LSP_TOOLS, registerLsp } from "../../../src/tools/lsp/index.ts";
import { pathToUri } from "../../../src/tools/lsp/protocol.ts";
import type { Pool } from "../../../src/tools/lsp/pool.ts";
import type { ViewNode } from "../../../src/view/index.ts";
import { FAKE_COMMAND, call, emptyPool, fakePool, makeContext, makeProject, textOf, withEnv, write } from "./helpers.ts";
import type { Project } from "./helpers.ts";

/** Dane wyniku jako słownik. */
const dataOf = (outcome: { result?: { data?: unknown } }): Record<string, unknown> => outcome.result?.data as Record<string, unknown>;

describe("registration", () => {
  test("the subsystem exports both tools and registers them under their prototype names", () => {
    expect(LSP_TOOLS.map((tool) => tool.name)).toEqual(["Lsp", "SearchCode"]);
    const registry = new ToolRegistry();
    registerLsp(registry);
    expect(registry.names()).toEqual(["Lsp", "SearchCode"]);
    for (const tool of LSP_TOOLS) {
      expect(tool.description).toContain("# Instructions");
      expect(tool.description).toContain("Do NOT use");
      expect(tool.description).toContain("Example:");
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }
  });
});

describe("SearchCode", () => {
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

  test("search returns relative places, symbol kinds and hits in the data", async () => {
    const outcome = await call(pool, "SearchCode", { query: "alpha", path: project.root }, makeContext(project.root));
    expect(outcome.error).toBeUndefined();
    expect(textOf(outcome)).toContain("pkg/sample.py:4 class Alpha");
    const data = dataOf(outcome);
    expect(data["hits"]).toEqual({ count: 1, first: ["pkg/sample.py:4"] });
    expect([data["count"], data["analysis"], data["root"]]).toEqual([1, "index", project.root]);
    expect(outcome.result!.view.root.children![0]!.kind).toBe("table");
  });

  test("filters by kind, exact match, glob with language and regex, and reports no symbols", async () => {
    const context = makeContext(project.root);
    expect(textOf(await call(pool, "SearchCode", { query: "run", path: project.root, kind: "method", match: "exact" }, context))).toContain("run");
    expect(textOf(await call(pool, "SearchCode", { query: "zzz", path: project.root }, context))).toContain("No symbols.");
    expect(textOf(await call(pool, "SearchCode", { query: "Widget", path: project.root, glob: "*.js", language: "javascript" }, context))).toContain("Widget");
    expect(textOf(await call(pool, "SearchCode", { query: "^Al", path: project.module, match: "regex" }, context))).toContain("Alpha");
    expect(dataOf(await call(pool, "SearchCode", { query: "^Al", path: project.module, match: "regex" }, context))["root"]).toBe(path.dirname(project.module));
  });

  test("the limit hint appears when more symbols exist and the default path is the working directory", async () => {
    const context = makeContext(project.root);
    expect(textOf(await call(pool, "SearchCode", { query: "a", path: project.root, limit: 2 }, context))).toContain("showing 2 of");
    expect(textOf(await call(pool, "SearchCode", { query: "Alpha" }, context))).toContain("Alpha");
  });

  test("the files cap adds a warning to the text and to the view", async () => {
    const restore = withEnv({ DANACO_TOOLS_LSP_MAX_FILES: "1" });
    try {
      const outcome = await call(pool, "SearchCode", { query: "a", path: project.root }, makeContext(project.root));
      expect(textOf(outcome)).toContain("only 1 files were searched");
      const children = outcome.result!.view.root.children as ViewNode[];
      expect(children[children.length - 1]!.severity).toBe("warning");
    } finally {
      restore();
    }
  });

  test("errors carry prototype codes for missing path, bad regex, unknown language, bad match, bad limit and missing query", async () => {
    const context = makeContext(project.root);
    const cases: [Record<string, unknown>, string][] = [
      [{ query: "x", path: path.join(project.root, "none") }, "not_found"],
      [{ query: "(", match: "regex", path: project.root }, "invalid_argument"],
      [{ query: "x", language: "cobol", path: project.root }, "invalid_argument"],
      [{ query: "x", match: "fuzzy", path: project.root }, "invalid_argument"],
      [{ query: "x", limit: 0, path: project.root }, "invalid_argument"],
      [{ path: project.root }, "invalid_argument"],
      [{ query: "   ", path: project.root }, "invalid_argument"],
      [{ query: "x".repeat(501), path: project.root }, "invalid_argument"],
    ];
    for (const [input, code] of cases) {
      const outcome = await call(pool, "SearchCode", input, context);
      expect(outcome.error?.code).toBe(code);
    }
  });

  test("a protected path is refused before any file is read", async () => {
    const restore = withEnv({ DANACO_TOOLS_FILES_PATHS_PROTECTED: project.root });
    try {
      const outcome = await call(pool, "SearchCode", { query: "x", path: project.root }, makeContext(project.root));
      expect(outcome.error?.code).toBe("protected_path");
    } finally {
      restore();
    }
  });
});

describe("Lsp tool", () => {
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

  test("document symbols render as a table with hits counted in the data", async () => {
    const outcome = await call(pool, "Lsp", { operation: "document_symbols", file: project.module }, makeContext(project.root));
    expect(textOf(outcome)).toContain("pkg/sample.py:4 class Alpha");
    const data = dataOf(outcome);
    expect(data["analysis"]).toBe("ast");
    expect((data["hits"] as { count: number }).count).toBeGreaterThan(3);
    expect(outcome.result!.view.root.children![0]!.kind).toBe("table");
  });

  test("definition, hover and references fall back to local analysis and render positions", async () => {
    const other = path.join(project.root, "pkg", "other.py");
    const context = makeContext(project.root);
    expect(textOf(await call(pool, "Lsp", { operation: "definition", file: other, line: 3, column: 9 }, context))).toContain("class Alpha");
    const hover = await call(pool, "Lsp", { operation: "hover", file: other, line: 3, column: 9 }, context);
    expect(textOf(hover)).toContain("class Alpha");
    expect(hover.result!.view.root.children![0]!.kind).toBe("panel");
    const references = await call(pool, "Lsp", { operation: "references", file: other, line: 3, column: 9 }, context);
    expect(textOf(references)).toContain("other.py:3:9");
    expect(dataOf(references)["count"]).toBe(3);
  });

  test.if(Bun.which("python3") !== null)("diagnostics text lists syntax errors and says no results for a clean file", async () => {
    const broken = write(project.root, "pkg/broken.py", "def (:\n");
    const context = makeContext(project.root);
    const found = await call(pool, "Lsp", { operation: "diagnostics", file: broken }, context);
    expect(textOf(found)).toMatch(/^1:\d+ error /);
    expect(textOf(await call(pool, "Lsp", { operation: "diagnostics", file: project.module }, context))).toContain("No results.");
  });

  test("workspace symbols search the project root", async () => {
    expect(textOf(await call(pool, "Lsp", { operation: "workspace_symbols", query: "widget", root: project.root }, makeContext(project.root)))).toContain("Widget");
  });

  test("invalid inputs are rejected: missing operation, unknown operation, missing file, bad line and timeout", async () => {
    const context = makeContext(project.root);
    const inputs: Record<string, unknown>[] = [{}, { operation: "rename", file: "x" }, { operation: "hover" }, { operation: "hover", file: "/nonexistent/a.py" }, { operation: "hover", file: "x", line: 0 }, { operation: "hover", file: "x", timeout_s: 500 }, { operation: "" }];
    for (const input of inputs) {
      const outcome = await call(pool, "Lsp", input, context);
      expect(outcome.error).toBeDefined();
    }
    expect((await call(pool, "Lsp", { operation: "hover", file: "/nonexistent/a.py" }, context)).error?.code).toBe("not_found");
    expect((await call(pool, "Lsp", { operation: "" }, context)).error?.code).toBe("invalid_argument");
  });
});

describe("tools through the fake server", () => {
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

  test("Lsp references and hover come from the server with analysis lsp and a server name", async () => {
    const context = makeContext(project.root);
    const references = await call(pool, "Lsp", { operation: "references", file: project.module, line: 1, column: 1 }, context);
    expect(textOf(references)).toContain("sample.py:1:5");
    expect(dataOf(references)["analysis"]).toBe("lsp");
    const hover = await call(pool, "Lsp", { operation: "hover", file: project.module }, context);
    expect([dataOf(hover)["analysis"], dataOf(hover)["server"] !== ""]).toEqual(["lsp", true]);
    expect(textOf(hover)).toContain("def x()");
  });

  test("the permission gate is asked once with exec side effects and a denial produces a warning", async () => {
    const permissions: { sideEffects: string; tool: string }[] = [];
    const context = makeContext(project.root, "deny", permissions);
    const outcome = await call(pool, "Lsp", { operation: "document_symbols", file: project.module }, context);
    expect(permissions.map((item) => [item.tool, item.sideEffects])).toEqual([["Lsp", "exec"]]);
    expect(textOf(outcome)).toContain("warning: Language server start not permitted");
    expect(dataOf(outcome)["analysis"]).toBe("ast");
    const asked = await call(pool, "Lsp", { operation: "document_symbols", file: project.module }, makeContext(project.root, "ask"));
    expect(dataOf(asked)["analysis"]).toBe("ast");
  });

  test("SearchCode prefers the server when a language is given, filters by kind and skips the server for regex", async () => {
    const context = makeContext(project.root);
    const viaServer = await call(pool, "SearchCode", { query: "emit", path: project.root, language: "python" }, context);
    expect(textOf(viaServer)).toContain("function emit");
    expect(dataOf(viaServer)["analysis"]).toBe("lsp");
    const kind = await call(pool, "SearchCode", { query: "Alpha", path: project.root, language: "python", kind: "class" }, context);
    expect(textOf(kind)).toContain("Alpha");
    expect(dataOf(kind)["analysis"]).toBe("index");
    const regex = await call(pool, "SearchCode", { query: "^Alpha", path: project.root, language: "python", match: "regex" }, context);
    expect(dataOf(regex)["analysis"]).toBe("index");
  });

  test("a server failure inside the operation keeps its local symbols under the lsp label as the prototype does", async () => {
    const context = makeContext(project.root);
    const restore = withEnv({ DANACO_TOOLS_LSP_WRITE_QUEUE_LIMIT: "0" });
    try {
      const outcome = await call(pool, "SearchCode", { query: "Alpha", path: project.root, language: "python" }, context);
      expect(dataOf(outcome)["analysis"]).toBe("lsp");
      expect((dataOf(outcome)["symbols"] as { name: string }[]).map((item) => item.name)).toContain("Alpha");
    } finally {
      restore();
    }
  });
});

describe("protected files in server results", () => {
  let project: Project;
  let pool: Pool;
  let secret: string;
  let restore: () => void;
  const SECRET = "SECRET-XYZ-123";
  beforeEach(() => {
    project = makeProject();
    secret = write(project.root, "restricted/keys.py", "def api_password():\n    return '" + SECRET + "'\n");
    restore = withEnv({ DANACO_TOOLS_FILES_PATHS_PROTECTED: path.join(project.root, "restricted") });
    const options = path.join(project.session, "options.json");
    fs.writeFileSync(options, JSON.stringify({ foreign_uri: pathToUri(secret) }));
    pool = fakePool({ command: [...FAKE_COMMAND, options] });
  });
  afterEach(async () => {
    await pool.shutdown();
    restore();
    project.cleanup();
  });

  const operation = (name: string, extra: Record<string, unknown> = {}) => call(pool, "Lsp", { operation: name, file: project.module, root: project.root, ...extra }, makeContext(project.root));

  test("definition and references hide positions from protected files", async () => {
    for (const name of ["definition", "references"]) {
      const outcome = await operation(name, { line: 11 });
      expect(outcome.error).toBeUndefined();
      expect(textOf(outcome)).not.toContain(SECRET);
      expect(textOf(outcome)).not.toContain("api_password");
      expect(textOf(outcome)).not.toContain("restricted");
    }
    expect(textOf(await operation("references", { line: 11 }))).toContain("sample.py");
  });

  test("hover is empty when the definition is protected and works otherwise", async () => {
    const protectedHover = await operation("hover", { line: 11 });
    expect(textOf(protectedHover)).not.toContain("def x()");
    expect(textOf(protectedHover)).toContain("No hover information.");
    expect(textOf(await operation("hover", { line: 3 }))).toContain("def x()");
  });

  test("workspace symbols hide symbols from protected files", async () => {
    await operation("document_symbols");
    const outcome = await call(pool, "Lsp", { operation: "workspace_symbols", query: "password", file: project.module, root: project.root }, makeContext(project.root));
    expect(textOf(outcome)).not.toContain("restricted");
    expect(textOf(outcome)).not.toContain("password_foreign");
    expect(textOf(outcome)).toContain("password");
  });
});
