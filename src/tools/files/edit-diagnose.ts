// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wzorców i diagnozy narzędzia Edit. Odpowiada za wzorce old_string z tolerancją białych
// znaków, problem zmiany z kodem błędu, limity planowania oraz diagnozę braku dopasowania
// (CRLF, białe znaki, wielkość liter, najbliższy fragment pliku).

import { clip } from "./common.ts";
import { opcodes, textLines } from "./diff.ts";
import type { EditOperation } from "./edit-plan.ts";
import { escapeRegex } from "./glob.ts";

// --- Problem i limity ---
/** Zmiana nie daje się zastosować; `code` to kod błędu narzędzia. */
class EditProblem extends Error {
  readonly code: string;
  readonly hint: string;
  /** Tworzy błąd z kodem, komunikatem i podpowiedzią. */
  constructor(code: string, message: string, hint = "") {
    super(message);
    this.name = "EditProblem";
    this.code = code;
    this.hint = hint;
  }
}

/** Limity planowania: największa liczba dopasowań i wierszy w komunikacie. */
interface PlanLimits {
  maxMatches: number;
  listLines: number;
  closestMinRatio: number;
  closestScanLines: number;
}

// --- Wzorce ---
/** Pozycje początków wierszy w tekście. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index++) if (text[index] === "\n") starts.push(index + 1);
  return starts;
}

/** Wzorzec dla `old_string` w trybie białych znaków: exact, normalize, trailing albo indent. */
function whitespacePattern(old: string, mode: string): string {
  if (mode === "exact") return escapeRegex(old);
  if (mode === "normalize") return old.split(/\s+/).filter((token) => token !== "").map(escapeRegex).join("\\s+");
  const lines = old.split("\n");
  if (mode === "trailing") return lines.map((line) => escapeRegex(line.replace(/[ \t\r]+$/, ""))).join("[ \\t\\r]*\\n");
  return lines.map((line, number) => {
    const stripped = line.replace(/^[ \t]+/, "");
    let lead = number > 0 || stripped !== line ? "[ \\t]*" : "";
    if (number === 0 && stripped !== line) lead = "^[ \\t]*";
    return lead + escapeRegex(stripped.replace(/\r$/, ""));
  }).join("\\n");
}

/** Wyrażenie dla operacji replace (MULTILINE); puste ciało albo błędny regex to `EditProblem`. */
function buildPattern(op: EditOperation): RegExp {
  let body = op.regex ? op.old : whitespacePattern(op.old, op.whitespace);
  if (body === "") throw new EditProblem("invalid_argument", "old_string is empty after whitespace normalisation.");
  if (op.wholeWord) body = "(?<!\\w)(?:" + body + ")(?!\\w)";
  try {
    return new RegExp(body, "gm");
  } catch (failure) {
    throw new EditProblem("invalid_argument", "invalid regular expression: " + (failure as Error).message + ".", "Fix the pattern or set regex=false.");
  }
}

