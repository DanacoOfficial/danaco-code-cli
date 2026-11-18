// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Grupa zmiennych CODE_DEFECTS: tryb pracy, wyłączone reguły, dozwolone oznaczenia, progi
// długości i liczby słów, listy nazw i ścieżek oraz narzędzia podlegające kontroli. Wszystkie
// wartości domyślne leżą w tej grupie.

import { defineGroup } from "../../../../config/index.ts";

// --- Grupa zmiennych CODE_DEFECTS ---
/**
 * Grupa zmiennych CODE_DEFECTS: tryb pracy, wyłączone reguły, dozwolone oznaczenia, progi, listy
 * nazw i ścieżek oraz narzędzia podlegające kontroli. Każda zmienna ma opis nad swoim polem.
 */
const CODE_DEFECTS = defineGroup("CODE_DEFECTS", {
  /** Tryb pracy: `off`, `observe` (dziennik bez odmowy) albo `enforce`. */
  MODE: { kind: "string", fallback: "enforce" },
  /** Nazwy reguł wyłączonych z kontroli; reszta reguł działa bez zmian. */
  DISABLED_RULES: { kind: "list", fallback: [] },
  /** Oznaczenia dozwolone w tekście: standardy techniczne i warstwy pamięci podręcznej. */
  ALLOW_LABELS: {
    kind: "list",
    fallback: [
      "T0",
      "T1",
      "T2",
      "BM25",
      "S256",
      "UTF-8",
      "UTF-16",
      "UTF-32",
      "SHA-1",
      "SHA-224",
      "SHA-256",
      "SHA-384",
      "SHA-512",
      "AES-128",
      "AES-192",
      "AES-256",
    ],
  },
  /** Przedrostki ścieżek wyłączonych z kontroli. */
  EXEMPT_PATHS: { kind: "list", fallback: [] },
  /** Przedrostki repozytoriów ze standardem Danaco Code (komentarz w logice, długość wiersza). */
  STANDARD_REPOS: { kind: "list", fallback: ["/danaco-nexus/danaco-projects/danaco-code/"] },
  /** Nazwy plików, którym wolno pisać na standardowe wyjście terminala. */
  CLI_OUTPUT_FILES: { kind: "list", fallback: ["cli.ts"] },
  /** Nazwy ogólne zakazane w deklaracjach (dokładne dopasowanie). */
  GENERIC_NAMES: {
    kind: "list",
    fallback: ["foo", "bar", "baz", "stuff", "things", "doStuff", "myFunc", "handleIt"],
  },
  /** Rzeczowniki, po których numer albo oznaczenie tworzy wymyśloną etykietę. */
  LABEL_NOUNS: {
    kind: "list",
    fallback: [
      "decyzja",
      "decyzji",
      "decyzję",
      "krok",
      "kroku",
      "kroków",
      "etap",
      "etapu",
      "etapie",
      "faza",
      "fazy",
      "fazie",
      "punkt",
      "punktu",
      "pkt",
      "zadanie",
      "zadania",
      "wymaganie",
      "wymagania",
      "ustalenie",
      "ustalenia",
      "wątek",
      "wątku",
      "sprawa",
      "sprawy",
      "uwaga",
      "uwagi",
      "reguła",
      "reguły",
      "zasada",
      "zasady",
      "step",
      "phase",
      "stage",
      "part",
      "task",
      "item",
      "decision",
      "rule",
      "point",
      "issue",
      "finding",
      "requirement",
    ],
  },
  /** Rzeczowniki, po których liczba w nazwie identyfikatora albo pliku jest wadą. */
  IDENTIFIER_NOUNS: {
    kind: "list",
    fallback: ["step", "phase", "stage", "part", "task", "item", "variant", "krok", "etap", "faza", "zadanie", "wariant"],
  },
  /** Największa liczba słów komentarza dokumentującego, przy której zapis jest odrzucany. */
  TELEGRAPHIC_DENY_WORDS: { kind: "number", fallback: 2 },
  /** Największa liczba słów komentarza dokumentującego, przy której jest ostrzeżenie. */
  TELEGRAPHIC_WARN_WORDS: { kind: "number", fallback: 4 },
  /** Największa liczba znaków komentarza blokowego albo wiersza komentarza liniowego. */
  COMMENT_LIMIT: { kind: "number", fallback: 350 },
  /** Największa długość wiersza komentarza w repozytorium ze standardem, w znakach. */
  LINE_LIMIT: { kind: "number", fallback: 100 },
  /** Najmniejsza liczba kolejnych pozycji, od której lista numerowana jest wadą. */
  NUMBERED_LIST_MIN: { kind: "number", fallback: 2 },
  /**
   * Formy osobowe zapisane w słowniku bez odmiany oraz łącznik „to”; liczą się jako orzeczenie
   * zdania.
   */
  VERB_WORDS: {
    kind: "list",
    fallback: ["jest", "są", "był", "była", "było", "byli", "były", "będzie", "będą", "ma", "mają", "może", "mogą", "trzeba", "należy", "można", "wolno", "warto", "to"],
  },
  /** Słowa-obrazy i hybrydy językowe odrzucane w komentarzach, podane w formie podstawowej. */
  IMAGE_WORDS: {
    kind: "list",
    fallback: ["odbicie", "most", "koperta", "lustro", "przepływ pionowy", "zabicie", "nasłuch", "worker", "teammate", "uchwyt kolegi", "start powłoki"],
  },
  /**
   * Najmniejsza liczba słów zdania, od której brak orzeczenia jest wadą (krótsze ocenia reguła
   * telegraficzna).
   */
  VERBLESS_MIN_WORDS: { kind: "number", fallback: 3 },
  /** Największy udział komentarzy w znakach pliku, jak w walidatorze style_guard. */
  COMMENT_SHARE_MAX: { kind: "number", fallback: 0.2 },
  /** Najmniejsza długość pliku w znakach, od której liczy się udział komentarzy. */
  COMMENT_SHARE_MIN_CHARS: { kind: "number", fallback: 600 },
  /** Wartość `no-increase` przepuszcza edycję istniejącego pliku, która nie zwiększa udziału komentarzy. */
  COMMENT_SHARE_EXISTING: { kind: "string", fallback: "strict" },
  /** Największa liczba pozycji w komunikacie odmowy. */
  MAX_REPORTED: { kind: "number", fallback: 10 },
  /** Narzędzia zapisu plików podlegające kontroli treści. */
  WRITE_TOOLS: {
    kind: "list",
    fallback: [
      "Write",
      "Edit",
      "MultiEdit",
      "mcp__Danaco__Write",
      "mcp__Danaco__Edit",
      "mcp__danaco-files-mcp__danaco_write",
      "mcp__danaco-files-mcp__danaco_edit",
    ],
  },
  /** Narzędzia commitu, których pole `message` podlega kontroli. */
  COMMIT_TOOLS: { kind: "list", fallback: ["mcp__Danaco__GitCommit"] },
  /** Narzędzia powłoki, w których polecenia `git commit` podlegają kontroli. */
  SHELL_TOOLS: { kind: "list", fallback: ["Bash", "mcp__Danaco__Bash"] },
  /** Nazwa pliku dziennika obserwacji w katalogu stanu hooków. */
  OBSERVATIONS_FILE: { kind: "string", fallback: "code-defects-observations.jsonl" },
});

export { CODE_DEFECTS };
