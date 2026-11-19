// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia NotebookEdit: odczyt, eksport, operacje na komórkach, wsady, identyfikatory,
// styl zapisu, świeżość, dry_run, kopie i walidacja (przypadki 127–143).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readFilesSettings } from "../../../src/tools/files/settings.ts";
import { ReadRegistry } from "../../../src/tools/files/state.ts";
import { DANACO_META } from "../../../src/tools/files/marking.ts";
import { Fixture, haveProgram, notebookDocument } from "./helpers.ts";

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
});
afterEach(() => {
  fixture.dispose();
});

const SHORT_HASH = "[0-9a-f]{8}";

/** Rejestruje odczyt pliku. */
function markRead(path: string): void {
  const raw = readFileSync(path);
  new ReadRegistry(readFilesSettings(fixture.env), "sess-files", () => fixture.clock.now(), fixture.env).recordRead(path, createHash("sha256").update(raw).digest("hex"), statSync(path).mtimeMs / 1000, raw.length, false);
}

/** Zapisuje notatnik testowy. */
function notebook(name = "n.ipynb", minor = 5, read = true): string {
  const path = fixture.put(name, JSON.stringify(notebookDocument(minor), null, 1) + "\n");
  if (read) markRead(path);
  return path;
}

/** Wczytuje notatnik z dysku. */
function loaded(path: string): { cells: Record<string, unknown>[]; metadata: Record<string, unknown> } {
  return JSON.parse(readFileSync(path, "utf-8")) as { cells: Record<string, unknown>[]; metadata: Record<string, unknown> };
}

/** Wywołanie NotebookEdit. */
async function run(path: string, action: string, fields: Record<string, unknown> = {}) {
  return fixture.call("NotebookEdit", { file_path: path, action, ...fields });
}

/** Błąd NotebookEdit (kod, komunikat, podpowiedź). */
async function fail(path: string, action: string, fields: Record<string, unknown> = {}) {
  return fixture.error("NotebookEdit", { file_path: path, action, ...fields });
}

describe("NotebookEdit read and export", () => {
  test("read summarises outputs, replaces images with markers, registers the read and renders cards", async () => {
    const path = notebook("n.ipynb", 5, false);
    const result = await run(path, "read");
    const text = result.text ?? "";
    expect(text).toContain("[0] markdown m1");
    expect(text).toContain("[1] code c1 exec=3");
    expect(text).toContain("  out: stream stdout 1L");
    expect(text).toMatch(/out: display_data \[image\/png 3 KB\], text\/plain 1L/);
    expect(text).not.toContain("AAAA");
    expect(result.view.root.kind).toBe("cards");
    expect(new ReadRegistry(readFilesSettings(fixture.env), "sess-files", () => 0, fixture.env).getRead(path)?.sha256).toBe(createHash("sha256").update(readFileSync(path)).digest("hex"));
    expect((await run(path, "read", { outputs: "none" })).text).not.toContain("out:");
    expect((await run(path, "read", { outputs: "full" })).text).toContain("[image/png 3 KB]");
    expect((await run(path, "read", { outputs: "text" })).text).toContain("  out> result");
    expect(((await run(path, "read")).data as Record<string, unknown>)["items"]).toHaveLength(3);
    const tag = ((await run(path, "read")).data as Record<string, unknown>)["etag"];
    expect((await run(path, "read", { unchanged_since: tag })).text).toBe("= " + tag);
  });

  test("outline, find, index_range, cell_ids and source_max_chars narrow the read and export yields py or md", async () => {
    const path = notebook();
    expect((await run(path, "read", { view: "outline" })).text!.split("\n")[1]).toBe("[1] code c1 exec=3 print('x') (2L, 2 out)");
    expect((await run(path, "read", { find: "y = 2", outputs: "none" })).text).toBe("[2] code c2\n  y = 2");
    expect((await run(path, "read", { find: "no such text" })).text).toBe("0");
    expect((await run(path, "read", { index_range: [2, 2], outputs: "none" })).text!.startsWith("[2] code c2")).toBe(true);
    expect((await run(path, "read", { cell_ids: ["m1"] })).text!.startsWith("[0] markdown m1")).toBe(true);
    expect((await run(path, "read", { source_max_chars: 3, index_range: [1, 1], outputs: "none" })).text).toContain("…[+");
    await run(path, "replace", { cell_id: "c2", source: "a = 1\n\nb = 2" });
    expect((await run(path, "read", { cell_ids: ["c2"], outputs: "none" })).text).toBe("[2] code c2\n  a = 1\n\n  b = 2");
    const py = (await run(path, "export", { export_format: "py" })).text ?? "";
    expect(py).toContain("# %% [markdown] 0\n# # Title");
    expect(py).toContain("# %% [code] 1\nprint('x')");
    const md = (await run(path, "export", { export_format: "md" })).text ?? "";
    expect(md).toContain("```python\nprint('x')\n1 + 1\n```");
    expect(((await run(path, "export")).data as Record<string, unknown>)["count"]).toBe(3);
  });

  test("a read result longer than the limit links the notebook and a missing file is not_found", async () => {
    const path = notebook();
    await run(path, "replace", { cell_id: "c2", source: "x = 1\n".repeat(400) });
    fixture.setEnv("DANACO_TOOLS_FILES_RESULT_MAX_CHARS", "600");
    const result = await run(path, "read", { source_max_chars: 0, outputs: "none" });
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path, description: "notebook" }]);
    expect((await fail(join(fixture.work, "none.ipynb"), "read")).code).toBe("not_found");
  });
});

