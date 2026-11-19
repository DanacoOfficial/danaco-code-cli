// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Read: selektory, budżety, kodowania, typy plików, odczyt wsadowy, rejestracja
// odczytu, etag i maskowanie (przypadki 10–41).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkfifoSync } from "./fifo.ts";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { readFilesSettings } from "../../../src/tools/files/settings.ts";
import { ReadRegistry } from "../../../src/tools/files/state.ts";
import { Fixture, haveProgram, pngBytes } from "./helpers.ts";

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
});
afterEach(() => {
  fixture.dispose();
});

/** sha256 napisu w zapisie szesnastkowym. */
function sha(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Rejestr sesji testowej. */
function registry(): ReadRegistry {
  return new ReadRegistry(readFilesSettings(fixture.env), "sess-files", () => fixture.clock.now(), fixture.env);
}

describe("Read text", () => {
  test("numbers lines, carries the etag in the first line and returns metadata in data", async () => {
    const path = fixture.put("a.txt", "first\nsecond\nthird\n");
    const result = await fixture.call("Read", { file_path: path });
    expect(result.text).toMatch(/^@ etag=[0-9a-f]{12}\n1\tfirst\n2\tsecond\n3\tthird$/);
    const data = result.data as Record<string, unknown>;
    expect([data["lines"], data["encoding"], data["eol"], data["byte_order_mark"], data["next_offset"]]).toEqual([3, "utf-8", "lf", false, 0]);
    expect(data["sha256"]).toBe(sha("first\nsecond\nthird\n"));
    expect(data["etag"]).toBe((result.text ?? "").split("\n")[0]!.slice("@ etag=".length));
    expect(result.view.root.kind).toBe("panel");
  });

  test("every read is registered in the session with partial flag and shown ranges", async () => {
    const path = fixture.put("a.txt", "x\ny\n");
    expect(registry().getRead(path)).toBeUndefined();
    await fixture.call("Read", { file_path: path, offset: 2, limit: 1 });
    const entry = registry().getRead(path)!;
    expect(entry.sha256).toBe(sha("x\ny\n"));
    expect(entry.partial).toBe(true);
    expect(entry.ranges).toEqual([[2, 2]]);
    await fixture.call("Read", { file_path: path });
    expect(registry().getRead(path)!.partial).toBe(false);
  });

  test("the default limit comes from READ_MAX_LINES and the cut line gives offset for the next page", async () => {
    const path = fixture.put("big.txt", Array.from({ length: 50 }, (_, i) => "w" + (i + 1) + "\n").join(""));
    fixture.setEnv("DANACO_TOOLS_FILES_READ_MAX_LINES", "20");
    const result = await fixture.call("Read", { file_path: path });
    const text = (result.text ?? "").split("\n").slice(1);
    expect(text[0]).toBe("1\tw1");
    expect(text[text.length - 1]).toBe("…[+30L, offset=21]");
    expect((result.data as Record<string, unknown>)["next_offset"]).toBe(21);
    expect(await fixture.body("Read", { file_path: path, offset: 21, limit: 5 })).toBe("21\tw21\n22\tw22\n23\tw23\n24\tw24\n25\tw25");
  });

  test("the character budget cuts on a line boundary, records only shown lines and keeps the overflow in data", async () => {
    const path = fixture.put("long.txt", Array.from({ length: 399 }, (_, i) => "line number " + String(i + 1).padStart(4, "0") + " " + "x".repeat(40) + "\n").join(""));
    const result = await fixture.call("Read", { file_path: path, max_chars: 1000 });
    expect((result.text ?? "").length).toBeLessThanOrEqual(1000);
    const last = (result.text ?? "").split("\n").pop()!;
    expect(last).toMatch(/^…\[\+\d+L, offset=\d+\]$/);
    const shown = Number((result.data as Record<string, unknown>)["next_offset"]) - 1;
    expect(registry().getRead(path)!.ranges).toEqual([[1, shown]]);
    expect(Array.isArray((result.data as Record<string, unknown>)["overflow"])).toBe(true);
    expect(await fixture.errorCode("Read", { file_path: path, max_chars: 100 })).toBe("invalid_argument");
  });

  test("long lines are truncated with a marker and max_columns narrows them", async () => {
    const path = fixture.put("l.txt", "a".repeat(6000) + "\nshort\n");
    expect(await fixture.body("Read", { file_path: path, limit: 1 })).toBe("1\t" + "a".repeat(4000) + "…[+2000 chars]");
    expect(await fixture.body("Read", { file_path: path, limit: 1, max_columns: 50 })).toBe("1\t" + "a".repeat(50) + "…[+5950 chars]");
  });

  test("an empty file gives 0L, offset past the end, a directory, a missing path and a protected path give their codes", async () => {
    expect(await fixture.body("Read", { file_path: fixture.put("e.txt", "") })).toBe("0L");
    expect(await fixture.errorCode("Read", { file_path: fixture.put("s.txt", "a\nb\n"), offset: 9 })).toBe("invalid_argument");
    expect(await fixture.errorCode("Read", { file_path: fixture.work })).toBe("invalid_argument");
    const missing = await fixture.error("Read", { file_path: join(fixture.work, "missing-file.txt") });
    expect(missing.code).toBe("not_found");
    expect(missing.hint).toContain("SearchFile");
    const secret = fixture.put(".sekrety/key.txt", "SECRET-VALUE");
    expect(await fixture.errorCode("Read", { file_path: secret })).toBe("protected_path");
    expect(registry().getRead(secret)).toBeUndefined();
    expect(await fixture.errorCode("Read", {})).toBe("invalid_argument");
  });

  test("a binary file is reported with its signature and size without dumping bytes or recording the read", async () => {
    const binary = fixture.put("b.bin", Buffer.concat([Buffer.from([0, 1, 2, 3]), Buffer.from("BINARY-BYTES"), Buffer.from(Array.from({ length: 256 }, (_, i) => i))]));
    const error = await fixture.error("Read", { file_path: binary });
    expect(error.code).toBe("binary");
    expect(error.message).not.toContain("BINARY-BYTES");
    expect(error.message).toContain("binary data");
    expect(registry().getRead(binary)).toBeUndefined();
    const zip = fixture.put("a.zip", Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), Buffer.alloc(20, 0)]));
    expect((await fixture.error("Read", { file_path: zip })).message).toContain("ZIP");
  });

  test("a file above READ_FULL_MAX_BYTES is refused as too_large with a hint", async () => {
    const path = fixture.put("h.txt", "x".repeat(100));
    fixture.setEnv("DANACO_TOOLS_FILES_READ_FULL_MAX_BYTES", "50");
    const error = await fixture.error("Read", { file_path: path });
    expect(error.code).toBe("too_large");
    expect(error.hint).toContain("SearchContent");
  });

  test("BOM, CRLF, cp1250, utf-16 and an explicit encoding are decoded and an unknown encoding is refused", async () => {
    const crlf = await fixture.call("Read", { file_path: fixture.put("c.txt", Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from("one\r\ntwo\r\n")])) });
    expect((crlf.text ?? "").split("\n").slice(1).join("\n")).toBe("1\tone\n2\ttwo");
    expect([(crlf.data as Record<string, unknown>)["byte_order_mark"], (crlf.data as Record<string, unknown>)["eol"]]).toEqual([true, "crlf"]);
    const cp = await fixture.call("Read", { file_path: fixture.put("p.txt", new Uint8Array([0x7a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6, 0x0a])) });
    expect((cp.text ?? "").split("\n")[1]).toBe("1\tzażółć");
    expect((cp.data as Record<string, unknown>)["encoding"]).toBe("cp1250");
    const iso = fixture.put("i.txt", new Uint8Array([0x7a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6, 0x0a]));
    expect(await fixture.body("Read", { file_path: iso, encoding: "iso-8859-2" })).toBe("1\tzażółć");
    expect(await fixture.errorCode("Read", { file_path: iso, encoding: "no-such-codec" })).toBe("invalid_argument");
    const utf16 = await fixture.call("Read", { file_path: fixture.put("u.txt", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("zażółć\n", "utf16le")])) });
    expect((utf16.text ?? "").split("\n")[1]).toBe("1\tzażółć");
    expect((utf16.data as Record<string, unknown>)["encoding"]).toBe("utf-16le");
  });

  test("numbers=false drops line numbers and header_only returns a single metadata line", async () => {
    const path = fixture.put("n.txt", "alpha\nbeta\n");
    expect(await fixture.body("Read", { file_path: path, numbers: false })).toBe("alpha\nbeta");
    const other = fixture.put("h.txt", "alpha\nbeta\n");
    const header = await fixture.body("Read", { file_path: other, header_only: true });
    expect(header).toMatch(/^kind=text size=11 mtime=\S+ encoding=utf-8 eol=lf lines=2 sha256=[0-9a-f]{8}$/);
    expect(registry().getRead(other)).toMatchObject({ partial: true, ranges: [] });
    expect(registry().getRead(path)).toMatchObject({ partial: false });
  });

  test("results are masked unless MASK_RESULTS=0 and the etag follows the real content", async () => {
    const path = fixture.put("settings.cfg", "TOKEN=abcdefghijklmnopqrstuvwxyz123456\n");
    const masked = await fixture.call("Read", { file_path: path });
    expect(masked.text).toContain("[MASKED: credential value]");
    expect(masked.text).not.toContain("abcdefghijklmnopqrstuvwxyz123456");
    expect((masked.data as Record<string, unknown>)["masked"]).toEqual(["credential value"]);
    const again = await fixture.call("Read", { file_path: path, unchanged_since: (masked.data as Record<string, unknown>)["etag"] });
    expect(again.text).toMatch(/^= [0-9a-f]{12}$/);
    fixture.setEnv("DANACO_TOOLS_FILES_MASK_RESULTS", "0");
    expect(await fixture.body("Read", { file_path: path })).toContain("abcdefghijklmnopqrstuvwxyz123456");
  });

  test("unchanged_since returns the equals line without content and a changed file returns content again", async () => {
    const path = fixture.put("u.txt", "content\n");
    const first = await fixture.call("Read", { file_path: path });
    const tag = (first.data as Record<string, unknown>)["etag"] as string;
    const again = await fixture.call("Read", { file_path: path, unchanged_since: tag });
    expect(again.text).toBe("= " + tag);
    expect((again.data as Record<string, unknown>)["unchanged"]).toBe(true);
    writeFileSync(path, "changed\n");
    expect(await fixture.body("Read", { file_path: path, unchanged_since: tag })).toBe("1\tchanged");
    expect(registry().getRead(path)!.sha256).toBe(sha("changed\n"));
  });

  test("special files (fifo, device) are refused as invalid_argument without blocking", async () => {
    const fifo = join(fixture.work, "pipe");
    mkfifoSync(fifo);
    expect(await fixture.errorCode("Read", { file_path: fifo })).toBe("invalid_argument");
    expect(await fixture.errorCode("Read", { file_path: "/dev/zero" })).toBe("invalid_argument");
  });
});

