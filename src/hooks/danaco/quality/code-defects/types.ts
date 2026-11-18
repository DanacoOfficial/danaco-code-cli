// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów wykrywacza wad kodowania. Odpowiada za nazwy reguł, wagę trafienia, opis jednego
// trafienia oraz ustawienia wykrywaczy, czyli wartości odczytane z grupy zmiennych CODE_DEFECTS.

// --- Reguły i trafienia ---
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

/** Waga trafienia: `deny` odrzuca zapis, `warn` tylko ostrzega. */
type Severity = "deny" | "warn";

/** Jedno trafienie: reguła, waga, numer wiersza w sprawdzanej treści i fragment tekstu. */
interface Defect {
  rule: DefectRule;
  severity: Severity;
  line: number;
  excerpt: string;
}

// --- Ustawienia wykrywaczy ---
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
}

export { DEFECT_RULES };
export type { Defect, DefectRule, DefectSettings, Severity };
