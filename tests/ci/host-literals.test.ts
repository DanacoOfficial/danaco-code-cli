// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: host-literals (kontrola CI niezależności od hosta).
// Odpowiedzialność: test przeszukuje wszystkie pliki tekstowe katalogu src (kod, pliki .json i .md,
//   moduły generowane) i kończy się błędem, gdy znajdzie literał ścieżki serwera Danaco. Jedynym
//   wyjątkiem są wartości domyślne slotów w pliku host-slots.ts, oznaczone jawnie znacznikiem
//   `host-slot-default` w tym samym wierszu. Drugi zestaw testów sprawdza sam mechanizm kontroli na
//   drzewie tymczasowym, żeby kontrola nie przestała wykrywać literałów po zmianie wzorca.
// Zależności: moduły node:fs, node:os i node:path oraz bun:test.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

/** Stała dotyczy: wzorzec zabronionych literałów: korzenie danych obu serwerów Danaco. */
const FORBIDDEN_LITERAL = /\/danaco-nexus|\/danaco-server/;
/** Plik, w którym dopuszczone są wyłącznie oznaczone wartości domyślne slotów (ścieżka względna wobec src). */
const SLOT_DEFAULTS_FILE = "hooks/danaco/host-slots.ts";
/** Stała dotyczy: znacznik wiersza z jawnie dopuszczoną wartością domyślną slotu. */
const SLOT_DEFAULT_MARKER = "host-slot-default";
/** Katalog z kodem źródłowym Code CLI. */
const SOURCES = join(import.meta.dir, "..", "..", "src");

/** Zwraca ścieżki wszystkich plików katalogu wraz z podkatalogami. */
function listFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

/** Czy zawartość jest tekstem: pliki binarne zawierają bajt zerowy i nie podlegają kontroli. */
function isText(content: Buffer): boolean {
  return !content.includes(0);
}

/** Zwraca wiersze z zabronionym literałem w postaci `ścieżka:numer: treść`; wyjątkiem są oznaczone sloty. */
function findViolations(root: string): string[] {
  const violations: string[] = [];
  for (const path of listFiles(root)) {
    const content = readFileSync(path);
    if (!isText(content)) continue;
    const name = relative(root, path).split("\\").join("/");
    const lines = content.toString("utf8").split("\n");
    lines.forEach((line, index) => {
      if (!FORBIDDEN_LITERAL.test(line)) return;
      if (name === SLOT_DEFAULTS_FILE && line.includes(SLOT_DEFAULT_MARKER)) return;
      violations.push(`${name}:${String(index + 1)}: ${line.trim().slice(0, 160)}`);
    });
  }
  return violations;
}

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-host-literals-"));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

function place(relativePath: string, content: string | Uint8Array): void {
  const path = join(workspace, ...relativePath.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

test("the sources contain no server path literal outside the marked slot defaults", () => {
  expect(findViolations(SOURCES)).toEqual([]);
});

test("a literal is detected in code, JSON and Markdown files", () => {
  place("a/code.ts", 'const path = "/danaco-nexus/data";\n');
  place("b/config.json", '{ "root": "/danaco-server/projects" }\n');
  place("c/guide.md", "Katalog `/danaco-nexus/danaco-programs` zawiera programy.\n");
  place("d/clean.ts", 'const path = join(home, "data");\n');
  const found = findViolations(workspace).map((line) => line.split(":").slice(0, 2).join(":"));
  expect(found).toEqual(["a/code.ts:1", "b/config.json:1", "c/guide.md:1"]);
});

test("only a marked line in the slot defaults file is allowed", () => {
  place(
    SLOT_DEFAULTS_FILE,
    ['const A = "/danaco-nexus"; // host-slot-default', 'const B = "/danaco-server";', "const C = 1;"].join("\n"),
  );
  place("other/slots.ts", 'const A = "/danaco-nexus"; // host-slot-default\n');
  const found = findViolations(workspace).map((line) => line.split(":").slice(0, 2).join(":"));
  expect(found).toEqual([`${SLOT_DEFAULTS_FILE}:2`, "other/slots.ts:1"]);
});

test("binary files are skipped", () => {
  place("a/data.bin", Buffer.from([0x2f, 0x64, 0x61, 0x6e, 0x61, 0x63, 0x6f, 0x2d, 0x6e, 0x65, 0x78, 0x75, 0x73, 0x00]));
  expect(findViolations(workspace)).toEqual([]);
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
