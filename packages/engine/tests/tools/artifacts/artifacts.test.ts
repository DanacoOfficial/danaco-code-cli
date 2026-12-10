// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/artifacts/artifacts.test.ts
// Responsibility:   Testy narzędzi artefaktów: publikacja i wersje, baza dokumentów, komentarze, sprawdzenie, REPL i kontekst widżetu.
// Dependencies:     bun:test; moduły artifacts, toolctx.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArtifactStore, artifactTools } from "@danaco-code-cli/engine/tools/artifacts/index.ts";
import type { ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { toolContext } from "../toolctx.ts";

let work = "";
let tools: Map<string, ToolDefinition>;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "danaco-artifacts-"));
  tools = new Map(artifactTools({ root: () => join(work, "artifacts") }).map((tool) => [tool.name, tool]));
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

async function call(name: string, input: Record<string, unknown>) {
  const tool = tools.get(name);
  if (tool === undefined) throw new Error("no tool " + name);
  return tool.run(input, toolContext({ behavior: "allow" }, { cwd: work, session: { dir: join(work, "session"), id: "s1" } }));
}

async function fails(name: string, input: Record<string, unknown>): Promise<string> {
  try {
    await call(name, input);
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
  return "";
}

describe("Artifact", () => {
  test("publishes, versions, edits and reads", async () => {
    const published = await call("Artifact", { action: "publish", title: "Raport", type: "html", data: "<div>a</div>" });
    const id = (published.data as { id: string }).id;
    expect(await fails("Artifact", { action: "publish", title: "raport", type: "html", data: "<div>b</div>" })).toContain("already exists");
    await call("Artifact", { action: "publish", url: id, type: "html", data: "<div>b</div>" });
    await call("Artifact", { action: "publish", url: id, edits: [{ old_str: "b", new_str: "c" }] });
    expect((await call("Artifact", { action: "read", url: id })).text).toBe("<div>c</div>");
    expect((await call("Artifact", { action: "read", url: id, version: 1 })).text).toBe("<div>a</div>");
    expect(await fails("Artifact", { action: "publish", url: id, edits: [{ old_str: "zzz", new_str: "x" }] })).toContain("not found");
    expect((await call("Artifact", { action: "list" })).text).toContain("v3");
  });

  test("publishes a file and pins", async () => {
    writeFileSync(join(work, "note.md"), "# Notatka");
    const published = await call("Artifact", { action: "publish", file_path: "note.md" });
    const id = (published.data as { id: string }).id;
    expect((published.data as { type: string }).type).toBe("md");
    await call("Artifact", { action: "pin", url: id });
    expect((await call("Artifact", { action: "status", url: id })).text).toContain("przypięty");
    expect((await call("Artifact", { action: "list_types" })).text).toContain("svg");
  });
});

describe("document database", () => {
  async function newArtifact(): Promise<string> {
    return ((await call("Artifact", { action: "publish", title: "Baza", type: "html", data: "<p>x</p>" })).data as { id: string }).id;
  }

  test("sets, updates, queries and deletes", async () => {
    const url = await newArtifact();
    await call("ArtifactData", { action: "batch", url, writes: [{ op: "set", collection: "zadania", doc_id: "a", data: { n: 2, status: "open" } }, { op: "set", collection: "zadania", doc_id: "b", data: { n: 1, status: "done" } }] });
    await call("ArtifactData", { action: "update", url, collection: "zadania", doc_id: "a", data: { status: "done" } });
    const query = await call("ArtifactData", { action: "query", url, collection: "zadania", query: { where: [["status", "==", "done"]], order_by: { field: "n" } } });
    expect((query.data as { docs: { id: string }[] }).docs.map((doc) => doc.id)).toEqual(["b", "a"]);
    const page = await call("ArtifactData", { action: "query", url, collection: "zadania", query: { limit: 1 } });
    expect((page.data as { next_cursor?: string }).next_cursor).toBe("o:1");
    await call("ArtifactData", { action: "delete", url, collection: "zadania", doc_id: "a" });
    expect((await call("ArtifactData", { action: "list", url })).text).toContain("zadania");
    expect(await fails("ArtifactData", { action: "get", url, collection: "zadania", doc_id: "zz" })).toBe("");
  });

  test("enforces versions, levels and atomic batches", async () => {
    const url = await newArtifact();
    await call("Artifact", { action: "write_db", url, db_op: "set", collection: "c", doc_id: "d", data: { x: 1 } });
    expect(await fails("ArtifactData", { action: "batch", url, writes: [{ op: "set", collection: "c", doc_id: "d", data: { x: 2 }, version: 5 }] })).toContain("version");
    expect(await fails("ArtifactData", { action: "set", url, collection: "c", doc_id: "e", data: { x: 1 }, as_level: "view" })).toContain("view");
    expect(await fails("ArtifactData", { action: "set", url, collection: "_sys", doc_id: "e", data: { x: 1 }, as_level: "interact" })).toContain("admin");
    expect(await fails("ArtifactData", { action: "batch", url, writes: [{ op: "set", collection: "c", doc_id: "new", data: { x: 1 } }, { op: "update", collection: "c", doc_id: "ghost", data: { x: 1 } }] })).toContain("does not exist");
    const read = await call("Artifact", { action: "read_db", url, collection: "c", doc_id: "new" });
    expect((read.data as { docs: unknown[] }).docs).toHaveLength(0);
    expect(await fails("Artifact", { action: "read_db", url, db_op: "set", collection: "c", doc_id: "d", data: {} })).toContain("write_db");
  });
});

describe("ArtifactComments and ArtifactCheck", () => {
  test("reads, replies, rejects duplicates and resolves", async () => {
    const id = ((await call("Artifact", { action: "publish", title: "K", type: "html", data: "<p>x</p>" })).data as { id: string }).id;
    const store = new ArtifactStore(join(work, "artifacts"));
    store.addComment(id, { author: "viewer", text: "Popraw tabelę", anchor: "tabela" });
    const read = await call("ArtifactComments", { action: "read", url: id });
    expect(read.text).toContain("Popraw tabelę");
    expect((read.data as { cursor: string }).cursor).toBe("1");
    await call("ArtifactComments", { action: "reply", url: id, thread_id: "th-1", text: "Poprawiono." });
    expect(await fails("ArtifactComments", { action: "reply", url: id, thread_id: "th-1", text: "Poprawiono." })).toContain("already sent");
    await call("ArtifactComments", { action: "reply", url: id, thread_id: "th-1", text: "Poprawiono.", acknowledge_duplicate: true });
    expect((await call("ArtifactComments", { action: "read", url: id, cursor: "3" })).text).toBe("Brak nowych komentarzy.");
    await call("ArtifactComments", { action: "resolve", url: id, thread_id: "th-1" });
    expect(store.comments(id).threads[0]?.status).toBe("resolved");
    await call("ArtifactComments", { action: "watch", url: id, on: true });
    expect(store.resolve(id).watched).toBe(true);
  });

  test("verify reports broken content", async () => {
    const id = ((await call("Artifact", { action: "publish", title: "J", type: "json", data: "{\"a\":1}" })).data as { id: string }).id;
    expect((await call("ArtifactCheck", { action: "verify" })).text).toContain("ok");
    await call("Artifact", { action: "publish", url: id, type: "json", data: "{oops" });
    const bad = await call("ArtifactCheck", { action: "verify", url: id });
    expect((bad.data as { ok: boolean }).ok).toBe(false);
  });
});

describe("AppifactRepl and ReadWidgetContext", () => {
  test("runs code against the database and returns the value", async () => {
    const id = ((await call("Artifact", { action: "publish", title: "R", type: "html", data: "<p>x</p>" })).data as { id: string }).id;
    const result = await call("AppifactRepl", {
      artifact: id,
      code: "const db = claude.use('db'); await db.set({collection:'k', doc_id:'1', data:{v:41}}); const got = await db.get({collection:'k', doc_id:'1'}); console.log('log'); return got.docs[0].data.v + 1;",
    });
    expect((result.data as { value: number }).value).toBe(42);
    expect(result.text).toContain("log");
    expect(await fails("AppifactRepl", { artifact: id, code: "throw new Error('boom')" })).toContain("boom");
    expect(await fails("AppifactRepl", { artifact: id, code: "return await claude.use('db').set({collection:'k', doc_id:'2', data:{}, as_level:'view'})" })).toContain("view");
  }, 30000);

  test("reads widget context", async () => {
    expect((await call("ReadWidgetContext", {})).text).toContain("Brak kontekstu");
    new ArtifactStore(join(work, "artifacts")).setWidgetContext("tabela", { selected: [1, 2] });
    const found = await call("ReadWidgetContext", { widget: "tabela" });
    expect(found.text).toContain("selected");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