describe("Read selectors", () => {
  const SOURCE = "import os\n\n\nclass Konto:\n    \"\"\"Opis.\"\"\"\n\n    def wplata(self, kwota: int) -> int:\n        return kwota\n\n    @staticmethod\n    def nazwa() -> str:\n        return \"k\"\n\n\nasync def pobierz(url, *, czas=3):\n    return url\n";

  test("ranges, tail and around select lines and two selectors at once are refused", async () => {
    const path = fixture.put("r.txt", Array.from({ length: 20 }, (_, i) => "l" + (i + 1) + "\n").join(""));
    expect(await fixture.body("Read", { file_path: path, ranges: [[5, 6], [1, 2], [6, 7]] })).toBe("1\tl1\n2\tl2\n5\tl5\n6\tl6\n7\tl7");
    expect(await fixture.body("Read", { file_path: path, tail: 2 })).toBe("19\tl19\n20\tl20");
    const around = await fixture.call("Read", { file_path: path, around: { pattern: "^l1[05]$", context: 1 } });
    expect((around.text ?? "").split("\n").slice(1).join("\n")).toBe("9\tl9\n10\tl10\n11\tl11\n14\tl14\n15\tl15\n16\tl16");
    expect((around.data as Record<string, unknown>)["around_hits"]).toBe(2);
    expect(await fixture.errorCode("Read", { file_path: path, around: { pattern: "zzz" } })).toBe("no_match");
    expect(await fixture.errorCode("Read", { file_path: path, around: { pattern: "(" } })).toBe("invalid_argument");
    expect(await fixture.errorCode("Read", { file_path: path, around: { pattern: "l1", context: -1 } })).toBe("invalid_argument");
    expect(await fixture.errorCode("Read", { file_path: path, ranges: [[0, 3]] })).toBe("invalid_argument");
    expect(await fixture.errorCode("Read", { file_path: path, ranges: [[1, 2]], tail: 1 })).toBe("invalid_argument");
  });

  test("json_path selects a sub-tree, json_depth limits depth and missing keys are no_match", async () => {
    const path = fixture.put("a.json", JSON.stringify({ a: { b: [{ c: 1 }, { c: 2 }] }, k: "v" }));
    expect(await fixture.body("Read", { file_path: path, json_path: "a.b[1].c" })).toBe("2");
    expect(await fixture.body("Read", { file_path: path, json_depth: 1 })).toBe(JSON.stringify({ a: "{…1}", k: "v" }, null, 2));
    expect((await fixture.error("Read", { file_path: path, json_path: "a.x" })).code).toBe("no_match");
    expect((await fixture.error("Read", { file_path: path, json_path: "constructor" })).code).toBe("no_match");
    expect((await fixture.error("Read", { file_path: path, json_path: "a.toString" })).code).toBe("no_match");
    expect(await fixture.errorCode("Read", { file_path: path, json_depth: "abc" })).toBe("invalid_argument");
    expect(await fixture.errorCode("Read", { file_path: fixture.put("bad.json", "{"), json_path: "a" })).toBe("invalid_argument");
  });

  test("syntax=outline and syntax=symbols describe Python, Markdown, JSON and CSV files and an unknown syntax is refused", async () => {
    const python = fixture.put("x.py", SOURCE);
    if (haveProgram("python3")) {
      const outline = await fixture.call("Read", { file_path: python, syntax: "outline" });
      expect(outline.text).toContain("4-12\tclass Konto");
      expect(outline.text).toContain("7-8\t  def wplata(self, kwota: int)");
      expect((outline.data as Record<string, unknown>)["outline"]).toBe("ast");
      const symbols = await fixture.body("Read", { file_path: python, syntax: "symbols" });
      expect(symbols.split("\n")).toEqual(["4: class Konto", "7: def Konto.wplata(self, kwota: int)", "10: def Konto.nazwa()", "15: async def pobierz(url, *, czas=3)"]);
      expect(await fixture.body("Read", { file_path: python, syntax: "symbols", symbol: "Konto" })).toBe(symbols);
      expect(await fixture.body("Read", { file_path: python, symbol: "Konto.wplata" })).toBe("7\t    def wplata(self, kwota: int) -> int:\n8\t        return kwota");
      const missing = await fixture.error("Read", { file_path: python, symbol: "wpl" });
      expect(missing.code).toBe("no_match");
      expect(missing.message).toContain("Konto.wplata");
      const broken = fixture.put("broken.py", "def broken(:\n    pass\n");
      expect(await fixture.body("Read", { file_path: broken, syntax: "symbols" })).toBe(await fixture.body("Read", { file_path: broken, syntax: "outline" }));
    }
    expect(await fixture.body("Read", { file_path: fixture.put("a.md", "# Title\ntext\n```\n# not a heading\n```\n## Section\n"), syntax: "outline" })).toBe("1\t# Title\n6\t  ## Section");
    expect(await fixture.body("Read", { file_path: fixture.put("o.json", '{"a": [1, 2], "b": {"c": 1}, "d": 3}'), syntax: "outline" })).toBe("1\ta: list(2)\n2\tb: object(1)\n3\td: int");
    expect(await fixture.body("Read", { file_path: fixture.put("t.csv", "x,y\n1,2\n3,4"), syntax: "outline" })).toBe("1\tcolumns(2): x, y\n3\tdata rows: 2");
    expect(await fixture.body("Read", { file_path: fixture.put("plain.txt", "text without symbols\n"), syntax: "symbols" })).toBe("0");
    expect(await fixture.errorCode("Read", { file_path: python, syntax: "x" })).toBe("invalid_argument");
    expect(registry().getRead(python)).toMatchObject({ partial: true });
  });

  test("outline_first and READ_OUTLINE_THRESHOLD switch a plain read to the outline", async () => {
    const path = fixture.put("m.md", "# A\nbody\n## B\n");
    expect(await fixture.body("Read", { file_path: path, outline_first: true })).toBe("1\t# A\n3\t  ## B");
    expect(await fixture.body("Read", { file_path: path, outline_first: true, limit: 1 })).toBe("1\t# A");
    fixture.setEnv("DANACO_TOOLS_FILES_READ_OUTLINE_THRESHOLD", "2");
    expect(await fixture.body("Read", { file_path: path })).toBe("1\t# A\n3\t  ## B");
  });

  test("diff_since compares with the snapshot of the last read or returns full content with a warning", async () => {
    const path = fixture.put("d.txt", "a\nb\nc\n");
    await fixture.call("Read", { file_path: path });
    const digest = sha("a\nb\nc\n");
    expect(await fixture.body("Read", { file_path: path, diff_since: digest.slice(0, 8) })).toBe("= " + digest.slice(0, 8));
    writeFileSync(path, "a\nB\nc\n");
    const diff = (await fixture.body("Read", { file_path: path, diff_since: "last" })).split("\n");
    expect(diff).toContain("-b");
    expect(diff).toContain("+B");
    expect(diff).not.toContain("1\ta");
    const fresh = await fixture.body("Read", { file_path: fixture.put("o.txt", "x\n"), diff_since: "last" });
    expect(fresh).toContain("warn: no snapshot for diff_since");
    expect(fresh).toContain("1\tx");
  });

  test("a notebook is shown as cells without dumping outputs and an invalid notebook is refused", async () => {
    const notebook = JSON.stringify({ cells: [{ cell_type: "code", source: "print(1)", outputs: [{ output_type: "stream", text: "HUGE-OUTPUT" }] }] });
    expect(await fixture.body("Read", { file_path: fixture.put("n.ipynb", notebook) })).toBe("[cell 0 code]\nprint(1)\n[outputs: 1 (stream)]");
    expect(await fixture.errorCode("Read", { file_path: fixture.put("bad.ipynb", '{"cells": 5}') })).toBe("invalid_argument");
  });
});

