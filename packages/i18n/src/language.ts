// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/i18n/src/language.ts
// Responsibility:   Wybór języka komunikatów: zmienna DANACO_CODE_CLI_LANGUAGE (także z ustawienia `language`), potem LC_ALL, LC_MESSAGES i LANG, domyślnie angielski.
// Dependencies:     moduły config/env, config/group, config/environment.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { envOptional } from "@danaco-code-cli/config/env.ts";
import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import type { EnvSource } from "@danaco-code-cli/config/environment.ts";
import { defineGroup, readHead } from "@danaco-code-cli/config/group.ts";

/** Języki, dla których produkt ma katalog komunikatów. */
const SUPPORTED_LANGUAGES = ["en", "pl"] as const;

/** Kod języka obsługiwanego przez produkt. */
type Language = (typeof SUPPORTED_LANGUAGES)[number];

/** Język użyty, gdy żadne źródło nie wskazuje języka obsługiwanego. */
const DEFAULT_LANGUAGE: Language = "en";

/** Zmienna główna `DANACO_CODE_CLI_LANGUAGE`; ustawienie `language` w pliku ustawień daje tę samą zmienną. */
const LANGUAGE = defineGroup("LANGUAGE", {});

/** Zmienne systemowe w kolejności pierwszeństwa ustalonej przez POSIX. */
const LOCALE_VARIABLES = ["LC_ALL", "LC_MESSAGES", "LANG"] as const;

/**
 * Sprowadza zapis języka (`pl`, `pl_PL.UTF-8`, `pl-PL`, `PL`) do kodu obsługiwanego; zwraca `undefined`
 * dla języka bez katalogu oraz dla wartości `C` i `POSIX`.
 */
function normalizeLanguage(value: string | undefined): Language | undefined {
  if (value === undefined) return undefined;
  const code = value.trim().toLowerCase().split(/[_.@-]/)[0] ?? "";
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(code) ? (code as Language) : undefined;
}

/**
 * Wyznacza język komunikatów. Jawny wybór produktu ma pierwszeństwo; wartość nieobsługiwana w nim
 * nie przechodzi do zmiennych systemowych, tylko daje język domyślny.
 */
function resolveLanguage(env: EnvSource = processEnvironment()): Language {
  const chosen = readHead(LANGUAGE, env);
  if (chosen !== undefined) return normalizeLanguage(chosen) ?? DEFAULT_LANGUAGE;
  for (const name of LOCALE_VARIABLES) {
    const value = envOptional(env, name);
    if (value === undefined) continue;
    return normalizeLanguage(value) ?? DEFAULT_LANGUAGE;
  }
  return DEFAULT_LANGUAGE;
}

export { DEFAULT_LANGUAGE, LANGUAGE, SUPPORTED_LANGUAGES, normalizeLanguage, resolveLanguage };
export type { Language };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
