// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł tekstu wyjścia poleceń. Odpowiada za czyszczenie wyjścia terminala (sekwencje ANSI,
// przerysowania, powtórzenia), cięcie na głowę i ogon, wybór wierszy błędów i filtrowanie
// oraz za procent postępu czytany z tekstu.

// --- Czyszczenie wyjścia terminala ---
/** Sekwencje sterujące terminala: CSI (kolory, kursor), OSC (tytuł okna), wybór zestawu znaków. */
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[()][A-Za-z0-9]|\x1b[@-Z\\-_=>]/g;

/** Usuwa sekwencje sterujące terminala; tekst bez znaku ESC wraca bez zmian. */
function stripAnsi(text: string): string {
  return text.includes("\x1b") ? text.replace(ANSI_RE, "") : text;
}

/**
 * Zwija przerysowania `\r` jak terminal: późniejszy odcinek nadpisuje początek wiersza (paski
 * postępu, `curl`); `\r\n` jest zwykłym końcem wiersza.
 */
function collapseCr(text: string): string {
  if (!text.includes("\r")) return text;
  const lines: string[] = [];
  for (let line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (line.includes("\r")) {
      let current = "";
      for (const part of line.split("\r")) current = part + current.slice(part.length);
      line = current;
    }
    lines.push(line);
  }
  return lines.join("\n");
}

/** Kolejne identyczne niepuste wiersze zamienia na `wiersz (×N)`; puste wiersze zostają osobno. */
function collapseRepeats(text: string, minimum = 2): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    let end = index + 1;
    if (line.trim() !== "") while (end < lines.length && lines[end] === line) end++;
    if (end - index >= minimum) out.push(line + " (×" + (end - index) + ")");
    else out.push(...lines.slice(index, end));
    index = end;
  }
  return out.join("\n");
}

/** Które kroki czyszczenia stosować. */
interface CleanOptions {
  ansi?: boolean;
  cr?: boolean;
  repeats?: boolean;
}

/** Stosuje włączone kroki czyszczenia (domyślnie wszystkie) w stałej kolejności. */
function cleanText(text: string, options: CleanOptions = {}): string {
  let result = text;
  if (options.ansi !== false) result = stripAnsi(result);
  if (options.cr !== false) result = collapseCr(result);
  return options.repeats !== false ? collapseRepeats(result) : result;
}

/** Czas trwania do wiersza wyniku: `<0.1s` poniżej 50 ms, inaczej jedno miejsce po kropce i `s`. */
function formatDurationCompact(milliseconds: number): string {
  return milliseconds < 50 ? "<0.1s" : (milliseconds / 1000).toFixed(1) + "s";
}

/** Czas w sekundach jako `hh:mm:ss` (całe sekundy). */
function hhmmss(seconds: number): string {
  const total = Math.floor(seconds);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return pad(Math.floor(total / 3600)) + ":" + pad(Math.floor((total % 3600) / 60)) + ":" + pad(total % 60);
}

// --- Cięcie na głowę i ogon ---
/** Wynik cięcia: głowa, ogon i liczba pominiętych wierszy. */
interface HeadTail {
  head: string;
  tail: string;
  omitted: number;
}

/**
 * Tekst w granicach `limit` wraca w całości; inaczej głowa (`headRatio` limitu) i ogon, cięte na
 * granicach wierszy, z liczbą pominiętych wierszy środka.
 */
function splitHeadTail(text: string, limit: number, headRatio = 0.375): HeadTail {
  if (text.length <= limit) return { head: text, tail: "", omitted: 0 };
  const headSize = Math.floor(limit * headRatio);
  const tailSize = limit - headSize;
  let head = text.slice(0, headSize);
  if (headSize < text.length && text[headSize] !== "\n" && head.includes("\n")) head = head.slice(0, head.lastIndexOf("\n"));
  const start = text.length - tailSize;
  let tail = text.slice(start);
  if (start > 0 && text[start - 1] !== "\n" && tail.includes("\n")) tail = tail.slice(tail.indexOf("\n") + 1);
  const middle = text.slice(head.length, text.length - tail.length).replace(/^\n+|\n+$/g, "");
  return { head, tail, omitted: middle === "" ? 0 : middle.split("\n").length };
}

