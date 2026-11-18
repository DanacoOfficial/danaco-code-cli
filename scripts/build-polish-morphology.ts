// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Skrypt przygotowuje dane morfologii polskiej dla klasyfikatora wad kodowania. Silnik nie może
// zależeć od zewnętrznego programu Hunspell, dlatego reguły końcówek i wykaz słów słownika pl_PL
// przenosimy do jednego pliku tekstowego w UTF-8, który silnik wczytuje u siebie.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const source = process.argv[2] ?? "/usr/share/hunspell";
const target = process.argv[3] ?? join(import.meta.dir, "..", "src/hooks/danaco/quality/code-defects/polish-morphology.txt");
const decoder = new TextDecoder("iso-8859-2");
const affixes = decoder.decode(readFileSync(join(source, "pl_PL.aff")));
const words = decoder.decode(readFileSync(join(source, "pl_PL.dic")));

const rules: string[] = [];
for (const line of affixes.split("\n")) {
  const parts = line.trim().split(/\s+/);
  if (parts[0] === "SFX" && parts.length === 5) rules.push(["S", parts[1], parts[2], parts[3], parts[4]].join(" "));
}
const entries = words.split("\n").slice(1).map((line) => line.trim()).filter((line) => line !== "");
const header = [
  "# Dane morfologii polskiej: reguły końcówek (wiersze S) i słowa z flagami odmiany.",
  "# Źródło: słownik Hunspell pl_PL projektu sjp.pl (licencje GPL, LGPL, MPL, CC BY-SA),",
  "# przekształcony do UTF-8 skryptem scripts/build-polish-morphology.ts.",
];
writeFileSync(target, [...header, ...rules, ...entries].join("\n") + "\n");
console.log(`reguł: ${rules.length}, słów: ${entries.length}, plik: ${target}`);
