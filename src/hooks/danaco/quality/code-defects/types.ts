// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy wykrywacza wad kodowania: reguły, trafienia i ustawienia grupy CODE_DEFECTS.

/** Nazwy reguł wykrywacza; każda opisuje jedną wadę kodowania modelu. */
type DefectRule =
  | "label-with-hyphen"
  | "label-in-position"
  | "noun-number"
  | "numbered-list-in-comment"
  | "identifier-with-label-noun"
  | "label-in-file-name"
  | "truncated-comment"
  | "telegraphic-comment"
  | "comment-in-logic"
  | "comment-too-long"
  | "comment-line-too-long"
  | "commented-out-code"
  | "debug-log"
  | "placeholder-marker"
  | "generic-name"
  | "verbless-comment"
  | "enumeration-comment"
  | "module-template"
  | "image-word"
  | "comment-share";

/** Lista wszystkich reguł, do walidacji nazw wyłączonych reguł i do iteracji. */
const DEFECT_RULES: readonly DefectRule[] = [
  "label-with-hyphen",
  "label-in-position",
  "noun-number",
  "numbered-list-in-comment",
  "identifier-with-label-noun",
  "label-in-file-name",
  "truncated-comment",
  "telegraphic-comment",
  "comment-in-logic",
  "comment-too-long",
  "comment-line-too-long",
  "commented-out-code",
  "debug-log",
  "placeholder-marker",
  "generic-name",
  "verbless-comment",
  "enumeration-comment",
  "module-template",
  "image-word",
  "comment-share",
];

type Severity = "deny" | "warn";

interface Defect {
  rule: DefectRule;
  severity: Severity;
  line: number;
  excerpt: string;
}

/** Ustawienia wykrywaczy odczytane z grupy zmiennych CODE_DEFECTS. */
interface DefectSettings {
  allowLabels: ReadonlySet<string>;
  disabled: ReadonlySet<string>;
  labelNouns: readonly string[];
  identifierNouns: readonly string[];
  genericNames: ReadonlySet<string>;
  telegraphicDeny: number;
  telegraphicWarn: number;
  commentLimit: number;
  lineLimit: number;
  numberedMin: number;
  verbWords: ReadonlySet<string>;
  imageWords: readonly string[];
  verblessMinWords: number;
  commentShareMax: number;
  commentShareMinChars: number;
  commentShareExisting: string;
}

export { DEFECT_RULES };
export type { Defect, DefectRule, DefectSettings, Severity };
