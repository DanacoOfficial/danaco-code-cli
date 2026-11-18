// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wykrywania wymyślonych oznaczeń i numeracji. Odpowiada za trzy rodzaje trafień w tekście:
// oznaczenie z myślnikiem (litery, myślnik, liczba), oznaczenie w pozycji etykiety (w nawiasie,
// na początku wiersza albo po rzeczowniku) oraz rzeczownik z numerem (krok, etap, decyzja…). Cytaty
// w znakach cudzysłowu i odwrotnych apostrofach są pomijane, a oznaczenia dozwolone pochodzą
// z ustawień. Moduł wykrywa też listy numerowane i oznaczenia w nazwach plików i identyfikatorów.

import type { DefectRule, DefectSettings } from "./types.ts";

// --- Trafienie w tekście ---
/** Trafienie w jednym wierszu tekstu: reguła i dopasowany fragment. */
interface LabelHit {
  rule: DefectRule;
  token: string;
}

// --- Budowa wzorców z ustawień ---
/** Zwraca wyrażenie dopasowujące słowo bez względu na wielkość liter, także z diakrytykami. */
function anyCase(word: string): string {
  return Array.from(word)
    .map((character) => {
      const lower = character.toLowerCase();
      const upper = character.toUpperCase();
      return lower === upper ? lower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "[" + lower + upper + "]";
    })
    .join("");
}

/** Jednostki, po których liczba nie jest numerem etykiety (czas, rozmiar, liczność). */
const UNITS =
  "%|(?:s|sek|sekund\\w*|ms|min|minut\\w*|h|godz\\w*|dni|dzień|MB|kB|KB|GB|znak\\w*|bajt\\w*|wiersz\\w*|razy|raz|elementów|pozycj\\w*|tokenów)(?![\\p{L}\\p{N}_])";