// --- Diagnoza braku dopasowania ---
/** Numer wiersza dla pozycji w tekście. */
function lineOf(starts: number[], position: number): number {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (starts[mid]! <= position) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Lista numerów wierszy pozycji (do `limit`, potem `…`). */
function listLines(starts: number[], positions: number[], limit: number): string {
  return positions.slice(0, limit).map((p) => String(lineOf(starts, p))).join(", ") + (positions.length > limit ? "…" : "");
}

/** Powód i wskazówka, gdy `old_string` pasuje po złagodzeniu porównania białych znaków. */
function whitespaceReason(text: string, op: EditOperation): [string, string] {
  for (const mode of ["trailing", "indent", "normalize"]) {
    let found: RegExpExecArray | null;
    try {
      found = buildPattern({ ...op, whitespace: mode }).exec(text);
    } catch {
      continue;
    }
    if (found !== null) {
      const tabs = found[0].includes("\t") !== op.old.includes("\t");
      return ["matches after ignoring whitespace differences" + (tabs ? " (tabs instead of spaces or the reverse)" : ""), "Set whitespace=" + mode + " or point at the lines with line_range."];
    }
  }
  return ["", ""];
}

/** Podobieństwo dwóch napisów (odpowiednik SequenceMatcher.ratio na znakach). */
function ratio(a: string, b: string): number {
  if (a.length + b.length === 0) return 1;
  const codes = opcodes([...a], [...b]);
  let matches = 0;
  for (const [tag, i1, i2] of codes) if (tag === "equal") matches += i2 - i1;
  return (2 * matches) / (a.length + b.length);
}

/**
 * Najbliższy fragment pliku: `[pierwszy, ostatni, procent, wiersz różnicy, kolumna, wiersz pliku]`.
 */
function closest(lines: string[], oldLines: string[], limits: PlanLimits): [number, number, number, number, number, string] | undefined {
  const candidates = lines.slice(0, limits.closestScanLines).map((line) => line.trim());
  const meaningful = oldLines.map((line) => line.trim()).filter((line) => line !== "");
  if (candidates.length === 0 || meaningful.length === 0) return undefined;
  const key = meaningful.reduce((best, line) => (line.length > best.length ? line : best), "");
  let bestRatio = 0;
  let bestIndex = -1;
  candidates.forEach((line, index) => {
    if (line === "") return;
    const quick = (2 * Math.min(line.length, key.length)) / (line.length + key.length);
    if (quick <= bestRatio) return;
    const value = ratio(key, line);
    if (value > bestRatio) {
      bestRatio = value;
      bestIndex = index;
    }
  });
  if (bestIndex < 0 || bestRatio * 100 < limits.closestMinRatio) return undefined;
  const strippedOld = oldLines.map((line) => line.trim());
  const offset = Math.max(0, strippedOld.indexOf(key));
  const start = Math.max(0, bestIndex - offset);
  const end = Math.min(lines.length, start + Math.max(1, oldLines.length));
  const window = candidates.slice(start, end);
  const percent = Math.floor(ratio(strippedOld.join("\n"), window.join("\n")) * 100);
  for (let index = 0; index < Math.min(strippedOld.length, window.length); index++) {
    const want = strippedOld[index]!;
    const have = window[index]!;
    if (want !== have) {
      let column = Math.min(want.length, have.length);
      for (let c = 0; c < Math.min(want.length, have.length); c++) if (want[c] !== have[c]) {
        column = c;
        break;
      }
      return [start + 1, end, percent, start + index + 1, column + 1, lines[start + index] ?? ""];
    }
  }
  return [start + 1, end, percent, 0, 0, ""];
}

/** Powód braku dopasowania i wskazówka (CRLF, białe znaki, wielkość liter, najbliższy fragment). */
function diagnose(text: string, op: EditOperation, limits: PlanLimits): [string, string] {
  if (op.regex) return ["regular expression does not match any fragment of the file.", "Check the pattern; the MULTILINE flag is on."];
  const flat = op.old.replace(/\r\n/g, "\n");
  let reason = "";
  let hint = "";
  if (flat !== op.old && text.includes(flat)) reason = "old_string contains CRLF while the file has LF line endings";
  else if (op.whitespace === "exact") [reason, hint] = whitespaceReason(text, op);
  if (reason === "" && new RegExp(escapeRegex(op.old), "i").test(text)) reason = "differs only in letter case";
  const near = closest(textLines(text), textLines(op.old), limits);
  let message = "no match for old_string";
  if (reason !== "") message += "; " + reason;
  if (near !== undefined) {
    const [first, last, percent, number, column, shown] = near;
    message += ". Closest fragment: lines " + first + "–" + last + " (" + percent + "%)";
    if (number > 0) message += "; first difference in line " + number + ", column " + column + ": «" + clip(shown, 70) + "»";
    if (hint === "") hint = "Use line_range=[" + first + "," + last + "] or fix old_string according to the file.";
  }
  return [message + ".", hint !== "" ? hint : "Read the current fragment of the file and fix old_string."];
}

export { EditProblem, buildPattern, diagnose, lineOf, lineStarts, listLines, whitespacePattern };
export type { PlanLimits };
