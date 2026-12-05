// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tools/config/env-example.ts
// Responsibility:   Generuje plik .env.example z wykazu zmiennych środowiska produktu (rodzaj, wartość domyślna, ograniczenia, opis) oraz sprawdza jego zgodność z kodem.
// Dependencies:     moduł config/registry, config/registry-data, config/vendor-variables; node:fs, node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { REGISTRY_ENTRIES } from "@danaco-code-cli/config/registry-data.ts";
import type { RegistryEntry } from "@danaco-code-cli/config/registry.ts";
import { isVendorVariable } from "@danaco-code-cli/config/vendor-variables.ts";

/** Nazwa pliku wzoru zmiennych w korzeniu repozytorium. */
const EXAMPLE_FILE = ".env.example";

/** Najdłuższy opis jednej zmiennej w pliku wzoru (znaki); dłuższy opis jest skracany do pierwszego zdania. */
const DESCRIPTION_LIMIT = 200;

/** Nazwa sekcji dla wpisów bez zakładki. */
const OTHER_SECTION = "Pozostałe";

/** Wiersze nagłówka pliku wzoru (składnia komentarza `#`). */
const HEADER: readonly string[] = [
  "# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.",
  "# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl",
  "# https://github.com/DanacoOfficial | support@danaco-group.pl",
  "#",
  "# Module:           .env.example",
  "# Responsibility:   Wzór zmiennych środowiska produktu bez wartości; plik powstaje z wykazu poleceniem `bun tools/config/env-example.ts --write`.",
  "# Dependencies:     brak",
  "# Author:           Danaco Official",
  "# Version:          1.1.0, 2026-12-05",
  "# License:          see the LICENSE file or https://www.danaco-group.pl",
  "",
  "# Wzór zmiennych środowiska produktu. Wartości sekretów leżą poza repozytorium (magazyn sekretów środowiska uruchomieniowego).",
  "# Przed każdą zmienną stoi opis: rodzaj, wartość domyślna albo status wymaganej, ograniczenia i pierwsze zdanie opisu. Zmienna pusta jest",
  "# traktowana jak nieustawiona. Zmienne bez przedrostka DANACO_CODE_CLI_ mają nazwy narzucone przez dostawcę Code CLI (opis w docs/environment.md).",
  "",
];

/** Wiersze stopki pliku wzoru. */
const FOOTER: readonly string[] = [
  "# Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.",
  "# Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl",
  "# Support: support@danaco-group.pl",
];

/**
 * Zwraca pierwsze zdanie opisu, skrócone do limitu, w jednym wierszu.
 *
 * @param text Pełny opis zmiennej.
 * @returns Jednowierszowy skrót opisu.
 */
function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const end = flat.search(/\.(?:\s|$)/);
  const sentence = end >= 0 ? flat.slice(0, end + 1) : flat;
  return sentence.length > DESCRIPTION_LIMIT ? `${sentence.slice(0, DESCRIPTION_LIMIT - 1).trimEnd()}…` : sentence;
}

/**
 * Opisuje rodzaj, wartość domyślną i ograniczenia wpisu wykazu.
 *
 * @param entry Wpis wykazu.
 * @returns Jednowierszowy opis po polsku.
 */
function describeEntry(entry: RegistryEntry): string {
  const kinds = { string: "tekst", number: "liczba", boolean: "przełącznik", list: "lista rozdzielona przecinkami" } as const;
  const parts: string[] = [kinds[entry.kind]];
  if (entry.required === true) parts.push("wymagana");
  else if (entry.sensitive === true) parts.push("sekret, bez wartości domyślnej w repozytorium");
  else if (entry.fallback === null) parts.push("bez wartości domyślnej");
  else parts.push(`domyślna: ${JSON.stringify(entry.fallback)}`);
  if (entry.range !== undefined) parts.push(`zakres: ${entry.range.join("–")}`);
  if (entry.allowed !== undefined) parts.push(`dozwolone: ${entry.allowed.join(", ")}`);
  if (isVendorVariable(entry.name)) parts.push("nazwa narzucona przez dostawcę Code CLI");
  return parts.join("; ");
}

/**
 * Składa treść pliku `.env.example` z wpisów wykazu, pogrupowanych według zakładek.
 *
 * @param entries Wpisy wykazu.
 * @returns Treść pliku zakończona znakiem nowego wiersza.
 */
function renderEnvExample(entries: readonly RegistryEntry[]): string {
  const sections = new Map<string, RegistryEntry[]>();
  for (const entry of entries) {
    const key = entry.tab ?? OTHER_SECTION;
    sections.set(key, [...(sections.get(key) ?? []), entry]);
  }
  const lines: string[] = [...HEADER];
  for (const section of [...sections.keys()].sort((left, right) => left.localeCompare(right, "en"))) {
    lines.push(`# === ${section} ===`, "");
    for (const entry of sections.get(section) ?? []) {
      lines.push(`# ${describeEntry(entry)}`, `# ${firstSentence(entry.description)}`, `${entry.name}=`, "");
    }
  }
  lines.push(...FOOTER, "");
  return lines.join("\n");
}

/**
 * Wykonuje polecenie narzędzia: bez opcji wypisuje treść, `--write` zapisuje plik, `--check` porównuje plik z treścią wygenerowaną.
 *
 * @param argv Argumenty polecenia.
 * @returns Kod zakończenia: 0 przy powodzeniu, 1 gdy plik jest nieaktualny w trybie `--check`.
 */
function main(argv: readonly string[]): number {
  const rendered = renderEnvExample(REGISTRY_ENTRIES);
  const target = join(resolve(import.meta.dir, "..", ".."), EXAMPLE_FILE);
  if (argv.includes("--write")) {
    writeFileSync(target, rendered, "utf8");
    return 0;
  }
  if (argv.includes("--check")) {
    if (readFileSync(target, "utf8") === rendered) return 0;
    process.stderr.write(".env.example jest nieaktualny: uruchom `bun tools/config/env-example.ts --write`.\n");
    return 1;
  }
  process.stdout.write(rendered);
  return 0;
}

export { describeEntry, firstSentence, renderEnvExample };

if (import.meta.main) process.exit(main(process.argv.slice(2)));

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