// --- Wybór wierszy ---
/** Wzorzec wiersza z błędem (angielskie i polskie słowa kluczowe). */
const ERROR_RE =
  /\b(error|errors|fail|failed|failure|fatal|exception|traceback|panic|denied|cannot|unable|błąd|błędy|niepowodzenie)\b|\bnot found\b|command not found|No such file/i;

/** Zwraca wiersze tekstu pasujące do wzorca błędu. */
function errorLines(text: string): string[] {
  return text.split("\n").filter((line) => ERROR_RE.test(line));
}

/**
 * Wiersze pasujące do wzorca z `context` wierszami otoczenia; osobne odcinki rozdziela `--`;
 * liczba trafień ograniczona do `maxMatches`.
 */
function filterText(text: string, pattern: RegExp, context = 0, maxMatches = 2000): string {
  const lines = text.split("\n");
  const keep = new Set<number>();
  let matches = 0;
  lines.forEach((line, index) => {
    if (matches < maxMatches && pattern.test(line)) {
      matches++;
      for (let i = Math.max(0, index - context); i < Math.min(lines.length, index + context + 1); i++) keep.add(i);
    }
  });
  const out: string[] = [];
  let previous = -2;
  for (const index of [...keep].sort((a, b) => a - b)) {
    if (context > 0 && out.length > 0 && index !== previous + 1) out.push("--");
    out.push(lines[index] ?? "");
    previous = index;
  }
  return out.join("\n");
}

// --- Procent postępu z tekstu ---
/** Liczba z grupy 1 wyrażenia postępu: cyfry z opcjonalną częścią po kropce albo przecinku. */
const NUMBER_RE = /^\d+(?:[.,]\d+)?$/;

/**
 * Procent z ostatniego wiersza zawierającego `NN%` wśród ostatnich pięciu niepustych wierszy
 * każdego tekstu po kolei (plik postępu, potem koniec wyjścia); poza 0–100 pomijane.
 */
function percentFrom(...texts: string[]): number | null {
  for (const text of texts) {
    const lines = text.replace(/\r/g, "\n").split("\n").filter((line) => line.trim() !== "").slice(-5);
    for (const line of lines.reverse()) {
      const found = [...line.matchAll(/(\d{1,3}(?:\.\d+)?)\s*%/g)];
      const last = found[found.length - 1];
      if (last !== undefined) {
        const value = Number(last[1]);
        if (value >= 0 && value <= 100) return value;
      }
    }
  }
  return null;
}

/** Kompiluje `progress_regex`: puste, dłuższe niż `maxChars` albo niepoprawne daje `null`. */
function compileProgressRegex(source: string, maxChars: number): RegExp | null {
  if (source === "" || source.length > maxChars) return null;
  try {
    return new RegExp(source, "g");
  } catch {
    return null;
  }
}

/**
 * Procent z ostatniego trafienia wzorca: grupa 1 musi być liczbą (przecinek dopuszczony), wartość
 * ponad 100 daje 100; wzorzec bez grupy 1 nie niesie procentu.
 */
function regexPercent(text: string, pattern: RegExp): number | null {
  let last: number | null = null;
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
  for (const match of text.matchAll(global)) {
    if (match.length < 2) return null;
    const raw = match[1];
    if (raw !== undefined && NUMBER_RE.test(raw.trim())) last = Math.min(100, Number(raw.trim().replace(",", ".")));
  }
  return last;
}

// --- Wartość pary klucz=wartość ---
/**
 * Wartość do wiersza listy: w cudzysłowie, gdy pusta albo zawiera biały znak, `=` lub `"`;
 * wartość logiczna jako 1 albo 0.
 */
function kvValue(value: unknown): string {
  if (typeof value === "boolean") return value ? "1" : "0";
  const text = String(value);
  if (text === "" || /[\s="]/.test(text)) return '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") + '"';
  return text;
}

export {
  stripAnsi,
  collapseCr,
  collapseRepeats,
  cleanText,
  formatDurationCompact,
  hhmmss,
  splitHeadTail,
  errorLines,
  filterText,
  percentFrom,
  compileProgressRegex,
  regexPercent,
  kvValue,
};
export type { CleanOptions, HeadTail };
