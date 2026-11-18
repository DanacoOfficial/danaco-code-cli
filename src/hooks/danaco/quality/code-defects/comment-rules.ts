// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł reguł komentarzy. Odpowiada za wykrywanie komentarzy urwanych, telegraficznych, zbyt
// długich, stojących w ciele funkcji oraz zakomentowanego kodu. Komentarze będące dyrektywami
// narzędzi (wyłączenia kontroli, adnotacje typów, znaczniki regionów) są pomijane we wszystkich
// regułach tego modułu.

import type { CommentBlock } from "./comments.ts";
import type { Defect, DefectSettings } from "./types.ts";

// --- Rozpoznanie dyrektyw narzędzi i treści komentarza ---
/** Początek komentarza będącego dyrektywą narzędzia, a nie tekstem do czytania. */
const TOOL_DIRECTIVE =
  /^\s*(?:noqa\b|type:|pragma\b|pylint:|mypy:|pyright:|nosec\b|fmt:|istanbul\b|c8\b|v8 ignore\b|eslint-|prettier-|biome-|deno-lint|@ts-|@jsx|@flow|region\b|endregion\b|#region|#endregion|<reference)/i;

/** Czy komentarz jest dyrektywą narzędzia (sprawdza pierwszy niepusty wiersz). */
function isDirective(block: CommentBlock): boolean {
  const first = block.lines.find((row) => row.text.trim() !== "");
  return first !== undefined && TOOL_DIRECTIVE.test(first.text);
}

/** Czy komentarz jest linią separatora sekcji (`---`). */
function isSectionRule(block: CommentBlock): boolean {
  return block.kind === "line" && block.lines.every((row) => /^\s*-{3,}/.test(row.text));
}

/** Zwraca tekst komentarza po złączeniu wierszy; wiersze z tagami (`@param`) są pomijane. */
function proseOf(block: CommentBlock): string {
  return block.lines
    .map((row) => row.text.trim())
    .filter((row) => row !== "" && !row.startsWith("@"))
    .join(" ");
}

/** Zwraca skrócony fragment tekstu do pokazania w komunikacie. */
function excerptOf(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? flat.slice(0, 77) + "..." : flat;
}

// --- Komentarz urwany ---
/** Znak kończący zdanie albo adres, po którym komentarz nie jest urwany. */
const SENTENCE_END = /(?:[.!?:;)\]"'`…]|https?:\/\/\S+)$/;

/** Zakończenie sugerujące niedokończone zdanie: przecinek, spójnik albo przyimek. */
const OPEN_ENDING =
  /(?:,|(?<![\p{L}\p{N}_])(?:i|oraz|albo|lub|że|ze|który|która|które|z|do|w|na|od|dla|o|bo|gdy|jeśli|aby|and|or|the|of|to|with)\s*)$/iu;

/** Zwraca trafienie, gdy komentarz kończy się przecinkiem, spójnikiem albo przyimkiem. */
function truncatedComment(block: CommentBlock): Defect | undefined {
  if (isDirective(block) || isSectionRule(block)) return undefined;
  const rows = block.lines.filter((row) => row.text.trim() !== "" && !row.text.trim().startsWith("@"));
  const last = rows[rows.length - 1];
  if (last === undefined) return undefined;
  const text = last.text.trim();
  if (SENTENCE_END.test(text) || !OPEN_ENDING.test(text)) return undefined;
  return { rule: "truncated-comment", severity: "deny", line: last.line, excerpt: excerptOf(text) };
}

// --- Komentarz telegraficzny ---
/** Deklaracja pod komentarzem dokumentującym: typ, funkcja, stała, pole albo metoda. */
const DECLARATION =
  /^\s*(?:export\s+|default\s+|declare\s+|abstract\s+|async\s+|public\s+|private\s+|protected\s+|readonly\s+|static\s+|override\s+|get\s+|set\s+)*(?:function\b|class\b|interface\b|type\b|enum\b|const\b|let\b|var\b|namespace\b|constructor\b|[\p{L}_$][\p{L}\p{N}_$]*\??\s*[:(<=]|\[)/u;

/** Czy po komentarzu dokumentującym (w wierszu `after`) stoi deklaracja. */
function documentsDeclaration(rows: readonly string[], endLine: number): boolean {
  for (let index = endLine; index < rows.length; index++) {
    const row = rows[index] ?? "";
    if (row.trim() === "") continue;
    return DECLARATION.test(row);
  }
  return false;
}

/**
 * Zwraca trafienie, gdy komentarz dokumentujący deklarację ma zbyt mało słów: do progu odmowy
 * odmowa, do progu ostrzeżenia ostrzeżenie. Dokumentacja Pythona jest zawsze przy deklaracji.
 */
function telegraphicComment(
  block: CommentBlock,
  rows: readonly string[],
  settings: DefectSettings,
  pythonDoc: boolean,
): Defect | undefined {
  if (block.kind !== "doc" || isDirective(block)) return undefined;
  const prose = proseOf(block);
  if (prose === "" && block.lines.some((row) => row.text.trim().startsWith("@"))) return undefined;
  if (!pythonDoc && !documentsDeclaration(rows, block.endLine)) return undefined;
  const count = (prose.match(/\p{L}+/gu) ?? []).length;
  const severity = count <= settings.telegraphicDeny ? "deny" : count <= settings.telegraphicWarn ? "warn" : undefined;
  if (severity === undefined) return undefined;
  return { rule: "telegraphic-comment", severity, line: block.startLine, excerpt: excerptOf(prose) };
}

// --- Długość komentarza i wiersza ---
/**
 * Zwraca trafienie, gdy komentarz blokowy albo pojedynczy wiersz `//` przekracza limit znaków.
 * Dokumentacja Pythona (docstring) nie podlega limitowi.
 */
function commentTooLong(block: CommentBlock, settings: DefectSettings, pythonDoc: boolean): Defect | undefined {
  if (isDirective(block) || (pythonDoc && block.kind === "doc")) return undefined;
  if (block.kind === "line") {
    const long = block.lines.find((row) => row.length > settings.commentLimit);
    return long === undefined
      ? undefined
      : { rule: "comment-too-long", severity: "deny", line: long.line, excerpt: excerptOf(long.text) };
  }
  const total = block.lines.reduce((sum, row) => sum + row.length, 0);
  return total > settings.commentLimit
    ? { rule: "comment-too-long", severity: "deny", line: block.startLine, excerpt: excerptOf(proseOf(block)) }
    : undefined;
}

/** Zwraca ostrzeżenia dla wierszy komentarza, których cały wiersz źródła jest dłuższy niż limit. */
function lineTooLong(block: CommentBlock, rows: readonly string[], settings: DefectSettings): Defect[] {
  if (isDirective(block)) return [];
  const found: Defect[] = [];
  for (const row of block.lines) {
    const source = rows[row.line - 1] ?? "";
    if (Array.from(source).length > settings.lineLimit)
      found.push({ rule: "comment-line-too-long", severity: "warn", line: row.line, excerpt: excerptOf(row.text) });
  }
  return found;
}

// --- Komentarz w logice ---
/**
 * Zwraca trafienie, gdy samodzielny komentarz liniowy albo blokowy (nie dokumentujący) stoi
 * w wierszu o głębokości nawiasów klamrowych co najmniej jeden. `depthAt` zwraca głębokość
 * przed wierszem.
 */
function commentInLogic(block: CommentBlock, depthAt: (line: number) => number): Defect | undefined {
  if (block.kind === "doc" || !block.standalone || isDirective(block) || isSectionRule(block)) return undefined;
  if (depthAt(block.startLine) < 1) return undefined;
  return { rule: "comment-in-logic", severity: "deny", line: block.startLine, excerpt: excerptOf(proseOf(block)) };
}

// --- Zakomentowany kod ---
/** Trzy kolejne wyrazy (litery) świadczą, że wiersz jest zdaniem, a nie kodem. */
const SENTENCE = /[\p{L}]{3,}\s+[\p{L}]{3,}\s+[\p{L}]{3,}/u;

/** Początek wiersza ze słowem kluczowym języka; taki wiersz nie jest zdaniem. */
const KEYWORD_START = /^\s*(?:return|await|const|let|var|import|export|throw|if|for|while|function|class|new|yield|else|switch|case|try|catch)\b/;

/** Znak składni kodu: średnik, nawias, klamra albo przypisanie. */
const SYNTAX = /[;(){}=]/;

/** Identyfikator, bez którego fragment nie jest kodem (sam średnik albo klamra to nie kod). */
const IDENTIFIER = /[\p{L}_$][\p{L}\p{N}_$]*/u;

/** Parser TypeScriptu wbudowany w środowisko uruchomieniowe; tworzony przy pierwszym użyciu. */
let transpiler: Bun.Transpiler | undefined;

/** Czy tekst daje się sparsować jako moduł, ciało funkcji albo ciało funkcji asynchronicznej. */
function parses(code: string): boolean {
  transpiler ??= new Bun.Transpiler({ loader: "ts" });
  const probes = [code, "function __probe__() {\n" + code + "\n}", "async function __probe__() {\n" + code + "\n}"];
  for (const probe of probes) {
    try {
      transpiler.transformSync(probe);
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

/**
 * Zwraca trafienie, gdy samodzielny blok komentarzy liniowych parsuje się jako kod: bez zdania,
 * z identyfikatorem i znakiem składni.
 */
function commentedOutCode(block: CommentBlock): Defect | undefined {
  if (block.kind !== "line" || !block.standalone || isDirective(block) || isSectionRule(block)) return undefined;
  const rows = block.lines.map((row) => row.text).filter((row) => row.trim() !== "");
  const code = rows.join("\n");
  if (code.trim().length < 4 || rows.some((row) => SENTENCE.test(row) && !KEYWORD_START.test(row))) return undefined;
  if (!SYNTAX.test(code) || !IDENTIFIER.test(code) || !parses(code)) return undefined;
  return { rule: "commented-out-code", severity: "deny", line: block.startLine, excerpt: excerptOf(code) };
}

export {
  commentInLogic,
  commentTooLong,
  commentedOutCode,
  isDirective,
  lineTooLong,
  proseOf,
  telegraphicComment,
  truncatedComment,
};
