// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzi budowy plików wykonywalnych: rozpoznawanie formatu po nagłówku, format oczekiwany dla
// celu kompilacji, suma SHA-256 oraz zapis plików sum kontrolnych.

import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describeArtifact, detectBinaryFormat, expectedFormat, sha256Hex, writeChecksums } from "../../scripts/build-artifacts.ts";

const REPOSITORY = resolve(import.meta.dir, "..", "..");

function peImage(): Uint8Array {
  const bytes = new Uint8Array(256);
  bytes[0] = 0x4d;
  bytes[1] = 0x5a;
  new DataView(bytes.buffer).setUint32(0x3c, 0x80, true);
  bytes.set([0x50, 0x45, 0, 0], 0x80);
  return bytes;
}

test("detectBinaryFormat rozpoznaje ELF, Mach-O i PE", () => {
  expect(detectBinaryFormat(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1]))).toBe("elf");
  expect(detectBinaryFormat(new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 7, 0]))).toBe("macho");
  expect(detectBinaryFormat(new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0, 0]))).toBe("macho");
  expect(detectBinaryFormat(peImage())).toBe("pe");
});

test("detectBinaryFormat odrzuca nagłówek MZ bez podpisu PE oraz dane obce", () => {
  const broken = peImage();
  broken[0x80] = 0;
  expect(detectBinaryFormat(broken)).toBe("unknown");
  expect(detectBinaryFormat(new TextEncoder().encode("#!/bin/sh\n"))).toBe("unknown");
  expect(detectBinaryFormat(new Uint8Array(0))).toBe("unknown");
});

test("expectedFormat wskazuje format według systemu celu", () => {
  expect(expectedFormat("bun-linux-x64")).toBe("elf");
  expect(expectedFormat("bun-linux-arm64")).toBe("elf");
  expect(expectedFormat("bun-darwin-x64")).toBe("macho");
  expect(expectedFormat("bun-darwin-arm64")).toBe("macho");
  expect(expectedFormat("bun-windows-x64")).toBe("pe");
});

test("sha256Hex zwraca znany skrót", () => {
  expect(sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("describeArtifact i writeChecksums zapisują raport oraz pliki sum kontrolnych", () => {
  const directory = mkdtempSync(join(tmpdir(), "danaco-artifacts-"));
  try {
    const file = join(directory, "danaco-code-windows-x64.exe");
    writeFileSync(file, peImage());
    const report = describeArtifact(file, "bun-windows-x64");
    expect(report.formatOk).toBe(true);
    expect(report.sizeBytes).toBe(256);
    expect(describeArtifact(file, "bun-linux-x64").formatOk).toBe(false);
    const summary = writeChecksums(directory, [report]);
    const line = `${report.sha256}  danaco-code-windows-x64.exe\n`;
    expect(readFileSync(summary, "utf8")).toBe(line);
    expect(readFileSync(`${file}.sha256`, "utf8")).toBe(line);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function dryRun(args: string[]): string[] {
  const environment = { ...process.env };
  delete environment["DANACO_BUILD_TARGETS"];
  const run = spawnSync("bun", ["scripts/build-exe.ts", "--dry-run", ...args], { cwd: REPOSITORY, encoding: "utf8", env: environment });
  expect(run.status).toBe(0);
  return run.stdout.split("\n").filter((line) => line.startsWith("bun build"));
}

test("polecenie budowy bez przełączników planuje wyłącznie cel hosta", () => {
  expect(dryRun([])).toHaveLength(1);
});

test("przełącznik --all planuje wszystkie pięć celów z jednego kodu", () => {
  const plan = dryRun(["--all"]);
  expect(plan).toHaveLength(5);
  for (const target of ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "windows-x64"]) {
    expect(plan.some((line) => line.includes(`--target=bun-${target}`) && line.includes(`danaco-code-${target}`))).toBe(true);
  }
  for (const target of ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "windows-x64"]) {
    expect(plan.some((line) => line.includes(`--target=bun-${target}`) && line.includes(`build/entries/${target}/entry.ts`))).toBe(true);
  }
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
