// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Stat: kolumny, wiersze missing i protected, known, skrót, dowiązania,
// odnośniki i etag (przypadki 80–85).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { mkfifoSync } from "./fifo.ts";
import { Fixture } from "./helpers.ts";

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
});
afterEach(() => {
  fixture.dispose();
});

describe("Stat", () => {
  test("default columns, missing rows, hash, known and json entries", async () => {
    const path = fixture.put("a.txt", "x\ny\n");
    const digest = createHash("sha256").update("x\ny\n").digest("hex");
    const absent = join(fixture.work, "missing-file.txt");
    const rows = (await fixture.body("Stat", { paths: [path, absent, fixture.work] })).split("\n");
    expect(rows[0]).toMatch(new RegExp("^" + path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\tf\\t4\\t\\d{4}-\\d\\d-\\d\\dT"));
    expect(rows[1]).toBe(absent + "\tmissing");
    expect(rows[2]!.startsWith(fixture.work + "\td\t")).toBe(true);
    expect(await fixture.body("Stat", { paths: [path], columns: ["size"], hash: true })).toBe(path + "\t4\t" + digest);
    expect(await fixture.body("Stat", { paths: [path], columns: ["lines", "eol", "encoding", "sha256"] })).toBe(path + "\t2\tlf\tutf-8\t" + digest);
    expect(await fixture.body("Stat", { paths: [path], known: { [path]: digest.slice(0, 8) } })).toBe(path + "\t=");
    const result = await fixture.call("Stat", { paths: [path], columns: ["size"] });
    expect(((result.data as Record<string, unknown>)["entries"] as Record<string, unknown>[])[0]!["size"]).toBe(4);
    expect(result.view.root.kind).toBe("table");
    expect(await fixture.errorCode("Stat", { paths: [] })).toBe("invalid_argument");
    expect(await fixture.errorCode("Stat", { paths: [path], columns: ["no-such-column"] })).toBe("invalid_argument");
  });

  test("a path named like a property of Object.prototype is not treated as a known hash", async () => {
    fixture.put("constructor", "x\n");
    const result = await fixture.call("Stat", { paths: ["constructor"], columns: ["size"] });
    expect(result.text).toBe("constructor\t2");
    expect(((result.data as Record<string, unknown>)["entries"] as Record<string, unknown>[])[0]).not.toHaveProperty("sha256");
  });

  test("protected paths get a protected row without metadata, a single protected path is an error and a link to a protected target is refused", async () => {
    const pub = fixture.put("public.txt", "public content\n");
    const secret = fixture.put(".sekrety/key.txt", "SECRET");
    const link = join(fixture.work, "innocent.txt");
    symlinkSync(secret, link);
    const result = await fixture.call("Stat", { paths: [pub, secret, link] });
    const lines = (result.text ?? "").split("\n");
    expect(lines[0]!.startsWith(pub + "\tf\t")).toBe(true);
    expect(lines[1]).toBe(secret + "\tprotected");
    expect(lines[2]).toBe(link + "\tprotected");
    expect((result.data as Record<string, unknown>)["hidden_by_policy"]).toBe(2);
    expect(await fixture.errorCode("Stat", { paths: [secret] })).toBe("protected_path");
    expect(await fixture.errorCode("Stat", { paths: [link] })).toBe("protected_path");
  });

  test("symlink, account and protected columns and a fifo with hash do not hang", async () => {
    const target = fixture.put("target.txt", "x\n");
    const link = join(fixture.work, "link.txt");
    symlinkSync(target, link);
    expect((await fixture.body("Stat", { paths: [link], columns: ["type", "symlink"] })).split("\t").slice(1)).toEqual(["l", target]);
    expect((await fixture.body("Stat", { paths: [target], columns: ["type", "account", "protected"] })).split("\t")[3]).toBe("0");
    const fifo = join(fixture.work, "pipe");
    mkfifoSync(fifo);
    expect(await fixture.body("Stat", { paths: [fifo], columns: ["type", "sha256"] })).toBe(fifo + "\to\t-");
  });

  test("links point only at existing unprotected regular files and unchanged_since returns the equals line", async () => {
    const file = fixture.put("plik.txt", "treść\n");
    const dir = join(fixture.work, "directory");
    Bun.spawnSync(["mkdir", dir]);
    const link = join(fixture.work, "link.txt");
    symlinkSync(file, link);
    const result = await fixture.call("Stat", { paths: [file, dir, join(fixture.work, "missing.txt"), link] });
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path: file, description: "" }]);
    const tag = (result.data as Record<string, unknown>)["etag"];
    const again = await fixture.call("Stat", { paths: [file, dir, join(fixture.work, "missing.txt"), link], unchanged_since: tag });
    expect(again.text).toBe("= " + tag);
    expect((again.data as Record<string, unknown>)["links"]).toBeUndefined();
  });
});
