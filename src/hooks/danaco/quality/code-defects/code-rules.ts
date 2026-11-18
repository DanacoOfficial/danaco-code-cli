// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł reguł kodu. Odpowiada za wykrywanie logów diagnostycznych, zaślepek (znaczniki prac
// i nieobsłużone gałęzie) oraz deklaracji o nazwach ogólnych albo zbudowanych z rzeczownika
// i liczby. Reguły działają na kodzie bez komentarzy i bez zawartości literałów, więc cytat
// w napisie albo komentarzu nie jest trafieniem.

import { labelledName, stripQuoted } from "./labels.ts";
import type { SourceStyle } from "./comments.ts";
import type { CommentBlock } from "./comments.ts";
import type { Defect, DefectSettings } from "./types.ts";

// --- Pomocnicze ---
/** Zwraca numer wiersza (od jedynki) dla pozycji w tekście. */
function lineOf(text: string, index: number): number {
  let line = 1;
  for (let at = text.indexOf("\n"); at !== -1 && at < index; at = text.indexOf("\n", at + 1)) line++;
  return line;
}

/** Zwraca skrócony wiersz do pokazania w komunikacie. */
function rowExcerpt(text: string, line: number): string {
  const row = (text.split("\n")[line - 1] ?? "").trim();
  return row.length > 80 ? row.slice(0, 77) + "..." : row;
}

// --- Logi diagnostyczne ---
/** Wywołanie logu diagnostycznego konsoli albo instrukcja zatrzymania debuggera. */
const DEBUG_LOG = /\bconsole\s*\.\s*(?:log|debug|trace)\s*\(|^[ \t]*debugger[ \t]*;?[ \t]*$/gm;

/** Zwraca trafienia logów diagnostycznych; pliki wyjścia terminala pomija wywołujący. */
function debugLogs(masked: string): Defect[] {
  return [...masked.matchAll(DEBUG_LOG)].map((found) => {
    const line = lineOf(masked, found.index ?? 0);
    return { rule: "debug-log", severity: "deny", line, excerpt: rowExcerpt(masked, line) };
  });
}

// --- Zaślepki ---
/** Znacznik niedokończonej pracy zapisany wielkimi literami. */
const WORK_MARKER = /(?<![\p{L}\p{N}_])(?:TODO|FIXME|XXX|HACK)(?![\p{L}\p{N}_])/u;

/** Zgłoszenie błędu o treści „not implemented” w kodzie. */
const NOT_IMPLEMENTED_THROW = /throw\s+new\s+\w*Error\s*\(\s*(["'`])[^"'`\n]*not\s+implemented/gi;

/** Zgłoszenie wyjątku Pythona o braku implementacji. */
const NOT_IMPLEMENTED_ERROR = /\bNotImplementedError\b/g;

/** Zwraca trafienia zaślepek: znaczniki prac w komentarzach i nieobsłużone gałęzie w kodzie. */
function placeholders(code: string, comments: readonly CommentBlock[], style: SourceStyle): Defect[] {
  const found: Defect[] = [];
  for (const block of comments)
    for (const row of block.lines)
      if (WORK_MARKER.test(stripQuoted(row.text)))
        found.push({ rule: "placeholder-marker", severity: "deny", line: row.line, excerpt: row.text.trim().slice(0, 80) });
  const pattern = style === "slash" ? NOT_IMPLEMENTED_THROW : NOT_IMPLEMENTED_ERROR;
  for (const match of code.matchAll(pattern)) {
    const line = lineOf(code, match.index ?? 0);
    found.push({ rule: "placeholder-marker", severity: "deny", line, excerpt: rowExcerpt(code, line) });
  }
  return found;
}

// --- Deklaracje ---
/** Deklaracja nazwy w kodzie TypeScriptu: zmienna, funkcja, klasa, interfejs, typ, wyliczenie. */
const SLASH_DECLARATION = /\b(?:const|let|var|function\*?|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g;

/** Deklaracja nazwy w kodzie Pythona: funkcja, klasa albo przypisanie na poziomie modułu. */
const HASH_DECLARATION = /^(?:[ \t]*(?:async\s+)?(?:def|class)\s+(\w+)|(\w+)\s*(?::[^=\n]+)?=(?!=))/gm;

/** Zwraca zadeklarowane nazwy razem z numerem wiersza. */
function declarations(masked: string, style: SourceStyle): { name: string; line: number }[] {
  const pattern = style === "slash" ? SLASH_DECLARATION : HASH_DECLARATION;
  return [...masked.matchAll(pattern)].map((found) => ({
    name: found[1] ?? found[2] ?? "",
    line: lineOf(masked, found.index ?? 0),
  }));
}

/** Zwraca trafienia nazw ogólnych (dokładne dopasowanie) i nazw z rzeczownika oraz liczby. */
function declarationDefects(masked: string, style: SourceStyle, settings: DefectSettings): Defect[] {
  const found: Defect[] = [];
  for (const item of declarations(masked, style)) {
    if (item.name === "") continue;
    const excerpt = rowExcerpt(masked, item.line);
    if (settings.genericNames.has(item.name)) found.push({ rule: "generic-name", severity: "deny", line: item.line, excerpt });
    else if (labelledName(item.name, settings) !== undefined)
      found.push({ rule: "identifier-with-label-noun", severity: "deny", line: item.line, excerpt });
  }
  return found;
}

export { debugLogs, declarationDefects, declarations, placeholders };
