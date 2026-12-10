// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/i18n/src/answers.ts
// Responsibility:   Rozpoznanie odpowiedzi twierdzącej na pytanie tak/nie w języku komunikatów; angielskie „y” jest przyjmowane w każdym języku.
// Dependencies:     moduł language.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Language } from "./language.ts";

/** Pierwsze litery odpowiedzi twierdzącej w danym języku. */
const AFFIRMATIVE_INITIALS: Readonly<Record<Language, readonly string[]>> = {
  en: ["y"],
  pl: ["t", "y"],
};

/** Zwraca `true`, gdy odpowiedź zaczyna się literą odpowiedzi twierdzącej języka. */
function isAffirmative(language: Language, answer: string): boolean {
  const initial = answer.trim().toLowerCase().charAt(0);
  return initial !== "" && AFFIRMATIVE_INITIALS[language].includes(initial);
}

export { isAffirmative };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