describe("NotebookEdit mutations", () => {
  test("replace clears outputs, keeps metadata and format, converts cell type and adds danaco metadata", async () => {
    const path = notebook();
    const result = await run(path, "replace", { cell_id: "c1", source: "z = 5" });
    expect(result.text).toMatch(new RegExp("^OK replace " + SHORT_HASH + "$"));
    const document = loaded(path);
    const cell = document.cells[1]!;
    expect([cell["source"], cell["outputs"], cell["execution_count"], cell["metadata"]]).toEqual([["z = 5"], [], null, { collapsed: true }]);
    expect(readFileSync(path, "utf-8")).toBe(JSON.stringify(document, null, 1) + "\n");
    expect(document.metadata["danaco"]).toEqual(DANACO_META);
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path, description: "saved: 3 cells" }]);
    expect(fixture.permissionRequests).toEqual(["NotebookEdit:" + path]);
    await run(path, "replace", { index: 1, cell_type: "markdown" });
    expect(loaded(path).cells[1]).not.toHaveProperty("outputs");
    expect(fixture.emitted.filter((view) => view.root.title === "change").length).toBe(2);
  });

  test("insert, move, copy, delete, clear_outputs and normalize change cells as specified", async () => {
    const path = notebook();
    await run(path, "insert", { cell_id: "m1", cell_type: "markdown", source: "new description" });
    let document = loaded(path);
    expect(document.cells.map((c) => c["cell_type"])).toEqual(["markdown", "markdown", "code", "code"]);
    const newId = document.cells[1]!["id"] as string;
    expect(newId).toMatch(/^[0-9a-f]{8}$/);
    await run(path, "insert", { index: 0, source: "# start" });
    expect(loaded(path).cells[0]!["source"]).toEqual(["# start"]);
    await run(path, "move", { cell_id: newId, new_index: 4 });
    expect(loaded(path).cells[4]!["id"]).toBe(newId);
    await run(path, "copy", { cell_id: "c2" });
    const ids = loaded(path).cells.map((c) => c["id"]);
    expect(new Set(ids).size).toBe(6);
    await run(path, "delete", { cell_id: "c2" });
    expect(loaded(path).cells.map((c) => c["id"])).not.toContain("c2");
    await run(path, "clear_outputs", { cell_id: "c1" });
    document = loaded(path);
    const code = document.cells.find((c) => c["id"] === "c1")!;
    expect([code["outputs"], code["execution_count"]]).toEqual([[], null]);
    const second = notebook("m.ipynb");
    const normalized = await run(second, "normalize");
    expect((normalized.data as Record<string, unknown>)["changed_cells"]).toEqual([1]);
    document = loaded(second);
    expect(document.cells[1]!["metadata"]).toEqual({});
    expect(document.metadata).not.toHaveProperty("widgets");
  });

  test("ops run transactionally: a failing operation writes nothing and a valid list writes once", async () => {
    const path = notebook();
    const before = readFileSync(path);
    expect((await fail(path, "ops", { ops: [{ action: "delete", cell_id: "c2" }, { action: "replace", cell_id: "none", source: "x" }] })).code).toBe("invalid_argument");
    expect(Buffer.compare(readFileSync(path), before)).toBe(0);
    const ok = await run(path, "ops", { ops: [{ action: "delete", cell_id: "c2" }, { action: "replace", cell_id: "m1", source: "new" }, { action: "insert", cell_id: "m1", source: "after" }] });
    expect(ok.text).toMatch(new RegExp("^OK 3ops " + SHORT_HASH + "$"));
    expect(loaded(path).cells.map((c) => c["source"])).toEqual([["new"], ["after"], ["print('x')\n", "1 + 1"]]);
    expect((await fail(path, "ops", { ops: [{ action: "export" }] })).code).toBe("invalid_argument");
    expect((await fail(path, "ops", { ops: [] })).code).toBe("invalid_argument");
    expect((await fail(path, "ops", { ops: [{ action: "delete", bogus: 1 }] })).code).toBe("invalid_argument");
  });

  test("a mutation requires a read in the session, detects changes and accepts expect_sha256", async () => {
    const path = notebook("n.ipynb", 5, false);
    expect((await fail(path, "delete", { cell_id: "c2" })).code).toBe("stale");
    await run(path, "read");
    const document = loaded(path);
    document.metadata["change"] = 1;
    writeFileSync(path, JSON.stringify(document, null, 1) + "\n");
    expect((await fail(path, "delete", { cell_id: "c2" })).code).toBe("stale");
    expect((await run(path, "delete", { cell_id: "c2", expect_sha256: createHash("sha256").update(readFileSync(path)).digest("hex") })).text).toMatch(/^OK delete/);
  });

  test("invalid notebooks and invalid operations are refused with invalid_argument", async () => {
    const broken = fixture.put("b.ipynb", JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [{ cell_type: "code", source: "x", metadata: {} }] }));
    markRead(broken);
    expect((await fail(broken, "read")).message).toContain("outputs");
    expect((await fail(fixture.put("c.ipynb", "not json"), "read")).code).toBe("invalid_argument");
    expect((await fail(fixture.put("d.ipynb", JSON.stringify({ nbformat: 3, metadata: {}, worksheets: [] })), "read")).message).toContain("nbformat 4");
    const path = notebook();
    for (const fields of [{ action: "replace", cell_id: "c1" }, { action: "delete", index: 9 }, { action: "move", cell_id: "c1" }, { action: "insert", cell_id: "c1", index: 1 }, { action: "clear_outputs", cell_id: "m1" }, { action: "replace", cell_id: "c1", index: 2, source: "x" }, { action: "delete", cell_id: "bad id!" }, { action: "" }])
      expect((await fixture.error("NotebookEdit", { file_path: path, ...fields })).code).toBe("invalid_argument");
    fixture.put(".ssh/n.ipynb", "{}");
    for (const action of ["read", "normalize", "export"]) expect((await fail(join(fixture.work, ".ssh", "n.ipynb"), action)).code).toBe("protected_path");
  });

  test("BOM and CRLF are preserved, old notebooks keep no ids and missing or duplicate ids are assigned with a warning", async () => {
    const path = notebook();
    const raw = readFileSync(path);
    writeFileSync(path, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(raw.toString("utf-8").replace(/\n/g, "\r\n"))]));
    markRead(path);
    await run(path, "delete", { cell_id: "c2" });
    const saved = readFileSync(path);
    expect(saved.subarray(0, 5).toString("latin1")).toBe("\xef\xbb\xbf{\r");
    expect(JSON.parse(saved.subarray(3).toString("utf-8")).cells).toHaveLength(2);
    const old = notebook("old.ipynb", 4);
    await run(old, "insert", { index: 1, source: "new" });
    expect(loaded(old).cells.every((cell) => !("id" in cell))).toBe(true);
    const withoutIds = notebook("ids.ipynb", 5, false);
    const document = loaded(withoutIds);
    for (const cell of document.cells) delete cell["id"];
    writeFileSync(withoutIds, JSON.stringify(document, null, 1) + "\n");
    markRead(withoutIds);
    const original = readFileSync(withoutIds);
    const result = await run(withoutIds, "insert", { index: 3, source: "new" });
    expect(result.text).toContain("warn: assigned cell ids: 3");
    expect((result.data as Record<string, unknown>)["ids_assigned"]).toBe(3);
    const after = loaded(withoutIds);
    expect(new Set(after.cells.map((c) => c["id"])).size).toBe(4);
    expect(Object.keys(after.cells[1]!)).toEqual(["cell_type", "execution_count", "id", "metadata", "outputs", "source"]);
    for (const cell of after.cells) delete cell["id"];
    after.cells.pop();
    delete after.metadata["danaco"];
    expect(Buffer.compare(Buffer.from(JSON.stringify(after, null, 1) + "\n"), original)).toBe(0);
    const duplicate = loaded(withoutIds);
    duplicate.cells[1]!["id"] = "bad id!";
    duplicate.cells[2]!["id"] = duplicate.cells[0]!["id"];
    writeFileSync(withoutIds, JSON.stringify(duplicate, null, 1) + "\n");
    markRead(withoutIds);
    expect((await run(withoutIds, "normalize")).text).toContain("warn: assigned cell ids: 2");
    const readWarning = await run(notebook("w.ipynb", 5, false), "read");
    expect(readWarning.text).not.toContain("warn");
  });

  test("dry_run previews without writing, syntax_check warns for invalid Python, backup adds a copy and size limit applies", async () => {
    const path = notebook();
    const before = readFileSync(path);
    const result = await run(path, "replace", { cell_id: "c2", source: "def (:\n    %magic\n", dry_run: true, syntax_check: true });
    expect(result.text).toMatch(new RegExp("^DRY replace " + SHORT_HASH));
    if (haveProgram("python3")) expect(result.text).toContain("warn: cell 2: line 1");
    expect((result.data as Record<string, unknown>)["changed_cells"]).toEqual([2]);
    expect(Buffer.compare(readFileSync(path), before)).toBe(0);
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path, description: "preview (dry_run)" }]);
    expect(fixture.emitted.filter((view) => view.root.title === "change")).toHaveLength(0);
    const magic = await run(path, "replace", { cell_id: "c2", source: "%matplotlib inline\n!ls\nx = 1\n", syntax_check: true });
    expect(magic.text).not.toContain("warn");
    const backups = join(fixture.root, "backups");
    fixture.setEnv("DANACO_TOOLS_FILES_BACKUP_DIR", backups);
    const copied = await run(path, "delete", { cell_id: "c2", backup: true });
    expect(((copied.data as Record<string, unknown>)["links"] as { description: string }[]).map((link) => link.description)).toEqual(["saved: 2 cells", "copy"]);
    expect(readdirSync(backups)).toHaveLength(1);
    fixture.setEnv("DANACO_TOOLS_FILES_MAX_BYTES", "10");
    expect((await fail(path, "read")).code).toBe("too_large");
  });
});
