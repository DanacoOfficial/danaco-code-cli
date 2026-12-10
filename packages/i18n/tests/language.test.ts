// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/i18n/tests/language.test.ts
// Responsibility:   Testy wyboru języka: pierwszeństwo zmiennej produktu, kolejność zmiennych systemowych i język domyślny.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { normalizeLanguage, resolveLanguage } from "@danaco-code-cli/i18n/language.ts";

test("English is the default when nothing names a language", () => {
  expect(resolveLanguage({})).toBe("en");
});

test("the product variable wins over the system locale", () => {
  expect(resolveLanguage({ DANACO_CODE_CLI_LANGUAGE: "pl", LANG: "en_US.UTF-8" })).toBe("pl");
  expect(resolveLanguage({ DANACO_CODE_CLI_LANGUAGE: "en", LANG: "pl_PL.UTF-8" })).toBe("en");
});

test("an unsupported product choice gives English and does not fall through to LANG", () => {
  expect(resolveLanguage({ DANACO_CODE_CLI_LANGUAGE: "de", LANG: "pl_PL.UTF-8" })).toBe("en");
});

test("LC_ALL outranks LC_MESSAGES, which outranks LANG", () => {
  expect(resolveLanguage({ LC_ALL: "pl_PL.UTF-8", LANG: "en_US.UTF-8" })).toBe("pl");
  expect(resolveLanguage({ LC_MESSAGES: "en_GB", LANG: "pl_PL" })).toBe("en");
  expect(resolveLanguage({ LANG: "pl_PL.UTF-8" })).toBe("pl");
});

test("an empty variable is treated as unset", () => {
  expect(resolveLanguage({ DANACO_CODE_CLI_LANGUAGE: "", LANG: "pl_PL.UTF-8" })).toBe("pl");
});

test("locale spellings normalize to a supported code", () => {
  expect(normalizeLanguage("pl-PL")).toBe("pl");
  expect(normalizeLanguage("PL")).toBe("pl");
  expect(normalizeLanguage("en_US.UTF-8@euro")).toBe("en");
  expect(normalizeLanguage("C")).toBeUndefined();
  expect(normalizeLanguage("POSIX")).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
