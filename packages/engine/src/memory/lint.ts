// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/lint.ts
// Responsibility:   Moduł lint.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory/lint — kontrola treści zapisywanej do plików pamięci.
 *
 * Odpowiedzialność: moduł ocenia zapis pliku pamięci pod kątem znaków niewidocznych i znaków
 * sterujących w ścieżce oraz w treści, a także tekstu o kształcie znacznika kontekstu Code CLI.
 * Ścieżka z takim znakiem jest odrzucana zawsze; treść z takim znakiem albo ze znacznikiem
 * kontekstu jest odrzucana przy zapisie interaktywnym, a przy wyciągu w tle jest oczyszczana.
 *
 * Zależności: moduł nie korzysta z innych modułów produktu ani z bibliotek zewnętrznych.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Wywołujący kontrolę zapisu: tryb interaktywny odrzuca niedozwoloną treść, a tryb tła ją oczyszcza.
 */
type LintCaller = "interactive" | "background";

/**
 * Ustalenia kontroli treści: obecność znaków niewidocznych oraz obecność znaczników kontekstu.
 */
interface LintFindings {
  readonly hidden: boolean;
  readonly tags: boolean;
}

/**
 * Rozstrzygnięcie kontroli zapisu: treść dozwolona, treść oczyszczona wraz z ustaleniami albo
 * zapis odrzucony wraz z komunikatem i ustaleniami.
 */
type LintVerdict =
  | { readonly action: "allowed"; readonly content: string }
  | { readonly action: "stripped"; readonly content: string; readonly findings: LintFindings }
  | { readonly action: "refused"; readonly message: string; readonly findings: LintFindings };

/** ZWNJ, ZWJ i selektory wariantu tekstowego i graficznego są częścią pisma. */
const KEPT_CODE_POINTS: ReadonlySet<number> = new Set([0x200c, 0x200d, 0xfe0e, 0xfe0f]);
const HIDDEN_CLASS = /^[\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}]$/u;
const PATH_BREAKS = /[\p{Cc}\u2028\u2029]/u;

/**
 * Nazwy znaczników kontekstu Code CLI, których obecność w treści zapisu podlega kontroli.
 */
const CONTEXT_TAGS: readonly string[] = [
  "system-reminder",
  "system_reminder",
  "task-notification",
  "function_calls",
  "function_results",
  "tool_use_error",
  "persisted-output",
  "user-prompt-submit-hook",
  "command-name",
  "command-message",
  "command-args",
  "local-command-stdout",
  "teammate-message",
  "agent-message",
  "channel",
];
const TAG_PATTERN = new RegExp(`</?(?:${CONTEXT_TAGS.join("|")}|antml:[A-Za-z_]+)(?:\\s[^>]*)?>`, "giu");

function isHidden(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  if (KEPT_CODE_POINTS.has(code) || code === 9 || code === 10 || code === 13) return false;
  return HIDDEN_CLASS.test(char) || code < 32 || (code >= 127 && code <= 159);
}

function hiddenCharacters(text: string): string[] {
  return [...text].filter(isHidden);
}

function describeCharacters(chars: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const char of chars) {
    const code = "U+" + (char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return [...counts].map(([code, count]) => (count > 1 ? `${code} ×${count}` : code)).join(", ");
}

function contextTags(text: string): string[] {
  return [...text.matchAll(TAG_PATTERN)].map((match) => match[0]);
}

function findingsOf(text: string): LintFindings {
  return { hidden: hiddenCharacters(text).length > 0, tags: contextTags(text).length > 0 };
}

/** Tekst między znacznikami zostaje, usuwane są same znaczniki i znaki niewidoczne. */
function stripContent(text: string): string {
  return [...text].filter((char) => !isHidden(char)).join("").replace(TAG_PATTERN, "");
}

function pathRefusal(path: string): LintVerdict | undefined {
  const chars = [...path].filter((char) => isHidden(char) || PATH_BREAKS.test(char));
  if (chars.length === 0) return undefined;
  return {
    action: "refused",
    message: `This memory file's path contains invisible or control characters (${describeCharacters(chars)}). Name it without them and write the file again; nothing was written.`,
    findings: { hidden: true, tags: false },
  };
}

function contentRefusal(content: string, findings: LintFindings): LintVerdict {
  const parts: string[] = [];
  if (findings.hidden) parts.push(`invisible or control characters (${describeCharacters(hiddenCharacters(content))})`);
  if (findings.tags) parts.push(`text shaped like a harness tag (${contextTags(content).slice(0, 3).join(", ")}), which a memory file must not carry`);
  return { action: "refused", message: `This memory file's text contains ${parts.join(" and ")}. Remove that and write the file again; nothing was written.`, findings };
}

/**
 * Ocenia zapis pliku pamięci i rozstrzyga o jego dopuszczeniu, oczyszczeniu albo odmowie.
 * Ścieżka ze znakiem niewidocznym albo sterującym jest odrzucana niezależnie od wywołującego.
 * Treść z takimi znakami albo ze znacznikiem kontekstu jest odrzucana przy zapisie interaktywnym,
 * a przy wywołaniu w tle jest oczyszczana i przepuszczana.
 *
 * @param path Ścieżka zapisywanego pliku pamięci.
 * @param content Treść przeznaczona do zapisu.
 * @param caller Rodzaj wywołania: interaktywne albo w tle.
 * @returns Werdykt lintu: dopuszczenie, oczyszczenie z ustaleniami albo odmowa z komunikatem.
 */
function lintMemoryWrite(path: string, content: string, caller: LintCaller): LintVerdict {
  const refused = pathRefusal(path);
  if (refused !== undefined) return refused;
  const findings = findingsOf(content);
  if (!findings.hidden && !findings.tags) return { action: "allowed", content };
  if (caller === "interactive") return contentRefusal(content, findings);
  return { action: "stripped", content: stripContent(content), findings };
}

export { CONTEXT_TAGS, lintMemoryWrite, stripContent };
export type { LintCaller, LintFindings, LintVerdict };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
