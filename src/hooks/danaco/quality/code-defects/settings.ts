// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Ustawienia wykrywaczy powstają z grupy zmiennych CODE_DEFECTS w jednym miejscu, żeby
// klasyfikator wyjścia modelu i testy oceniały treść według tych samych progów i list.

import { readGroup } from "../../../../config/index.ts";
import type { EnvSource } from "../../../../config/index.ts";
import { CODE_DEFECTS } from "./keys.ts";
import type { DefectSettings } from "./types.ts";

function defectSettings(env: EnvSource): DefectSettings {
  const values = readGroup(CODE_DEFECTS, env);
  return {
    allowLabels: new Set(values.ALLOW_LABELS.map((label) => label.toUpperCase())),
    disabled: new Set(values.DISABLED_RULES),
    labelNouns: values.LABEL_NOUNS,
    identifierNouns: values.IDENTIFIER_NOUNS,
    genericNames: new Set(values.GENERIC_NAMES),
    telegraphicDeny: values.TELEGRAPHIC_DENY_WORDS,
    telegraphicWarn: values.TELEGRAPHIC_WARN_WORDS,
    commentLimit: values.COMMENT_LIMIT,
    lineLimit: values.LINE_LIMIT,
    numberedMin: values.NUMBERED_LIST_MIN,
    verbWords: new Set(values.VERB_WORDS.map((word) => word.toLowerCase())),
    imageWords: values.IMAGE_WORDS,
    verblessMinWords: values.VERBLESS_MIN_WORDS,
    commentShareMax: values.COMMENT_SHARE_MAX,
    commentShareMinChars: values.COMMENT_SHARE_MIN_CHARS,
    commentShareExisting: values.COMMENT_SHARE_EXISTING,
  };
}

export { defectSettings };
