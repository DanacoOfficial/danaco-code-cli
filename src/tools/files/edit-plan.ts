// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł planowania zmian narzędzia Edit. Odpowiada za operacje replace, lines i insert na buforze
// w pamięci: wzorce z tolerancją białych znaków, dopasowanie wcięć, wybór dopasowań, diagnozę
// braku dopasowania z najbliższym fragmentem oraz transakcyjne złożenie serii zmian.

import { ToolError } from "../tool.ts";
import { clip } from "./common.ts";
import { textLines } from "./diff.ts";
import { EditProblem, buildPattern, diagnose, lineStarts, listLines } from "./edit-diagnose.ts";
import type { PlanLimits } from "./edit-diagnose.ts";

// --- Operacja ---
/**
 * Jedna zmiana: `replace` (old→new), `lines` (zakres wierszy) albo `insert` (kotwica lub numer
 * wiersza).
 */
interface EditOperation {
  kind: string;
  old: string;
  new: string;
  replaceAll: boolean;
  expected: number | undefined;
  occurrence: number | undefined;
  regex: boolean;
  whitespace: string;
  wholeWord: boolean;
  onMissing: string;
  inLines: [number, number] | undefined;
  lineRange: [number, number] | undefined;
  anchor: string;
  after: boolean;
  atLine: number | undefined;
}

/** Operacja z wartościami domyślnymi nadpisanymi podanymi polami. */
function operation(partial: Partial<EditOperation> = {}): EditOperation {
  return { kind: "replace", old: "", new: "", replaceAll: false, expected: undefined, occurrence: undefined, regex: false, whitespace: "exact", wholeWord: false, onMissing: "error", inLines: undefined, lineRange: undefined, anchor: "", after: true, atLine: undefined, ...partial };
}

/** Zakres `[początek, koniec, tekst zastępczy]` na tekście roboczym. */
type Span = [number, number, string];

// --- Wcięcia ---
/** Wiodące białe znaki wiersza. */
function leading(line: string): string {
  return line.slice(0, line.length - line.replace(/^[ \t]+/, "").length);
}

/** Rodzaj wcięcia: `tabs`, `spaces` albo `mixed`. */
function indentKind(leads: string[]): string {
  const tabs = leads.some((lead) => lead.includes("\t"));
  const spaces = leads.some((lead) => lead.includes(" "));
  if (tabs && !spaces) return "tabs";
  return spaces && !tabs ? "spaces" : "mixed";
}

/** Dopasowanie wcięć `new_string`, gdy `old_string` miał inny rodzaj wcięcia niż fragment pliku. */
function reindent(text: string, old: string, matched: string): string {
  const oldLead = old.split("\n").filter((line) => line.trim() !== "").map(leading);
  const fileLead = matched.split("\n").filter((line) => line.trim() !== "").map(leading);
  const oldKind = indentKind(oldLead);
  const fileKind = indentKind(fileLead);
  let widths: number[];
  let convert: (line: string, width: number) => string;
  if (fileKind === "tabs" && oldKind === "spaces") {
    widths = oldLead.filter((lead) => lead !== "").map((lead) => lead.length);
    convert = (line, width) => {
      const lead = leading(line);
      return "\t".repeat(Math.floor(lead.length / width)) + " ".repeat(lead.length % width) + line.slice(lead.length);
    };
  } else if (fileKind === "spaces" && oldKind === "tabs") {
    widths = fileLead.filter((lead) => lead !== "").map((lead) => lead.length);
    convert = (line, width) => {
      const lead = leading(line);
      return " ".repeat(width * (lead.match(/\t/g) ?? []).length) + lead.replace(/\t/g, "") + line.slice(lead.length);
    };
  } else return text;
  const width = widths.length > 0 ? Math.min(...widths) : 4;
  return text.split("\n").map((line) => convert(line, width)).join("\n");
}

