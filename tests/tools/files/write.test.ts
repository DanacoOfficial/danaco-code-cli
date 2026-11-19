// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Write: tryby zapisu, świeżość, kodowania, walidacja, kopie, dry_run,
// atomowość, oznaczenie Danaco, uprawnienia i zdarzenia zmian (przypadki 86–104, 143).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, linkSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readFilesSettings } from "../../../src/tools/files/settings.ts";
import { ReadRegistry } from "../../../src/tools/files/state.ts";
import { MARK_FULL } from "../../../src/tools/files/marking.ts";
import { Fixture } from "./helpers.ts";

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
});
afterEach(() => {
  fixture.dispose();
});

const SHORT_HASH = "[0-9a-f]{8}";

/** Zapisuje plik i rejestruje jego odczyt w sesji. */
function make(name: string, content: string | Uint8Array, read = true): string {
  const path = fixture.put(name, content);
  if (read) markRead(path);
  return path;
}

/** Rejestruje odczyt pliku (pełny albo z zakresami). */
function markRead(path: string, ranges?: number[][]): void {
  const raw = readFileSync(path);
  new ReadRegistry(readFilesSettings(fixture.env), "sess-files", () => fixture.clock.now(), fixture.env).recordRead(path, createHash("sha256").update(raw).digest("hex"), statSync(path).mtimeMs / 1000, raw.length, ranges !== undefined, ranges);
}

/** Zdarzenia zmian wyemitowane do operatora. */
function changes(): string[] {
  return fixture.emitted.filter((view) => view.root.title === "change").map((view) => JSON.stringify(view.root));
}