/** Oznaczenie z myślnikiem: do trzech wielkich liter, myślnik i do trzech cyfr. */
const HYPHEN_LABEL = /(?<![A-Za-z0-9_./#$-])[A-Z]{1,3}-\d{1,3}(?![A-Za-z0-9_-])/g;

/** Oznaczenie w nawiasie okrągłym albo kwadratowym, niepoprzedzone znakiem słowa. */
const BRACKETED_LABEL = /(?<![\p{L}\p{N}_])[([]\s*([A-Z]{1,2}-?\d{1,3})\s*[)\]]/gu;

/** Oznaczenie na początku wiersza z dwukropkiem, kropką, nawiasem albo myślnikiem. */
const LEADING_LABEL = /^\s*([A-Z]{1,2}-?\d{1,3})\s*[:.)–—-]\s/;

/** Buduje wzorzec rzeczownika i oznaczenia po nim („decyzja D14”, „faza A8”). */
function nounLabelPattern(nouns: readonly string[]): RegExp {
  const alternatives = nouns.map(anyCase).join("|");
  return new RegExp("(?<![\\p{L}\\p{N}_])(?:" + alternatives + ")\\s+([A-Z]{1,2}-?\\d{1,3})(?![\\p{L}\\p{N}_])", "gu");
}

/** Buduje wzorzec rzeczownika z liczbą („krok 3”), bez jednostek i numerów sekcji. */
function nounNumberPattern(nouns: readonly string[]): RegExp {
  const alternatives = nouns.map(anyCase).join("|");
  return new RegExp(
    "(?<![\\p{L}\\p{N}_])(?:" + alternatives + ")\\s+#?(\\d{1,3})(?![\\p{L}\\p{N}_])(?!\\.\\d)(?![\\d§])(?!\\s*(?:" + UNITS + "))",
    "gu",
  );
}

// --- Usuwanie cytatów ---
/** Zamienia na spacje fragmenty w odwrotnych apostrofach i cudzysłowach, bo to cytaty. */
function stripQuoted(text: string): string {
  return text
    .replace(/`[^`]*`/g, (found) => " ".repeat(found.length))
    .replace(/"[^"]*"/g, (found) => " ".repeat(found.length))
    .replace(/„[^”"]*[”"]/g, (found) => " ".repeat(found.length))
    .replace(/“[^”]*”/g, (found) => " ".repeat(found.length))
    .replace(/«[^»]*»/g, (found) => " ".repeat(found.length));
}

// --- Trafienia w wierszu tekstu ---
/** Czy oznaczenie jest na liście dozwolonych (porównanie bez względu na wielkość liter). */
function allowed(token: string, settings: DefectSettings): boolean {
  return settings.allowLabels.has(token.toUpperCase());
}

/** Zbiera trafienia trzech reguł oznaczeń w jednym wierszu tekstu. */
function labelHits(text: string, settings: DefectSettings): LabelHit[] {
  const clean = stripQuoted(text);
  const hits: LabelHit[] = [];
  for (const found of clean.matchAll(HYPHEN_LABEL))
    if (!allowed(found[0], settings)) hits.push({ rule: "label-with-hyphen", token: found[0] });
  const positional = [
    ...[...clean.matchAll(BRACKETED_LABEL)].map((found) => found[1] ?? ""),
    ...[...clean.matchAll(nounLabelPattern(settings.labelNouns))].map((found) => found[1] ?? ""),
  ];
  const leading = LEADING_LABEL.exec(clean);
  if (leading !== null) positional.push(leading[1] ?? "");
  for (const token of positional)
    if (token !== "" && !allowed(token, settings) && !hits.some((hit) => hit.token === token))
      hits.push({ rule: "label-in-position", token });
  for (const found of clean.matchAll(nounNumberPattern(settings.labelNouns))) hits.push({ rule: "noun-number", token: found[0] });
  return hits;
}

// --- Listy numerowane ---
/** Wiersz zaczynający się od numeru pozycji listy: `1.`, `2)` albo `(3)`. */
const NUMBERED_ITEM = /^\s*(?:\d{1,2}[.)]|\(\d{1,2}\))\s+\S/;

/**
 * Zwraca numery wierszy, w których zaczyna się lista numerowana o co najmniej `minimum` kolejnych
 * pozycjach. Wiersze podane jako para (numer wiersza, tekst).
 */
function numberedListStarts(rows: readonly { line: number; text: string }[], minimum: number): number[] {
  const starts: number[] = [];
  let run: number[] = [];
  const flush = (): void => {
    if (run.length >= minimum && run[0] !== undefined) starts.push(run[0]);
    run = [];
  };
  for (const row of rows) {
    if (NUMBERED_ITEM.test(row.text)) run.push(row.line);
    else flush();
  }
  flush();
  return starts;
}

// --- Nazwy plików i identyfikatorów ---
/** Dzieli nazwę na człony małymi literami: wielkość liter, cyfry, podkreślenia, myślniki. */
function nameParts(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/(\d)([A-Za-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_$.-]+/)
    .filter((part) => part !== "");
}

/**
 * Zwraca fragment nazwy z rzeczownika-etykiety i liczby (`step3`, `faza_2`; `phaseTwo` nie)
 * albo `undefined`, gdy nazwa takiego fragmentu nie ma.
 */
function labelledName(name: string, settings: DefectSettings): string | undefined {
  const parts = nameParts(name);
  for (let index = 0; index + 1 < parts.length; index++) {
    const noun = parts[index] ?? "";
    const number = parts[index + 1] ?? "";
    if (settings.identifierNouns.includes(noun) && /^\d{1,3}$/.test(number)) return noun + number;
  }
  return undefined;
}

/** Oznaczenie z myślnikiem na początku nazwy pliku (`d-12-notes`), niebędące dozwolonym. */
const FILE_NAME_CODE = /^([A-Za-z]{1,3}-\d{1,3})(?=[-_.]|$)/;

/** Zwraca fragment nazwy pliku, który jest wymyślonym oznaczeniem, albo `undefined`. */
function labelledFileName(baseName: string, settings: DefectSettings): string | undefined {
  const code = FILE_NAME_CODE.exec(baseName);
  if (code !== null && !allowed(code[1] ?? "", settings)) return code[1];
  return labelledName(baseName, settings);
}

export { labelHits, labelledFileName, labelledName, numberedListStarts, stripQuoted };
export type { LabelHit };