// --- Dopasowania i plan ---
/** Obszar tekstu dla `in_lines`; poza plikiem to `EditProblem`. */
function clipRegion(text: string, starts: number[], lines: [number, number] | undefined): [number, number] {
  if (lines === undefined) return [0, text.length];
  const total = textLines(text).length;
  const [first, last] = lines;
  if (first < 1 || last > total) throw new EditProblem("invalid_argument", "line range " + first + "–" + last + " is beyond the file (" + total + " lines).");
  return [starts[first - 1]!, last < starts.length ? starts[last]! : text.length];
}

/**
 * Dopasowania `old_string` w obszarze; brak albo niezgodność z `expected_count` to `EditProblem`.
 */
function findMatches(text: string, op: EditOperation, starts: number[], limits: PlanLimits): RegExpExecArray[] {
  const pattern = buildPattern(op);
  const [begin, end] = clipRegion(text, starts, op.inLines);
  const region = text.slice(0, end);
  pattern.lastIndex = begin;
  const matches: RegExpExecArray[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(region)) !== null) {
    if (match.index < begin) {
      pattern.lastIndex = match.index + 1;
      continue;
    }
    matches.push(match);
    if (match[0].length === 0) pattern.lastIndex++;
    if (matches.length >= limits.maxMatches) throw new EditProblem("limit", "more than " + limits.maxMatches + " matches found; narrow old_string or in_lines.");
  }
  if (matches.length === 0) {
    const [message, hint] = diagnose(text, op, limits);
    throw new EditProblem("no_match", message, hint);
  }
  if (op.expected !== undefined && matches.length !== op.expected)
    throw new EditProblem(matches.length > 0 ? "ambiguous" : "no_match", "expected " + op.expected + " matches (expected_count), found " + matches.length + " (lines " + listLines(starts, matches.map((m) => m.index), limits.listLines) + ").", "Fix expected_count or narrow old_string.");
  return matches;
}

/** Dopasowania do zamiany według `occurrence`, `replace_all` i `expected_count`. */
function chooseMatches(op: EditOperation, matches: RegExpExecArray[], starts: number[], limits: PlanLimits): RegExpExecArray[] {
  if (op.occurrence !== undefined) {
    if (op.occurrence > matches.length) throw new EditProblem("no_match", "occurrence=" + op.occurrence + ", but there are " + matches.length + " matches.", "Give occurrence from 1 to " + matches.length + ".");
    return [matches[op.occurrence - 1]!];
  }
  if (op.replaceAll || op.expected !== undefined || matches.length === 1) return matches;
  throw new EditProblem("ambiguous", matches.length + " matches found (lines " + listLines(starts, matches.map((m) => m.index), limits.listLines) + ").", "Add context to old_string or use occurrence, in_lines, replace_all, expected_count.");
}

/** Tekst zastępczy dla dopasowania: grupy regex albo `new_string` z dopasowaniem wcięć. */
function replacementFor(op: EditOperation, match: RegExpExecArray): string {
  if (op.regex) {
    return expandTemplate(op.new, match);
  }
  let replacement = op.new;
  if (op.whitespace === "indent" || op.whitespace === "normalize") {
    replacement = reindent(replacement, op.old, match[0]);
    if (op.whitespace === "normalize") {
      if (/^\s/.test(op.old)) replacement = replacement.replace(/^\s+/, "");
      if (/\s$/.test(op.old)) replacement = replacement.replace(/\s+$/, "");
    }
  }
  return replacement;
}

/**
 * Rozwija szablon `$1`, `$<name>`, `\\1`, `\\g<name>`, `$$` i `$&`; odwołanie do brakującej grupy
 * to błąd.
 */