describe("Read batch", () => {
  test("many files are grouped, known hashes give equals lines, per-file errors are listed and protected entries counted", async () => {
    const first = fixture.put("a.txt", "AAA\n");
    const second = fixture.put("b.txt", "BBB\n");
    const absent = join(fixture.work, "missing-file.txt");
    const secret = fixture.put(".sekrety/k.txt", "SECRET-VALUE");
    const digest = sha("AAA\n");
    const result = await fixture.call("Read", { file_path: first, paths: [second, absent, secret], known: { [first]: digest.slice(0, 10) } });
    const lines = (result.text ?? "").split("\n");
    expect(lines[0]).toMatch(/^@ etag=/);
    expect(lines.slice(1, 6)).toEqual([first, "  = " + digest.slice(0, 8), second, "  1\tBBB", absent]);
    expect(lines[6]).toMatch(/^ {2}ERR not_found: /);
    expect(lines[8]).toBe("  ERR protected_path: protected path: access refused by policy.");
    expect(result.text).not.toContain("SECRET-VALUE");
    const data = result.data as Record<string, unknown>;
    expect([data["files_read"], data["hidden_by_policy"]]).toEqual([2, 1]);
    expect(registry().getRead(first)!.sha256).toBe(digest);
  });

  test("the batch is limited to MAX_BATCH files and a batch with nothing readable is an error result", async () => {
    const paths = Array.from({ length: 21 }, (_, i) => fixture.put("f" + i + ".txt", "x"));
    expect(await fixture.errorCode("Read", { file_path: paths[0], paths: paths.slice(1) })).toBe("invalid_argument");
    const result = await fixture.call("Read", { paths: [join(fixture.work, "m1.txt"), join(fixture.work, "m2.txt")] });
    expect(result.isError).toBe(true);
    const mixed = await fixture.call("Read", { paths: [fixture.put("ok.txt", "x\n"), join(fixture.work, "m1.txt")] });
    expect(mixed.isError).toBeUndefined();
  });
});

