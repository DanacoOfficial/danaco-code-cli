// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: embed-resources (skrypt budowy Danaco Code).
// Odpowiedzialność: skrypt zbiera zasoby tekstowe i binarne Code CLI odczytywane dotąd z dysku
//   względem katalogu źródeł (prompty, skille, przewodniki, wykazy, dane katalogów) i generuje
//   moduł TypeScript zawierający ich kopie wbudowane. Dane tekstowe są zapisywane dosłownie,
//   dane binarne w postaci base64. Generowanie jest deterministyczne: te same zasoby dają
//   bajtowo identyczny moduł. Skrypt nie zapisuje plików: wygenerowany moduł trafia na standardowe
//   wyjście, a parametr `--check` porównuje istniejący moduł z wynikiem generowania.
// Zależności: moduły `node:fs` i `node:path` oraz klasa `Glob` środowiska Bun.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

/** Stała dotyczy: korzeń narzędzi natywnych względem katalogu źródeł. */
const NATIVE_TOOLS = "tools/native";

/** Stała dotyczy: wzorce zasobów dołączanych do kopii wbudowanej, względem katalogu źródeł. */
const RESOURCE_PATTERNS: readonly string[] = [
  `${NATIVE_TOOLS}/IMPORT.json`,
  `${NATIVE_TOOLS}/plugins/**/*.{json,md}`,
  `${NATIVE_TOOLS}/vm/guides/*.md`,
  `${NATIVE_TOOLS}/programs/data/*.json`,
  `${NATIVE_TOOLS}/sub-assist/**/prompts/*.md`,
  `${NATIVE_TOOLS}/sub-assist/**/skills/**/SKILL.md`,
];

/** Rozszerzenia plików zapisywanych w module jako tekst; pozostałe są zapisywane jako base64. */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([".json", ".md", ".txt", ".yaml", ".yml"]);

/** Stała dotyczy: ścieżka modułu wyjściowego względem katalogu repozytorium. */
const OUTPUT_RELATIVE_PATH = join("src", "generated", "embedded-resources.ts");

/** Typ dotyczy: kopia jednego zasobu: ścieżka logiczna, rodzaj zapisu i treść. */
interface ResourceEntry {
  readonly logicalPath: string;
  readonly kind: "text" | "binary";
  readonly content: string;
}

/** Typ dotyczy: wynik generowania: wyrenderowany moduł oraz liczby zasobów według rodzaju. */
interface GeneratedModule {
  readonly source: string;
  readonly textCount: number;
  readonly binaryCount: number;
}

/**
 * Zbiera zasoby pasujące do wzorców z katalogu źródeł. Wynik jest posortowany po ścieżce
 * logicznej według porządku punktów kodowych, co czyni go niezależnym od kolejności katalogu.
 *
 * @param sourceRoot Bezwzględna ścieżka katalogu źródeł, względem którego liczone są ścieżki logiczne.
 * @param patterns Wzorce glob zasobów względem katalogu źródeł.
 * @returns Posortowana lista zasobów wraz z treścią.
 */
function collectResources(sourceRoot: string, patterns: readonly string[] = RESOURCE_PATTERNS): ResourceEntry[] {
  const paths = new Set<string>();
  for (const pattern of patterns) {
    for (const match of new Bun.Glob(pattern).scanSync({ cwd: sourceRoot, onlyFiles: true })) {
      paths.add(match.split("\\").join("/"));
    }
  }
  return [...paths]
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    .map((logicalPath) => {
      const bytes = readFileSync(join(sourceRoot, logicalPath));
      const text = TEXT_EXTENSIONS.has(extname(logicalPath).toLowerCase());
      return {
        logicalPath,
        kind: text ? "text" : "binary",
        content: text ? bytes.toString("utf8") : bytes.toString("base64"),
      } satisfies ResourceEntry;
    });
}

/** Renderuje blok mapy zasobów jednego rodzaju jako deklarację stałej eksportowanej. */
function renderMap(name: string, entries: readonly ResourceEntry[]): string {
  const lines = entries.map((entry) => `  ${JSON.stringify(entry.logicalPath)}: ${JSON.stringify(entry.content)},`);
  const body = lines.length === 0 ? "{}" : `{\n${lines.join("\n")}\n}`;
  return `const ${name}: Readonly<Record<string, string>> = ${body};`;
}

/**
 * Renderuje moduł TypeScript z kopiami wbudowanymi zasobów.
 *
 * @param entries Zasoby posortowane po ścieżce logicznej.
 * @returns Moduł wraz z liczbą zasobów tekstowych i binarnych.
 */