function expandTemplate(template: string, match: RegExpExecArray): string {
  const unified = template.replace(/\\g<(\w+)>/g, "$$<$1>").replace(/\\(\d{1,2})/g, "$$$1");
  return unified.replace(/\$(\$|&|\d{1,2}|<(\w+)>)/g, (_whole, token: string, name: string | undefined) => {
    if (token === "$") return "$";
    if (token === "&") return match[0];
    if (name !== undefined) {
      const value = match.groups?.[name];
      if (value === undefined && !(match.groups !== undefined && name in match.groups)) throw new EditProblem("invalid_argument", "invalid new_string for regex: unknown group " + name + ".", "Write group references as $1 or $<name>.");
      return value ?? "";
    }
    const index = Number(token);
    if (index >= match.length) throw new EditProblem("invalid_argument", "invalid new_string for regex: group " + index + " does not exist.", "Write group references as $1 or $<name>.");
    return match[index] ?? "";
  });
}

/** Plan zmiany old→new; pusty `old_string` dla istniejącego pliku to `EditProblem`. */
function planReplace(text: string, op: EditOperation, limits: PlanLimits): Span[] {
  if (op.old === "") throw new EditProblem("invalid_argument", "old_string cannot be empty for an existing file.", "Use insert_after, insert_before or line_range; Write creates a new file.");
  const starts = lineStarts(text);
  return chooseMatches(op, findMatches(text, op, starts, limits), starts, limits).map((match): Span => [match.index, match.index + match[0].length, replacementFor(op, match)]);
}

/** Plan zastąpienia zakresu wierszy. */
function planLines(text: string, op: EditOperation): Span[] {
  const [first, last] = op.lineRange ?? [0, 0];
  const total = textLines(text).length;
  if (first < 1 || last > total) throw new EditProblem("invalid_argument", "line_range [" + first + "," + last + "] is beyond the file (" + total + " lines).", "Number lines from 1; read the file to check their count.");
  const starts = lineStarts(text);
  const begin = starts[first - 1]!;
  const end = last < starts.length ? starts[last]! : text.length;
  const block = text.slice(begin, end);
  let replacement = op.new;
  if (replacement !== "" && !replacement.endsWith("\n") && block.endsWith("\n")) replacement += "\n";
  return [[begin, end, replacement]];
}

/**
 * Indeks (od 0) wiersza z kotwicą insert_after/insert_before; kotwica musi wskazywać jeden wiersz.
 */
function anchorLine(text: string, lines: string[], op: EditOperation, limits: PlanLimits): number {
  const anchor = op.anchor.trim();
  const scope = op.atLine === undefined ? lines.map((_, index) => index) : op.atLine >= 1 && op.atLine <= lines.length ? [op.atLine - 1] : [];
  let hits = scope.filter((index) => lines[index]!.includes(anchor));
  const exact = hits.filter((index) => lines[index]!.trim() === anchor);
  if (exact.length === 1 && op.occurrence === undefined) hits = exact;
  if (hits.length === 0) {
    const [message, hint] = diagnose(text, { ...op, old: op.anchor, regex: false, whitespace: "exact" }, limits);
    throw new EditProblem("no_match", message.replace("old_string", "anchor"), hint);
  }
  if (op.occurrence !== undefined) {
    if (op.occurrence > hits.length) throw new EditProblem("no_match", "occurrence=" + op.occurrence + ", but there are " + hits.length + " lines with the anchor.");
    hits = [hits[op.occurrence - 1]!];
  }
  if (hits.length > 1) throw new EditProblem("ambiguous", "anchor appears in " + hits.length + " lines (" + hits.slice(0, limits.listLines).map((h) => String(h + 1)).join(", ") + ").", "Give a longer anchor, at_line or occurrence.");
  return hits[0]!;
}

/** Plan wstawienia względem kotwicy albo numeru wiersza. */
function planInsert(text: string, op: EditOperation, limits: PlanLimits): Span[] {
  const starts = lineStarts(text);
  const lines = textLines(text);
  let position: number;
  if (op.anchor !== "") {
    const index = anchorLine(text, lines, op, limits);
    position = op.after ? (index + 1 < starts.length ? starts[index + 1]! : text.length) : starts[index]!;
  } else {
    if (op.atLine === undefined || op.atLine < 1 || op.atLine > lines.length + 1) throw new EditProblem("invalid_argument", "at_line must be within 1…" + (lines.length + 1) + ".");
    position = op.atLine <= lines.length ? starts[op.atLine - 1]! : text.length;
  }
  if (position === text.length && text !== "" && !text.endsWith("\n")) return [[position, position, "\n" + op.new.replace(/\n+$/, "")]];
  return [[position, position, op.new.endsWith("\n") ? op.new : op.new + "\n"]];
}