describe("Read images and PDF", () => {
  test("a PNG gives an image preview block, dimensions, a source link and describe mode gives text only", async () => {
    const raw = pngBytes(6, 4);
    const path = fixture.put("a.png", raw);
    const result = await fixture.call("Read", { file_path: path });
    expect((result.text ?? "").split("\n")[1]).toBe("image");
    const data = result.data as Record<string, unknown>;
    expect([data["width"], data["height"], data["mime"]]).toEqual([6, 4, "image/png"]);
    const preview = result.view.root.children?.find((node) => node.kind === "preview");
    expect(preview).toBeDefined();
    expect((preview as { props: { uri: string } }).props.uri).toBe("data:image/png;base64," + Buffer.from(raw).toString("base64"));
    expect((data["links"] as { description: string }[])[0]!.description).toBe("source file");
    const unchanged = await fixture.call("Read", { file_path: path, unchanged_since: data["etag"] });
    expect(unchanged.view.root.children).toBeUndefined();
    fixture.setEnv("DANACO_TOOLS_FILES_READ_IMAGE_MODE", "describe");
    expect(await fixture.body("Read", { file_path: path })).toMatch(/^image 6x4 image\/png \d+B$/);
  });

  test("an oversized image without a converter is too_large and with magick it is scaled down", async () => {
    const path = fixture.put("big.png", pngBytes(40, 40));
    fixture.setEnv("DANACO_TOOLS_FILES_READ_IMAGE_MAX_DIM", "10");
    if (haveProgram("magick")) {
      const result = await fixture.call("Read", { file_path: path });
      const data = result.data as Record<string, unknown>;
      expect(data["converted"]).toBe(true);
      expect(Math.max(data["width"] as number, data["height"] as number)).toBeLessThanOrEqual(10);
    } else expect(await fixture.errorCode("Read", { file_path: path })).toBe("too_large");
  });

  const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 7 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 12 Tf 20 100 Td (Strona pierwsza) Tj ET\nendstream endobj\n5 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 6 0 R/Resources<</Font<</F1 7 0 R>>>>>>endobj\n6 0 obj<</Length 44>>stream\nBT /F1 12 Tf 20 100 Td (Strona druga) Tj ET\nendstream endobj\n7 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 8>>\n%%EOF\n", "latin1");

  test("a PDF gives page markers, honours pages, refuses pages outside the document and renders images in pdf_mode=image", async () => {
    if (!haveProgram("pdftotext") || !haveProgram("pdfinfo")) return;
    const path = fixture.put("a.pdf", PDF);
    const text = await fixture.body("Read", { file_path: path });
    expect(text.split("\n")[0]).toBe("[page 1]");
    expect(text).toContain("Strona pierwsza");
    expect(text).toContain("[page 2]");
    const second = await fixture.call("Read", { file_path: path, pages: "2" });
    expect(second.text).not.toContain("Strona pierwsza");
    expect([(second.data as Record<string, unknown>)["pages"], (second.data as Record<string, unknown>)["pages_read"]]).toEqual([2, 1]);
    expect(await fixture.errorCode("Read", { file_path: path, pages: "9" })).toBe("invalid_argument");
    expect(registry().getRead(path)).toMatchObject({ partial: true });
    if (haveProgram("pdftoppm")) {
      fixture.setEnv("DANACO_TOOLS_FILES_READ_PDF_IMAGE_PAGES", "1");
      const images = await fixture.call("Read", { file_path: path, pdf_mode: "image" });
      expect((images.text ?? "").split("\n").slice(1).join("\n")).toBe('pages 1-1\n…[+1 pages, pages="2-2"]');
      expect(images.view.root.children?.filter((node) => node.kind === "preview").length).toBe(1);
      expect(fixture.emitted.some((view) => view.root.kind === "progress")).toBe(true);
    }
  });
});