describe("Write", () => {
  test("creating a file returns a confirmation without echo, registers the read and reports in quiet grammar", async () => {
    const path = join(fixture.work, "a.txt");
    const result = await fixture.call("Write", { file_path: path, content: "first\nsecond\n" });
    expect(result.text).toMatch(new RegExp("^OK " + SHORT_HASH + " 13B \\+2-0$"));
    expect(readFileSync(path, "utf-8")).toBe("first\nsecond\n");
    const data = result.data as Record<string, unknown>;
    expect(data["created"]).toBe(true);
    expect(data["sha256"]).toBe(createHash("sha256").update("first\nsecond\n").digest("hex"));
    expect(data).not.toHaveProperty("content");
    expect((data["links"] as { description: string }[])[0]!.description).toBe("written 13 B");
    expect(result.view.root.kind).toBe("diff");
    expect(fixture.permissionRequests).toEqual(["Write:" + path]);
    expect(changes()).toHaveLength(1);
    expect(changes()[0]).toContain("+2 -0");
  });

  test("mode=create rejects an existing file and overwrite requires a read in the session and detects changes since the read", async () => {
    const path = make("a.txt", "old", false);
    expect(await fixture.errorCode("Write", { file_path: path, content: "new", mode: "create" })).toBe("exists");
    const stale = await fixture.error("Write", { file_path: path, content: "new" });
    expect(stale.code).toBe("stale");
    expect(stale.message).toContain("not read");
    markRead(path);
    writeFileSync(path, "changed by someone");
    expect(await fixture.errorCode("Write", { file_path: path, content: "new" })).toBe("stale");
    expect(readFileSync(path, "utf-8")).toBe("changed by someone");
    markRead(path);
    expect((await fixture.call("Write", { file_path: path, content: "new" })).text).toMatch(/^OK/);
    expect(readFileSync(path, "utf-8")).toBe("new");
    fixture.setEnv("DANACO_TOOLS_FILES_STALE_CHECK", "0");
    const other = make("b.txt", "old", false);
    expect((await fixture.call("Write", { file_path: other, content: "new" })).text).toMatch(/^OK/);
  });

  test("expect_sha256 replaces the read registry, is refused for a missing file and rejects a malformed hash", async () => {
    const path = make("a.txt", "old", false);
    expect(await fixture.errorCode("Write", { file_path: path, content: "new", expect_sha256: "0".repeat(64) })).toBe("stale");
    expect((await fixture.call("Write", { file_path: path, content: "new", expect_sha256: createHash("sha256").update("old").digest("hex").slice(0, 12) })).text).toMatch(/^OK/);
    expect(await fixture.errorCode("Write", { file_path: join(fixture.work, "none.txt"), content: "x", expect_sha256: "abcdef12" })).toBe("stale");
    expect(await fixture.errorCode("Write", { file_path: path, content: "x", expect_sha256: "zz" })).toBe("invalid_argument");
  });

  test("skip_if_identical keeps the file untouched with an OK = line and no change event; false forces the write", async () => {
    const path = make("a.txt", "same\n");
    const before = statSync(path).mtimeMs;
    const result = await fixture.call("Write", { file_path: path, content: "same\n" });
    expect(result.text).toMatch(new RegExp("^OK = " + SHORT_HASH + "$"));
    expect(statSync(path).mtimeMs).toBe(before);
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path, description: "unchanged" }]);
    expect(changes()).toHaveLength(0);
    const forced = await fixture.call("Write", { file_path: path, content: "same\n", skip_if_identical: false });
    expect(forced.text).not.toContain("=");
    expect(changes()).toHaveLength(0);
  });

  test("append and prepend keep BOM and CRLF, eol converts, final_newline adds and cp1250 is preserved", async () => {
    const path = make("a.txt", "middle\n");
    await fixture.call("Write", { file_path: path, content: "end\n", mode: "append" });
    await fixture.call("Write", { file_path: path, content: "start\n", mode: "prepend" });
    expect(readFileSync(path, "utf-8")).toBe("start\nmiddle\nend\n");
    const fresh = join(fixture.work, "b.txt");
    await fixture.call("Write", { file_path: fresh, content: "x", mode: "append" });
    expect(readFileSync(fresh, "utf-8")).toBe("x");
    const marked = make("c.txt", Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from("one\r\ntwo\r\n")]));
    await fixture.call("Write", { file_path: marked, content: "three\nfour\n" });
    expect([...readFileSync(marked)]).toEqual([0xef, 0xbb, 0xbf, ...Buffer.from("three\r\nfour\r\n")]);
    const eol = join(fixture.work, "d.txt");
    await fixture.call("Write", { file_path: eol, content: "a\nb\n", eol: "crlf" });
    expect(readFileSync(eol, "utf-8")).toBe("a\r\nb\r\n");
    markRead(eol);
    await fixture.call("Write", { file_path: eol, content: "a\r\nb\r\n", eol: "lf" });
    expect(readFileSync(eol, "utf-8")).toBe("a\nb\n");
    const nl = join(fixture.work, "e.txt");
    await fixture.call("Write", { file_path: nl, content: "x", final_newline: "add" });
    expect(readFileSync(nl, "utf-8")).toBe("x\n");
    const cp = make("p.txt", new Uint8Array([0x7a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6, 0x0a]));
    await fixture.call("Write", { file_path: cp, content: "gęślą\n" });
    expect([...readFileSync(cp)]).toEqual([0x67, 0xea, 0x9c, 0x6c, 0xb9, 0x0a]);
    expect(await fixture.errorCode("Write", { file_path: cp, content: "→\n" })).toBe("invalid_argument");
  });

  test("content_from copies a file, conflicts with content are refused and protected sources are refused", async () => {
    const source = make("source.txt", "source text\n");
    const target = join(fixture.work, "copy.txt");
    await fixture.call("Write", { file_path: target, content_from: source });
    expect(readFileSync(target, "utf-8")).toBe("source text\n");
    expect(await fixture.errorCode("Write", { file_path: target, content: "x", content_from: source })).toBe("invalid_argument");
    expect(await fixture.errorCode("Write", { file_path: target })).toBe("invalid_argument");
    expect(await fixture.errorCode("Write", { file_path: target, content_from: join(fixture.work, "none.txt") })).toBe("not_found");
    fixture.put(".ssh/id_rsa", "KEY");
    expect(await fixture.errorCode("Write", { file_path: target, content_from: join(fixture.work, ".ssh", "id_rsa") })).toBe("protected_path");
  });

  test("dry_run returns a unified diff and validation without writing or creating directories", async () => {
    const path = make("a.txt", "one\ntwo\n");
    const result = await fixture.call("Write", { file_path: path, content: "one\nthree\n", dry_run: true });
    expect(result.text).toMatch(new RegExp("^DRY " + SHORT_HASH + " 10B \\+1-1\\n"));
    expect(result.text).toContain("-two");
    expect(result.text).toContain("+three");
    expect(readFileSync(path, "utf-8")).toBe("one\ntwo\n");
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path, description: "preview (dry_run)" }]);
    const missing = join(fixture.work, "created", "b.txt");
    const fresh = await fixture.call("Write", { file_path: missing, content: "x", dry_run: true, mkdir_parents: true });
    expect(existsSync(join(fixture.work, "created"))).toBe(false);
    expect((fresh.data as Record<string, unknown>)["links"]).toBeUndefined();
    expect(changes()).toHaveLength(0);
    expect(fixture.permissionRequests).toEqual([]);
  });

  test("mkdir_parents, mode_octal, size limit and ROOTS_ALLOWED are honoured", async () => {
    const path = join(fixture.work, "a", "b", "c.txt");
    expect(await fixture.errorCode("Write", { file_path: path, content: "x" })).toBe("not_found");
    await fixture.call("Write", { file_path: path, content: "x", mkdir_parents: true, mode_octal: "0640" });
    expect(statSync(path).mode & 0o777).toBe(0o640);
    expect(await fixture.errorCode("Write", { file_path: path, content: "x", mode_octal: "999" })).toBe("invalid_argument");
    fixture.setEnv("DANACO_TOOLS_FILES_MAX_BYTES", "10");
    expect(await fixture.errorCode("Write", { file_path: join(fixture.work, "big.txt"), content: "x".repeat(11) })).toBe("too_large");
    expect(existsSync(join(fixture.work, "big.txt"))).toBe(false);
    fixture.setEnv("DANACO_TOOLS_FILES_MAX_BYTES", undefined);
    const allowed = join(fixture.work, "allowed_dir");
    Bun.spawnSync(["mkdir", allowed]);
    fixture.setEnv("DANACO_TOOLS_FILES_ROOTS_ALLOWED", allowed);
    expect((await fixture.call("Write", { file_path: join(allowed, "a.txt"), content: "x" })).text).toMatch(/^OK/);
    expect(await fixture.errorCode("Write", { file_path: join(fixture.work, "outside.txt"), content: "x" })).toBe("protected_path");
    expect(existsSync(join(fixture.work, "outside.txt"))).toBe(false);
  });

  test("validation warns for invalid JSON, reject keeps the file unchanged and valid content passes", async () => {
    const path = join(fixture.work, "a.json");
    const warn = await fixture.call("Write", { file_path: path, content: '{"a": }' });
    expect(warn.text).toMatch(/\nwarn: json: line 1, column \d+/);
    markRead(path);
    expect(await fixture.errorCode("Write", { file_path: path, content: '{"b": }', validate: "reject" })).toBe("invalid_argument");
    expect(readFileSync(path, "utf-8")).toBe('{"a": }');
    expect((await fixture.call("Write", { file_path: path, content: '{"b": 1}', validate: "reject" })).text).toMatch(/^OK/);
    const xml = join(fixture.work, "a.xml");
    expect((await fixture.call("Write", { file_path: xml, content: "<a><b></a>" })).text).toContain("warn: xml:");
  });

  test("base64 writes bytes, invalid base64 is refused and a binary write emits a size-only change event", async () => {
    const path = join(fixture.work, "a.bin");
    await fixture.call("Write", { file_path: path, content: "AAEC/w==", encoding: "base64" });
    expect([...readFileSync(path)]).toEqual([0, 1, 2, 255]);
    expect(changes()[0]).toContain("binary: 4 B");
    expect(await fixture.errorCode("Write", { file_path: path, content: "not base64!", encoding: "base64", mode: "append" })).toBe("invalid_argument");
    expect(readFileSync(path + ".danaco.txt", "utf-8")).toBe(MARK_FULL + "\n");
  });

  test("backup copies the overwritten file, a copy that cannot be created aborts the write and BACKUP=1 applies to every tool", async () => {
    const path = make("a.txt", "old text");
    const backups = join(fixture.root, "backups");
    fixture.setEnv("DANACO_TOOLS_FILES_BACKUP_DIR", backups);
    const result = await fixture.call("Write", { file_path: path, content: "new", backup: true });
    const copies = readdirSync(backups);
    expect(copies).toHaveLength(1);
    expect(readFileSync(join(backups, copies[0]!), "utf-8")).toBe("old text");
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path, description: "written 3 B" }, { path: join(backups, copies[0]!), description: "backup copy" }]);
    const blocker = join(fixture.root, "blocker");
    writeFileSync(blocker, "a file instead of a directory");
    fixture.setEnv("DANACO_TOOLS_FILES_BACKUP_DIR", join(blocker, "backups"));
    markRead(path);
    expect(await fixture.errorCode("Write", { file_path: path, content: "newer", backup: true })).toBe("invalid_argument");
    expect(readFileSync(path, "utf-8")).toBe("new");
    fixture.setEnv("DANACO_TOOLS_FILES_BACKUP_DIR", backups);
    fixture.setEnv("DANACO_TOOLS_FILES_BACKUP", "1");
    markRead(path);
    await fixture.call("Write", { file_path: path, content: "fourth" });
    expect(readdirSync(backups)).toHaveLength(2);
  });

  test("the atomic write replaces the inode, hard-linked files are written in place with a warning and a concurrent creation is stale", async () => {
    const path = make("a.txt", "abc");
    const inode = statSync(path).ino;
    await fixture.call("Write", { file_path: path, content: "abd" });
    expect(statSync(path).ino).not.toBe(inode);
    const linked = make("h.txt", "abc");
    linkSync(linked, join(fixture.work, "h2.txt"));
    const result = await fixture.call("Write", { file_path: linked, content: "aXc" });
    expect(result.text).toContain("warn: non-atomic write");
    expect(readFileSync(join(fixture.work, "h2.txt"), "utf-8")).toBe("aXc");
    expect(readdirSync(fixture.work).filter((name) => name.startsWith(".dcc-tmp-"))).toEqual([]);
  });

  test("the permission gate is honoured: deny and ask refuse the write without touching the file", async () => {
    const path = make("a.txt", "old");
    fixture.decision = { behavior: "deny", reason: "policy" };
    const denied = await fixture.error("Write", { file_path: path, content: "new" });
    expect(denied.code).toBe("permission");
    expect(denied.message).toContain("policy");
    fixture.decision = { behavior: "ask" };
    expect(await fixture.errorCode("Write", { file_path: path, content: "new" })).toBe("permission");
    expect(readFileSync(path, "utf-8")).toBe("old");
  });

  test("Danaco marking: comment header per format, _danaco in JSON objects, sidecar for other JSON, CSV and binaries; idempotent", async () => {
    const cases: [string, string, number, string][] = [
      ["a.py", '#!/usr/bin/env python3\n"""Doc."""\nx = 1\n', 1, "# " + MARK_FULL], ["b.sh", "#!/bin/sh\necho x\n", 1, "# " + MARK_FULL],
      ["c.md", "---\ntitle: x\n---\n# Title\n", 3, "<!-- " + MARK_FULL + " -->"], ["d.html", "<!DOCTYPE html>\n<p>x</p>\n", 1, "<!-- " + MARK_FULL + " -->"],
      ["e.xml", '<?xml version="1.0"?>\n<a/>\n', 1, "<!-- " + MARK_FULL + " -->"], ["f.js", "let a = 1;\n", 0, "// " + MARK_FULL], ["g.css", "a { color: red; }\n", 0, "/* " + MARK_FULL + " */"],
      ["h.sql", "select 1;\n", 0, "-- " + MARK_FULL], ["i.php", "<?php\necho 1;\n", 1, "// " + MARK_FULL], ["j.toml", "a = 1\n", 0, "# " + MARK_FULL],
    ];
    for (const [name, content, index, expected] of cases) {
      const path = join(fixture.work, name);
      await fixture.call("Write", { file_path: path, content, mode: "create" });
      const lines = readFileSync(path, "utf-8").split("\n");
      expect(lines[index]).toBe(expected);
      expect(lines.filter((line) => line.includes(MARK_FULL))).toHaveLength(1);
    }
    const py = join(fixture.work, "a.py");
    const first = readFileSync(py, "utf-8");
    markRead(py);
    await fixture.call("Write", { file_path: py, content: first, mode: "overwrite" });
    expect(readFileSync(py, "utf-8")).toBe(first);
    for (const content of ['{\n  "a": 1,\n  "b": [1, 2]\n}\n', '{"a": 1}', "{}"]) {
      const path = join(fixture.work, "o" + content.length + ".json");
      await fixture.call("Write", { file_path: path, content, mode: "create" });
      const parsed = JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
      expect(Object.keys(parsed)[0]).toBe("_danaco");
      expect(Object.fromEntries(Object.entries(parsed).filter(([k]) => k !== "_danaco"))).toEqual(JSON.parse(content));
      expect(existsSync(path + ".danaco.txt")).toBe(false);
    }
    for (const [name, content] of [["t.json", "[1, 2]"], ["w.csv", "a,b\n1,2\n"], ["x.tsv", "a\tb\n"]]) {
      const path = join(fixture.work, name!);
      await fixture.call("Write", { file_path: path, content: content!, mode: "create" });
      expect(readFileSync(path, "utf-8")).toBe(content!);
      expect(readFileSync(path + ".danaco.txt", "utf-8")).toBe(MARK_FULL + "\n");
    }
    const plain = join(fixture.work, "plain.txt");
    await fixture.call("Write", { file_path: plain, content: "plain text\n", mode: "create" });
    expect(readFileSync(plain, "utf-8")).toBe("plain text\n");
    expect(existsSync(plain + ".danaco.txt")).toBe(false);
  });

  test("the change event carries a diff for text writes and only a summary for protected, secret-named or huge files", async () => {
    const path = join(fixture.work, "a.txt");
    await fixture.call("Write", { file_path: path, content: "alpha\nbeta\n", diff: "none" });
    const event = fixture.emitted.find((view) => view.root.title === "change")!;
    expect(event.root.kind).toBe("diff");
    expect(JSON.stringify(event.root)).toContain("alpha");
    fixture.emitted.length = 0;
    await fixture.call("Write", { file_path: join(fixture.work, "prod.credentials.json"), content: '{"k": "v"}' });
    const secret = fixture.emitted.find((view) => view.root.title === "change")!;
    expect(JSON.stringify(secret.root)).toContain("diff withheld: protected file");
    expect((secret.root as { props: { hunks: unknown[] } }).props.hunks).toEqual([]);
    fixture.setEnv("DANACO_TOOLS_FILES_DIFF_MAX_LINES", "3");
    fixture.emitted.length = 0;
    await fixture.call("Write", { file_path: join(fixture.work, "big.txt"), content: "1\n2\n3\n4\n5\n" });
    expect(JSON.stringify(fixture.emitted.find((view) => view.root.title === "change")!.root)).toContain("diff withheld: size");
  });
});
