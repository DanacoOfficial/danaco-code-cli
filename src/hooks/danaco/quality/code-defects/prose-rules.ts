// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Reguły treści komentarzy. Komentarz ma być zdaniem, które wyjaśnia cel i powód, więc odrzucane
// są spisy haseł bez orzeczenia, wyliczanki po dwukropku, mechaniczny szablon opisu modułu oraz
// słowa-obrazy i hybrydy językowe z konfiguracji. Sprawdzane są tylko komentarze pisane po
// polsku, bo rozpoznanie orzeczenia opiera się na słowniku polskim.

import type { CommentBlock } from "./comments.ts";
import { formOf, isFiniteVerb, isPolishWord } from "./polish.ts";
import type { Defect, DefectSettings } from "./types.ts";

// Cytaty, ścieżki i adresy nie są prozą komentarza, a ich słowa zafałszowałyby ocenę zdania.
// Wiersze nagłówka Danaco i znaczniki sekcji mają stały zapis bez orzeczenia i nie są prozą.
const FIXED_ROWS = /^\s*(?:\(c\) \d{4} Danaco Official\b|Danaco Code\s*$|Version: \d|-{3})/;

function proseText(block: CommentBlock): string {
  return block.lines
    .filter((row) => !FIXED_ROWS.test(row.text))
    .map((row) => row.text)
    .join(" ")
    .replace(/`[^`]*`/g, " ")
    .replace(/„[^”"]*[”"]|“[^”]*”|"[^"]*"|«[^»]*»/g, " ")
    .replace(/https?:\/\/\S+|\S*\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function words(text: string): string[] {
  return text.match(/\p{L}+/gu) ?? [];
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");
}

function excerpt(text: string): string {
  return text.length > 80 ? text.slice(0, 77) + "..." : text;
}

// Słowa angielskie często występują też w słowniku polskim („list”, „sum”), dlatego za polski
// uznawany jest dopiero tekst, który ma polską literę albo polskie słowo funkcyjne.
const POLISH_MARKERS = /[ąćęłńóśźż]|^(?:i|w|we|z|ze|na|do|się|nie|że|jest|są|oraz|dla|od|po|przez|jak|albo|lub|gdy|bo|o|u|za)$/i;

function isPolish(list: readonly string[]): boolean {
  const known = list.filter((word) => isPolishWord(word)).length;
  return known >= 2 && known * 2 >= list.length && list.some((word) => POLISH_MARKERS.test(word));
}

function hasVerb(list: readonly string[], settings: DefectSettings): boolean {
  return list.some((word) => isFiniteVerb(word, settings.verbWords));
}

// Wyliczanka to dwukropek, po którym stoi lista co najmniej trzech pozycji rozdzielonych
// przecinkami albo przecinkiem i spójnikiem przed ostatnią pozycją.
function isEnumeration(sentence: string): boolean {
  const colon = sentence.indexOf(":");
  if (colon < 0) return false;
  const tail = sentence.slice(colon + 1);
  const commas = (tail.match(/,/g) ?? []).length;
  return commas >= 2 || (commas >= 1 && /\s(?:i|oraz|albo|lub)\s/.test(tail));
}

/**
 * Zwraca trafienie spisu haseł: zdania bez orzeczenia albo wyliczanki po dwukropku bez
 * orzeczenia.
 */
function verblessDefect(block: CommentBlock, settings: DefectSettings): Defect | undefined {
  const text = proseText(block);
  if (!isPolish(words(text))) return undefined;
  for (const sentence of sentences(text)) {
    const list = words(sentence);
    if (list.length < settings.verblessMinWords || hasVerb(list, settings)) continue;
    const rule = isEnumeration(sentence) ? "enumeration-comment" : "verbless-comment";
    return { rule, severity: "deny", line: block.startLine, excerpt: excerpt(sentence) };
  }
  return undefined;
}

/**
 * Zwraca trafienie szablonu opisu modułu, powtarzanego mechanicznie w każdym pliku: zdanie
 * zaczynające się od „Odpowiada za” w opisie pod nagłówkiem albo para „Moduł X. Odpowiada za”.
 */
function moduleTemplateDefect(block: CommentBlock, moduleDescription: boolean): Defect | undefined {
  const text = proseText(block);
  const template = /(?:^|\.\s+)Moduł\b[^.]{0,150}\.\s+Odpowiada\s+za\b/.test(text);
  const responsible = moduleDescription && sentences(text).some((sentence) => /^Odpowiada\s+za\b/.test(sentence));
  if (!template && !responsible) return undefined;
  return { rule: "module-template", severity: "deny", line: block.startLine, excerpt: excerpt(text) };
}

/** Zwraca trafienie słowa-obrazu albo hybrydy z konfiguracji, także w formie odmienionej. */
function imageWordDefect(block: CommentBlock, settings: DefectSettings): Defect | undefined {
  const list = words(proseText(block));
  for (const phrase of settings.imageWords) {
    const parts = phrase.toLowerCase().split(/\s+/).filter((part) => part !== "");
    for (let start = 0; start + parts.length <= list.length; start++) {
      if (parts.every((part, offset) => formOf(list[start + offset] ?? "", part)))
        return { rule: "image-word", severity: "deny", line: block.startLine, excerpt: excerpt(phrase + ": " + list.slice(start, start + parts.length).join(" ")) };
    }
  }
  return undefined;
}

export { imageWordDefect, moduleTemplateDefect, verblessDefect };
