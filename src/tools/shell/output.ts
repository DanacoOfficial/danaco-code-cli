// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł składania wyjścia polecenia. Odpowiada za odczyt stdout i stderr od przesunięć,
// czyszczenie, wybór wierszy według trybu i filtru oraz cięcie na głowę i ogon z jednym
// znacznikiem pominięcia; dodatkowo liczy procent postępu z końca plików wyjścia.

import { fileLines, fileMtime, rawTail, readWindow } from "./files.ts";
import { cleanText, collapseRepeats, errorLines, filterText, regexPercent, splitHeadTail } from "./text.ts";
import type { ShellSettings } from "./settings.ts";

// --- Opcje i wynik składania ---
/** Tryby wyjścia w wyniku. */
const OUTPUT_MODES = ["auto", "head_tail", "head", "tail", "stderr", "errors", "summary", "none"] as const;

/** Tryb wyjścia. */
type OutputMode = (typeof OUTPUT_MODES)[number];

/** Opcje składania: tryb, limit znaków, udział głowy, filtr wierszy, kroki czyszczenia. */
interface OutputOptions {
  mode: OutputMode;
  limit: number;
  headRatio: number;
  pattern: RegExp | null;
  context: number;
  ansi: boolean;
  cr: boolean;
  repeats: boolean;
  summaryLines: number;
  maxMatches: number;
}

/** Złożone wyjście: tekst, ucięcie, nowe przesunięcia, liczby wierszy i wierszy błędów. */
interface Output {
  text: string;
  truncated: boolean;
  stdoutOffset: number;
  stderrOffset: number;
  stdoutLines: number;
  stderrLines: number;
  errorCount: number;
}

/** Udział głowy narzucony przez tryb: `head` cała głowa, `tail` cały ogon. */
const HEAD_RATIO_BY_MODE: Partial<Record<OutputMode, number>> = { head: 1.0, tail: 0.0 };

/** Parametry odczytu plików i przesunięcia początkowe. */
interface ComposeInput {
  stdoutPath: string;
  stderrPath: string;
  merged: boolean;
  offsets?: [number, number];
  final?: boolean;
  readCap: number;
  readHead: number;
}

// --- Składanie wyjścia ---
/** Usuwa znaki nowego wiersza z początku i końca tekstu. */
function stripNewlines(text: string): string {
  return text.replace(/^\n+|\n+$/g, "");
}

/**
 * Tekst wyjścia według trybu: odczyt od przesunięć, czyszczenie, wybór wierszy, filtr, zwijanie
 * powtórzeń i cięcie; w miejscu cięcia stoi jeden wiersz `…[+<N>L, file=<ścieżki>]`. Pliki
 * wyjścia nie są zmieniane.
 */
function composeOutput(input: ComposeInput, options: OutputOptions): Output {
  const offsets = input.offsets ?? [0, 0];
  const final = input.final ?? true;
  const out: Output = {
    text: "",
    truncated: false,
    stdoutOffset: offsets[0],
    stderrOffset: offsets[1],
    stdoutLines: fileLines(input.stdoutPath),
    stderrLines: input.merged ? 0 : fileLines(input.stderrPath),
    errorCount: 0,
  };
  let skippedLines = 0;
  const clean = { ansi: options.ansi, cr: options.cr, repeats: false };
  const stdoutWindow = readWindow(input.stdoutPath, offsets[0], final, input.readCap, input.readHead);
  skippedLines += stdoutWindow.skipped;
  out.stdoutOffset = stdoutWindow.offset;
  const outText = stripNewlines(cleanText(stdoutWindow.text, clean));
  let errText = "";
  if (!input.merged) {
    const stderrWindow = readWindow(input.stderrPath, offsets[1], final, input.readCap, input.readHead);
    skippedLines += stderrWindow.skipped;
    out.stderrOffset = stderrWindow.offset;
    errText = stripNewlines(cleanText(stderrWindow.text, clean));
  }
  out.errorCount = errorLines(outText).length + errorLines(errText).length;
  const mode = options.mode;
  if (mode === "none") return out;
  let combined: string;
  if (mode === "stderr") combined = input.merged ? outText : errText;
  else if (mode === "errors") combined = [errText, errorLines(outText).join("\n")].filter((part) => part !== "").join("\n");
  else combined = [outText, errText].filter((part) => part !== "").join("\n");
  if (options.pattern !== null) combined = filterText(combined, options.pattern, options.context, options.maxMatches);
  if (options.repeats) combined = collapseRepeats(combined);
  combined = stripNewlines(combined);
  if (mode === "summary") {
    const lines = combined === "" ? [] : combined.split("\n");
    out.text = lines.slice(-options.summaryLines).join("\n");
    out.truncated = lines.length > options.summaryLines;
    return out;
  }
  const split = splitHeadTail(combined, options.limit, HEAD_RATIO_BY_MODE[mode] ?? options.headRatio);
  const omitted = split.omitted + skippedLines;
  if (omitted > 0) {
    const shown: Array<[boolean, string]> = [
      [outText !== "" && mode !== "stderr", input.stdoutPath],
      [errText !== "" && !input.merged, input.stderrPath],
    ];
    const files = shown.filter(([used]) => used).map(([, file]) => file).join(",") || input.stdoutPath;
    const marker = "…[+" + omitted + "L, file=" + files + "]";
    out.text = [split.head, marker, split.tail].filter((part) => part !== "").join("\n");
    out.truncated = true;
  } else {
    out.text = combined;
  }
  return out;
}

/** Domyślne opcje składania z ustawień podsystemu. */
function defaultOutputOptions(settings: ShellSettings): OutputOptions {
  const mode = (OUTPUT_MODES as readonly string[]).includes(settings.OUTPUT_MODE) ? (settings.OUTPUT_MODE as OutputMode) : "auto";
  return {
    mode,
    limit: Math.min(Math.max(0, Math.floor(settings.OUTPUT_MAX_CHARS)), settings.RESULT_MAX_CHARS),
    headRatio: Math.min(0.95, Math.max(0.05, settings.OUTPUT_HEAD_RATIO)),
    pattern: null,
    context: 0,
    ansi: settings.STRIP_ANSI,
    cr: settings.COLLAPSE_CR,
    repeats: settings.COLLAPSE_REPEATS,
    summaryLines: settings.SUMMARY_LINES,
    maxMatches: settings.FILTER_MATCH_MAX,
  };
}

// --- Procent postępu z plików wyjścia ---
/**
 * Procent z wyjścia: ostatnie trafienie wzorca w końcowych `window` bajtach stdout albo stderr;
 * wygrywa plik zapisany później.
 */
function outputPercent(stdoutPath: string, stderrPath: string, pattern: RegExp, window: number): number | null {
  let best: [number, number] | null = null;
  for (const file of new Set([stdoutPath, stderrPath])) {
    const value = regexPercent(rawTail(file, window), pattern);
    if (value !== null && (best === null || fileMtime(file) >= best[0])) best = [fileMtime(file), value];
  }
  return best === null ? null : best[1];
}

export { OUTPUT_MODES, composeOutput, defaultOutputOptions, outputPercent };
export type { OutputMode, OutputOptions, Output, ComposeInput };
