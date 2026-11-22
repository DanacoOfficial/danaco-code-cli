// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: host-literals (kontrola CI niezależności od środowiska uruchomienia).
// Odpowiedzialność: test przeszukuje wszystkie pliki tekstowe katalogów src (kod, pliki .json i .md,
//   moduły generowane) i docs oraz katalog scripts i kończy się błędem, gdy znajdzie jakąkolwiek
//   ścieżkę albo nazwę hosta środowiska, w którym Code CLI powstaje. Kontrola nie dopuszcza żadnych
//   wyjątków ani znaczników wyłączających. Drugi zestaw testów sprawdza sam mechanizm kontroli na
//   drzewie tymczasowym, żeby kontrola nie przestała wykrywać literałów po zmianie wzorca.
// Zależności: moduły node:fs, node:os i node:path oraz bun:test.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.2.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

/**
 * Stała zawiera wzorce zabronionych literałów: korzenie danych serwerów, katalog konfiguracji systemu,
 * katalogi konfiguracji, programów, pamięci podręcznej i użytkowników serwera oraz nazwy hostów.
 */
const FORBIDDEN_LITERALS: readonly RegExp[] = [
  /\/danaco-nexus/,
  /\/danaco-server/,
  /\/etc\/danaco/,
  /danaco-config/,
  /danaco-programs/,
  /danaco-cache/,
  /danaco-users/,
  /danaco-nexus/,
  /danaco-server/,
  /danaco-kvm/,
  /DANACO_NEXUS_HOST/,
];

/** Stała zawiera katalogi repozytorium objęte kontrolą: kod, dokumentację i skrypty. */
const CHECKED_DIRECTORIES = ["src", "docs", "scripts"];

/** Ta stała zawiera ścieżkę katalogu głównego repozytorium. */
const REPOSITORY = join(import.meta.dir, "..", "..");

/** Funkcja zwraca ścieżki wszystkich plików katalogu wraz z podkatalogami. */
function listFiles(directory: string): string[] {
  const files: string[] = [];
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

/** Funkcja sprawdza, czy zawartość jest tekstem: pliki binarne zawierają bajt zerowy i nie podlegają kontroli. */
function isText(content: Buffer): boolean {
  return !content.includes(0);
}

/** Funkcja zwraca wiersze z zabronionym literałem w postaci `ścieżka:numer: treść`; kontrola nie ma wyjątków. */
function findViolations(root: string, directories: readonly string[]): string[] {
  const violations: string[] = [];
  for (const directory of directories) {
    for (const path of listFiles(join(root, directory))) {
      const content = readFileSync(path);
      if (!isText(content)) continue;
      const name = relative(root, path).split("\\").join("/");
      content
        .toString("utf8")
        .split("\n")
        .forEach((line, index) => {
          if (FORBIDDEN_LITERALS.some((pattern) => pattern.test(line))) violations.push(`${name}:${index + 1}: ${line.trim().slice(0, 140)}`);
        });
    }
  }
  return violations;
}

test("no file of src, docs and scripts names a path or a host of the environment the product is built in", () => {
  expect(findViolations(REPOSITORY, CHECKED_DIRECTORIES)).toEqual([]);
});

let workDirectory = "";

beforeEach(() => {
  workDirectory = mkdtempSync(join(tmpdir(), "danaco-host-literals-"));
});

afterEach(() => {
  rmSync(workDirectory, { recursive: true, force: true });
});

function write(relativePath: string, content: string): void {
  const path = join(workDirectory, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

test("the check reports every forbidden literal with the file and the line", () => {
  write("src/a.ts", "const root = '/danaco-nexus/dane';\nconst ok = 1;\n");
  write("docs/b.md", "Konfiguracja leży w /etc/danaco/plik.\n");
  write("scripts/c.ts", "const host = 'danaco-kvm-01';\n");
  expect(findViolations(workDirectory, CHECKED_DIRECTORIES)).toEqual([
    "src/a.ts:1: const root = '/danaco-nexus/dane';",
    "docs/b.md:1: Konfiguracja leży w /etc/danaco/plik.",
    "scripts/c.ts:1: const host = 'danaco-kvm-01';",
  ]);
});

test("every pattern of the list detects its literal", () => {
  const samples = ["/danaco-nexus/x", "/danaco-server/x", "/etc/danaco/x", "danaco-config", "danaco-programs", "danaco-cache", "danaco-users", "danaco-nexus", "danaco-server", "danaco-kvm-2", "DANACO_NEXUS_HOST"];
  expect(samples).toHaveLength(FORBIDDEN_LITERALS.length);
  samples.forEach((sample, index) => {
    write(`src/f${index}.txt`, `wartość ${sample}\n`);
  });
  expect(findViolations(workDirectory, ["src"])).toHaveLength(samples.length);
});

test("no marker excuses a forbidden literal and the generated modules are checked as well", () => {
  write("src/generated/modul.ts", "export const x = '/danaco-server/dane'; // host-slot-default\n");
  expect(findViolations(workDirectory, ["src"])).toEqual(["src/generated/modul.ts:1: export const x = '/danaco-server/dane'; // host-slot-default"]);
});

test("files with a zero byte are skipped and files without literals pass", () => {
  writeFileSync(join(workDirectory, "binary.bin"), Buffer.from([0, 47, 100, 97, 110, 97, 99, 111, 45, 110, 101, 120, 117, 115]));
  write("src/clean.ts", "export const adres = 'https://example.test';\n");
  expect(findViolations(workDirectory, ["src"])).toEqual([]);
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