/** Plan zmiany według rodzaju operacji. */
function plan(text: string, op: EditOperation, limits: PlanLimits): Span[] {
  return op.kind === "lines" ? planLines(text, op) : op.kind === "insert" ? planInsert(text, op, limits) : planReplace(text, op, limits);
}

/** Nakłada zakresy od końca tekstu. */
function splice(text: string, spans: Span[]): string {
  let out = text;
  for (const [start, end, replacement] of [...spans].sort((a, b) => b[0] - a[0] || b[1] - a[1])) out = out.slice(0, start) + replacement + out.slice(end);
  return out;
}

// --- Seria zmian ---
/** Wynik serii zmian: tekst, liczby zamian i numery pominiętych zmian. */
interface AppliedEdits {
  text: string;
  counts: number[];
  skipped: number[];
}

/** Nakładające się zmiany trybu independent to błąd argumentu. */
function rejectOverlaps(planned: [number, number, string, number][]): void {
  const ordered = [...planned].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (let index = 1; index < ordered.length; index++) {
    const previous = ordered[index - 1]!;
    const current = ordered[index]!;
    if (current[0] < previous[1]) throw new ToolError("invalid_argument", "changes " + (previous[3] + 1) + " and " + (current[3] + 1) + " overlap on the same fragment (apply=independent).", "Use apply=sequential or disjoint fragments.");
  }
}

/** Zgłasza niepowodzenia serii: pojedyncza zmiana zwraca swój błąd, wsad wskazuje numer zmiany. */
function raiseFailures(failures: [number, EditProblem][], total: number, batch: boolean, messageMax: number, hintMax: number): never {
  const [firstIndex, first] = failures[0]!;
  if (!batch) throw new ToolError(first.code, clip(first.message, messageMax), clip(first.hint, hintMax));
  const numbers = failures.slice(0, 8).map(([n]) => String(n + 1)).join(", ");
  throw new ToolError(first.code, clip("Zero changes written; change " + numbers + " of " + total + " does not match. Change " + (firstIndex + 1) + ": " + first.message, messageMax), clip(first.hint, hintMax));
}

/** Stosuje serię zmian na buforze; niepowodzenie rzuca błąd narzędzia (zero zmian na dysku). */
function computeEdits(work: string, ops: EditOperation[], apply: string, batch: boolean, limits: PlanLimits, messageMax: number, hintMax: number): AppliedEdits {
  const failures: [number, EditProblem][] = [];
  const skipped: number[] = [];
  const counts: number[] = [];
  let result = work;
  const planned: [number, number, string, number][] = [];
  ops.forEach((op, number) => {
    let spans: Span[];
    try {
      spans = plan(apply === "independent" ? work : result, op, limits);
    } catch (failure) {
      if (!(failure instanceof EditProblem)) throw failure;
      if (op.onMissing === "skip" && failure.code === "no_match") {
        skipped.push(number);
        counts.push(0);
        return;
      }
      failures.push([number, failure]);
      return;
    }
    counts.push(spans.length);
    if (apply === "independent") planned.push(...spans.map(([s, e, r]): [number, number, string, number] => [s, e, r, number]));
    else result = splice(result, spans);
  });
  if (failures.length > 0) raiseFailures(failures, ops.length, batch, messageMax, hintMax);
  if (apply === "independent") {
    rejectOverlaps(planned);
    result = splice(work, planned.map(([s, e, r]): Span => [s, e, r]));
  }
  return { text: result, counts, skipped };
}

export { EditProblem, anchorLine, buildPattern, computeEdits, diagnose, lineStarts, operation, plan, reindent, splice };
export type { AppliedEdits, EditOperation, PlanLimits, Span };
