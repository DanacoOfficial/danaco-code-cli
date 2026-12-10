// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/i18n/tests/catalog.test.ts
// Responsibility:   Testy katalogów: zgodność kluczy en i pl, podstawianie parametrów, liczba mnoga, zapas angielski i odpowiedzi tak/nie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { isAffirmative } from "@danaco-code-cli/i18n/answers.ts";
import { activeLanguage, catalogKeys, createTranslator, t, translatorFor, useLanguage } from "@danaco-code-cli/i18n/catalog.ts";
import { SUPPORTED_LANGUAGES } from "@danaco-code-cli/i18n/language.ts";

const PLURAL_MARK = "#";

function baseOf(key: string): string {
  return key.split(PLURAL_MARK)[0] ?? key;
}

function baseKeys(keys: string[]): string[] {
  return [...new Set(keys.map(baseOf))].sort();
}

test("every language has the same message keys as English", () => {
  const english = baseKeys(catalogKeys("en"));
  for (const language of SUPPORTED_LANGUAGES) expect(baseKeys(catalogKeys(language))).toEqual(english);
});

test("every plural message has the other form in every language", () => {
  for (const language of SUPPORTED_LANGUAGES) {
    const keys = catalogKeys(language);
    const plurals = new Set(keys.filter((key) => key.includes(PLURAL_MARK)).map(baseOf));
    for (const base of plurals) expect(keys).toContain(base + PLURAL_MARK + "other");
  }
});

test("parameters are substituted and unknown placeholders are kept", () => {
  expect(createTranslator("en")("common.error", { message: "disk full" })).toBe("Error: disk full");
  expect(createTranslator("pl")("common.error", { message: "brak miejsca" })).toBe("Błąd: brak miejsca");
  expect(createTranslator("en")("common.error")).toBe("Error: {message}");
});

test("plural forms follow the rules of the language", () => {
  const en = createTranslator("en");
  const pl = createTranslator("pl");
  expect(en("files.count", { count: 1 })).toBe("1 file");
  expect(en("files.count", { count: 5 })).toBe("5 files");
  expect(pl("files.count", { count: 1 })).toBe("1 plik");
  expect(pl("files.count", { count: 3 })).toBe("3 pliki");
  expect(pl("files.count", { count: 5 })).toBe("5 plików");
  expect(pl("files.count", { count: 22 })).toBe("22 pliki");
});

test("the translator follows the environment and reports its language", () => {
  expect(translatorFor({ DANACO_CODE_CLI_LANGUAGE: "pl" })("common.cancelled")).toBe("Anulowano.");
  expect(translatorFor({}).language).toBe("en");
});

test("the process language set by useLanguage drives t", () => {
  const before = activeLanguage();
  useLanguage("pl");
  expect(t("common.cancelled")).toBe("Anulowano.");
  useLanguage("en");
  expect(t("common.cancelled")).toBe("Cancelled.");
  useLanguage(before);
});

test("an affirmative answer depends on the language and accepts y everywhere", () => {
  expect(isAffirmative("en", "yes")).toBe(true);
  expect(isAffirmative("en", "tak")).toBe(false);
  expect(isAffirmative("pl", "tak")).toBe(true);
  expect(isAffirmative("pl", "Y")).toBe(true);
  expect(isAffirmative("pl", "")).toBe(false);
  expect(isAffirmative("pl", "nie")).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