function renderModule(entries: readonly ResourceEntry[]): GeneratedModule {
  const text = entries.filter((entry) => entry.kind === "text");
  const binary = entries.filter((entry) => entry.kind === "binary");
  const source = [
    "// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official",
    "// -----------------------------------------------------------------------------",
    "// PLIK WYGENEROWANY — nie należy go edytować ręcznie.",
    "// Moduł: embedded-resources (sektor generated Danaco Code).",
    "// Odpowiedzialność: moduł zawiera kopie wbudowane zasobów tekstowych i binarnych Code CLI",
    "//   (prompty, skille, przewodniki, wykazy i dane katalogów) dla hosta bez repozytorium źródłowego.",
    "//   Mapa tekstowa przechowuje treść dosłownie, a mapa binarna treść zakodowaną w base64.",
    "// Generator: skrypt embed-resources, uruchamiany poleceniem `bun run embed:resources`.",
    `// Liczba zasobów: ${entries.length} (tekstowych: ${text.length}, binarnych: ${binary.length}).`,
    "// Autor: Danaco Official — Danaco Agent.",
    "// Wersja: 1.1.0.",
    "// Licencja: oprogramowanie własnościowe Danaco Code.",
    "// -----------------------------------------------------------------------------",
    "",
    "/** Zasoby tekstowe: treść w UTF-8 przypisana do ścieżki logicznej względem katalogu źródeł. */",
    renderMap("EMBEDDED_TEXT_RESOURCES", text),
    "",
    "/** Zasoby binarne: treść w base64 przypisana do ścieżki logicznej względem katalogu źródeł. */",
    renderMap("EMBEDDED_BINARY_RESOURCES", binary),
    "",
    "export { EMBEDDED_BINARY_RESOURCES, EMBEDDED_TEXT_RESOURCES };",
    "",
    "// -----------------------------------------------------------------------------",
    "// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.",
    "// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz",
    "// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.",
    "// Kontakt wsparcia: support@danaco-group.pl.",
    "// Koniec pliku.",
    "// -----------------------------------------------------------------------------",
    "",
  ].join("\n");
  return { source, textCount: text.length, binaryCount: binary.length };
}

/**
 * Generuje moduł kopii wbudowanych z zasobów katalogu źródeł.
 *
 * @param sourceRoot Bezwzględna ścieżka katalogu źródeł.
 * @param patterns Wzorce glob zasobów względem katalogu źródeł.
 * @returns Wyrenderowany moduł i liczby zasobów.
 */
function generateModule(sourceRoot: string, patterns: readonly string[] = RESOURCE_PATTERNS): GeneratedModule {
  return renderModule(collectResources(sourceRoot, patterns));
}

/**
 * Sprawdza, czy moduł wyjściowy w katalogu repozytorium odpowiada bieżącym zasobom.
 *
 * @param repository Bezwzględna ścieżka katalogu repozytorium.
 * @returns Wartość logiczna „prawda”, gdy moduł istnieje i jest bajtowo zgodny z wynikiem generowania.
 */
function isModuleCurrent(repository: string): boolean {
  const expected = generateModule(join(repository, "src")).source;
  try {
    return readFileSync(resolve(repository, OUTPUT_RELATIVE_PATH), "utf8") === expected;
  } catch {
    return false;
  }
}

/**
 * Uruchamia skrypt w katalogu repozytorium. Bez parametrów skrypt zapisuje wygenerowany moduł
 * na standardowe wyjście, skąd polecenie `embed:resources` przekierowuje go do pliku. Parametr
 * `--check` nie zapisuje niczego, a niezgodność modułu z zasobami kończy działanie kodem niezerowym.
 *
 * @param repository Bezwzględna ścieżka katalogu repozytorium.
 * @param argv Argumenty wiersza poleceń bez nazwy programu i skryptu.
 * @returns Kod zakończenia procesu.
 */
function run(repository: string, argv: readonly string[]): number {
  if (argv.includes("--check")) {
    if (isModuleCurrent(repository)) return 0;
    process.stderr.write("Moduł embedded-resources jest nieaktualny; należy uruchomić `bun run embed:resources`.\n");
    return 1;
  }
  process.stdout.write(generateModule(join(repository, "src")).source);
  return 0;
}

if (import.meta.main) {
  process.exitCode = run(resolve(import.meta.dir, ".."), process.argv.slice(2));
}

export {
  OUTPUT_RELATIVE_PATH,
  RESOURCE_PATTERNS,
  TEXT_EXTENSIONS,
  collectResources,
  generateModule,
  isModuleCurrent,
  renderModule,
  run,
};
export type { GeneratedModule, ResourceEntry };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
