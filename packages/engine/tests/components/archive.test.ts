// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/components/archive.test.ts
// Responsibility:   Testy archiwów paczek: zapis i odczyt, długie ścieżki, bit wykonywalności oraz odrzucanie archiwów, których zawartość różni się od manifestu albo które są uszkodzone.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArchiveError, extractArchive, writeArchive } from "@danaco-code-cli/engine/components/archive.ts";
import type { ComponentFile } from "@danaco-code-cli/engine/components/manifest.ts";

let work = "";

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "danaco-archive-"));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function source(name: string, content: string | Uint8Array): string {
  const path = join(work, "source", name.replaceAll("/", "__"));
  mkdirSync(join(work, "source"), { recursive: true });
  writeFileSync(path, content);
  return path;
}

function describeFile(path: string, content: string | Uint8Array): ComponentFile {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return { path, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

const LONG = `node_modules/@seydx/node-av-lgpl-linux-x64/${"katalog-".repeat(14)}/biblioteka.node`;

describe("archiwum paczki", () => {
  test("zapisuje i odczytuje pliki o różnych rozmiarach, długiej ścieżce i bicie wykonywalności", async () => {
    const big = new Uint8Array(3_000_000).map((_value, index) => (index * 31) % 251);
    const entries = [
      { path: "media/a.txt", content: "tekst ąęłńóśźż\n" },
      { path: "media/pusty.bin", content: "" },
      { path: "media/duzy.bin", content: big },
      { path: LONG, content: "zawartość pod długą ścieżką\n" },
      { path: "bin/rg", content: "#!/bin/sh\n" },
    ];
    const files = entries.map((entry) => ({ path: entry.path, source: source(entry.path, entry.content) }));
    chmodSync(files[4]?.source ?? "", 0o755);
    const summary = await writeArchive(join(work, "a.tar.gz"), files);
    expect(summary.size).toBe(statSync(join(work, "a.tar.gz")).size);
    expect(summary.sha256).toBe(createHash("sha256").update(readFileSync(join(work, "a.tar.gz"))).digest("hex"));
    await extractArchive(join(work, "a.tar.gz"), entries.map((entry) => describeFile(entry.path, entry.content)), join(work, "out"));
    for (const entry of entries) {
      const bytes = readFileSync(join(work, "out", entry.path));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(describeFile(entry.path, entry.content).sha256);
    }
    expect(statSync(join(work, "out", "bin/rg")).mode & 0o111).not.toBe(0);
    expect(statSync(join(work, "out", "media/a.txt")).mode & 0o111).toBe(0);
  });

  test("daje to samo archiwum dla tego samego wejścia", async () => {
    const files = [{ path: "media/a.txt", source: source("a", "treść") }];
    const first = await writeArchive(join(work, "1.tar.gz"), files);
    const second = await writeArchive(join(work, "2.tar.gz"), files);
    expect(first.sha256).toBe(second.sha256);
  });

  test("odrzuca plik spoza manifestu, brakujący, o złym rozmiarze i o złej sumie", async () => {
    const files = [{ path: "media/a.txt", source: source("a", "treść") }];
    await writeArchive(join(work, "a.tar.gz"), files);
    const good = describeFile("media/a.txt", "treść");
    await expect(extractArchive(join(work, "a.tar.gz"), [], join(work, "o1"))).rejects.toThrow("spoza manifestu");
    await expect(extractArchive(join(work, "a.tar.gz"), [good, describeFile("media/b.txt", "inna")], join(work, "o2"))).rejects.toThrow("nie zawiera plików z manifestu");
    await expect(extractArchive(join(work, "a.tar.gz"), [{ ...good, size: good.size + 1 }], join(work, "o3"))).rejects.toThrow("rozmiar");
    await expect(extractArchive(join(work, "a.tar.gz"), [{ ...good, sha256: "0".repeat(64) }], join(work, "o4"))).rejects.toThrow(ArchiveError);
    expect(existsSync(join(work, "o4", "media/a.txt")) ? readFileSync(join(work, "o4", "media/a.txt"), "utf8") : "").not.toBe("tekst");
  });

  test("odrzuca archiwum uciętej i uszkodzonej zawartości", async () => {
    const big = new Uint8Array(500_000).map((_value, index) => (index * 7) % 256);
    await writeArchive(join(work, "a.tar.gz"), [{ path: "media/duzy.bin", source: source("duzy", big) }]);
    const bytes = readFileSync(join(work, "a.tar.gz"));
    writeFileSync(join(work, "ucięte.tar.gz"), bytes.subarray(0, Math.floor(bytes.length / 2)));
    const damaged = Uint8Array.from(bytes);
    damaged.fill(0x55, 100, 140);
    writeFileSync(join(work, "uszkodzone.tar.gz"), damaged);
    writeFileSync(join(work, "tekst.tar.gz"), "to nie jest archiwum");
    const expected = [describeFile("media/duzy.bin", big)];
    for (const name of ["ucięte", "uszkodzone", "tekst"]) {
      await expect(extractArchive(join(work, `${name}.tar.gz`), expected, join(work, `out-${name}`))).rejects.toThrow();
    }
  });

  test("odrzuca ścieżkę wychodzącą poza katalog", async () => {
    await writeArchive(join(work, "a.tar.gz"), [{ path: "../poza.txt", source: source("poza", "x") }]);
    await expect(extractArchive(join(work, "a.tar.gz"), [describeFile("../poza.txt", "x")], join(work, "out"))).rejects.toThrow("spoza manifestu");
    expect(existsSync(join(work, "poza.txt"))).toBe(false);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
