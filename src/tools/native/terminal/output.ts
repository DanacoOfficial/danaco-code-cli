// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: output (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przetwarza wyjście polecenia wiersz po wierszu w stałej pamięci, czyszcząc
//   sekwencje terminala, zwijając powtórzenia i utrzymując widoki początku, końca, błędów oraz trafień
//   filtra, a następnie składa treść wyniku w wybranym trybie w granicach budżetu znaków.
// Zależności: brak zależności zewnętrznych poza środowiskiem wykonawczym.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Nazwa strumienia wyjścia polecenia: standardowe wyjście albo standardowe wyjście błędów. */
type StreamName = "stdout" | "stderr";

/** Tryb składania treści wyniku z zebranego wyjścia polecenia. */
type OutputMode = "auto" | "head_tail" | "head" | "tail" | "stderr" | "errors" | "summary" | "none";

/** Pełny zbiór dostępnych trybów składania treści wyniku. */
const OUTPUT_MODES: readonly OutputMode[] = ["auto", "head_tail", "head", "tail", "stderr", "errors", "summary", "none"];

const ANSI_PATTERN = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[()][A-Za-z0-9]|\u001b[@-Z\\-_=>]/g;

/** Wiersz z błędem: słowa kluczowe narzędzi budowania i testów po angielsku i po polsku. */
const ERROR_PATTERN =
  /\b(?:error|errors|failed|failure|fatal|exception|traceback|panic|denied|cannot|unable|undefined reference)\b|\bFAIL\b|[✗✖]|\bnot found\b|No such file|\bbłąd\b|\bbłędy\b|nie znaleziono|niepowodzenie|brak dostępu|\bodmowa\b/i;

/** Wiersz podsumowania z zerową liczbą błędów nie jest błędem. */
const NO_ERROR_PATTERN = /\b0\s+(?:errors?|failed|failures?|fail|błędów)\b/i;

const SEPARATOR = "--";
const OMISSION = "…";

/** Czyści wiersz wyjścia: sekwencje terminala, znak BOM, przerysowania powrotem karetki i spacje końcowe. */
function cleanLine(line: string): string {
  let text = line.includes("\u001b") ? line.replace(ANSI_PATTERN, "") : line;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.includes("\r")) text = text.split("\r").findLast((part) => part !== "") ?? "";
  return text.trimEnd();
}

/**
 * Rozstrzyga, czy wiersz wyjścia należy traktować jako wiersz błędu: zawiera słowo kluczowe błędu
 * i nie jest wierszem podsumowania o zerowej liczbie błędów.
 *
 * @param line Pojedynczy wiersz wyjścia polecenia.
 * @returns Prawda, gdy wiersz jest wierszem błędu.
 */
function isErrorLine(line: string): boolean {
  return ERROR_PATTERN.test(line) && !NO_ERROR_PATTERN.test(line);
}

/** Wiersz wyjścia opatrzony kolejnym numerem porządkowym w strumieniu zebranego wyjścia. */
interface NumberedLine {
  index: number;
  text: string;
}

/** Początek wyjścia w granicach budżetu znaków. */
class HeadBuffer {
  readonly lines: NumberedLine[] = [];
  #chars = 0;
  #full = false;
  readonly #budget: number;

  constructor(budget: number) {
    this.#budget = budget;
  }

  add(line: NumberedLine): void {
    if (this.#full) return;
    if (this.#chars + line.text.length + 1 > this.#budget) {
      this.#full = true;
      return;
    }
    this.lines.push(line);
    this.#chars += line.text.length + 1;
  }
}

/** Koniec wyjścia w granicach budżetu znaków; starsze wiersze są wypierane. */
class TailBuffer {
  #lines: NumberedLine[] = [];
  #chars = 0;
  #start = 0;
  readonly #budget: number;

  constructor(budget: number) {
    this.#budget = budget;
  }

  add(line: NumberedLine): void {
    this.#lines.push(line);
    this.#chars += line.text.length + 1;
    while (this.#chars > this.#budget && this.#lines.length - this.#start > 1) {
      this.#chars -= (this.#lines[this.#start]?.text.length ?? 0) + 1;
      this.#start += 1;
    }
    if (this.#start > 512) {
      this.#lines = this.#lines.slice(this.#start);
      this.#start = 0;
    }
  }

  get lines(): NumberedLine[] {
    return this.#lines.slice(this.#start);
  }
}

/** Wiersze pasujące do wzorca wraz z otoczeniem; po wyczerpaniu budżetu zlicza już tylko trafienia. */
class MatchBuffer {
  readonly lines: NumberedLine[] = [];
  hits = 0;
  #chars = 0;
  #after = 0;
  #recent: NumberedLine[] = [];
  readonly #matches: (line: string) => boolean;
  readonly #context: number;
  readonly #budget: number;

  constructor(matches: (line: string) => boolean, context: number, budget: number) {
    this.#matches = matches;
    this.#context = context;
    this.#budget = budget;
  }

  #keep(line: NumberedLine): void {
    if (this.#chars > this.#budget) return;
    this.lines.push(line);
    this.#chars += line.text.length + 1;
  }

  add(line: NumberedLine): void {
    if (this.#matches(line.text)) {
      this.hits += 1;
      for (const earlier of this.#recent) this.#keep(earlier);
      this.#recent = [];
      this.#keep(line);
      this.#after = this.#context;
    } else if (this.#after > 0) {
      this.#after -= 1;
      this.#keep(line);
    } else if (this.#context > 0) {
      this.#recent.push(line);
      if (this.#recent.length > this.#context) this.#recent.shift();
    }
  }
}

/** Opcje zbieracza wyjścia procesu: najwyższa liczba znaków bufora widoku oraz pozostałe limity zbierania. */
interface CollectorOptions {
  /** Najwyższa liczba znaków każdego bufora widoku. */
  budget: number;
  dedupe: boolean;
  filter: RegExp | null;
  filterContext: number;
  errorContext: number;
  summary: readonly RegExp[];
  progress: RegExp | null;
  /** Zegar monotoniczny w milisekundach; ogranicza częstość notatek postępu. */
  now(): number;
  onProgress(note: string): void;
}

const PROGRESS_INTERVAL_MS = 500;

/**
 * Przetwarza wyjście polecenia wiersz po wierszu w stałej pamięci: czyści, zwija powtórzenia, zlicza
 * i utrzymuje widoki (początek, koniec, stderr, błędy, trafienia filtra) oraz postęp i podsumowanie.
 */
class Collector {
  lines = 0;
  chars = 0;
  stderrLines = 0;
  percent: number | null = null;
  readonly head: HeadBuffer;
  readonly tail: TailBuffer;
  readonly stderrTail: TailBuffer;
  readonly errors: MatchBuffer;
  readonly matches: MatchBuffer | null;
  readonly summaryHits: (string | null)[];
  readonly #options: CollectorOptions;
  #pending: { stream: StreamName; text: string; count: number } | null = null;
  #lastNote = Number.NEGATIVE_INFINITY;

  constructor(options: CollectorOptions) {
    this.#options = options;
    this.head = new HeadBuffer(options.budget);
    this.tail = new TailBuffer(options.budget);
    this.stderrTail = new TailBuffer(options.budget);
    this.errors = new MatchBuffer(isErrorLine, options.errorContext, options.budget);
    const filter = options.filter;
    this.matches = filter === null ? null : new MatchBuffer((line) => filter.test(line), options.filterContext, options.budget);
    this.summaryHits = options.summary.map(() => null);
  }

  /** Przyjmuje surowy wiersz strumienia. */
  accept(stream: StreamName, raw: string): void {
    const text = cleanLine(raw);
    this.#observe(text);
    const pending = this.#pending;
    if (this.#options.dedupe && pending !== null && pending.stream === stream && pending.text === text && text !== "") {
      pending.count += 1;
      return;
    }
    this.#flush();
    this.#pending = { stream, text, count: 1 };
  }

  /** Zamyka przetwarzanie: przekazuje do widoków ostatni wstrzymany wiersz. */
  finish(): void {
    this.#flush();
  }

  /** Czy widok początku zawiera całe wyjście. */
  get complete(): boolean {
    return this.head.lines.length === this.lines;
  }

  #observe(text: string): void {
    this.#options.summary.forEach((pattern, position) => {
      const match = pattern.exec(text);
      if (match !== null) this.summaryHits[position] = match[0];
    });
    const progress = this.#options.progress;
    if (progress !== null) {
      const value = Number(progress.exec(text)?.[1]);
      if (Number.isFinite(value) && value !== this.percent) {
        this.percent = value;
        this.#options.onProgress(value + "%");
      }
      return;
    }
    const now = this.#options.now();
    if (text === "" || now - this.#lastNote < PROGRESS_INTERVAL_MS) return;
    this.#lastNote = now;
    this.#options.onProgress(text.slice(0, 200));
  }

  #flush(): void {
    const pending = this.#pending;
    if (pending === null) return;
    this.#pending = null;
    const line: NumberedLine = { index: this.lines, text: pending.count > 1 ? pending.text + " (×" + pending.count + ")" : pending.text };
    this.lines += 1;
    this.chars += line.text.length + 1;
    this.head.add(line);
    this.tail.add(line);
    this.errors.add(line);
    this.matches?.add(line);
    if (pending.stream === "stderr") {
      this.stderrLines += 1;
      this.stderrTail.add(line);
    }
  }
}

/** Złożona treść wyniku: tekst do przedstawienia oraz liczba pominiętych znaków wyjścia. */
interface Body {
  text: string;
  /** Liczba znaków wyjścia, których treść wyniku nie zawiera. */
  omitted: number;
}

/** Wybiera z początku albo z końca tyle całych wierszy, ile mieści budżet znaków. */
function fitLines(lines: readonly NumberedLine[], budget: number, side: "head" | "tail"): NumberedLine[] {
  const ordered = side === "head" ? lines : lines.toReversed();
  const kept: NumberedLine[] = [];
  let used = 0;
  for (const line of ordered) {
    used += line.text.length + 1;
    if (used > budget + 1) break;
    kept.push(line);
  }
  return side === "head" ? kept : kept.reverse();
}

/** Łączy wiersze w tekst; przerwę w numeracji oznacza wierszem odstępu. */
function joinLines(lines: readonly NumberedLine[], gap: string): string {
  const parts: string[] = [];
  let previous = -1;
  for (const line of lines) {
    if (previous >= 0 && line.index > previous + 1) parts.push(gap);
    parts.push(line.text);
    previous = line.index;
  }
  return parts.join("\n");
}

function trimBlank(lines: NumberedLine[]): NumberedLine[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]?.text === "") start += 1;
  while (end > start && lines[end - 1]?.text === "") end -= 1;
  return lines.slice(start, end);
}

function shownChars(lines: readonly NumberedLine[]): number {
  return lines.reduce((sum, line) => sum + line.text.length + 1, 0);
}

function bodyOf(collector: Collector, lines: NumberedLine[], gap: string): Body {
  const kept = trimBlank(lines);
  return { text: joinLines(kept, gap), omitted: Math.max(0, collector.chars - shownChars(lines)) };
}

function headTail(collector: Collector, budget: number): Body {
  const head = fitLines(collector.head.lines, Math.floor((budget * 3) / 8), "head");
  const last = head.at(-1)?.index ?? -1;
  const tail = fitLines(collector.tail.lines, budget - shownChars(head) - 2, "tail").filter((line) => line.index > last);
  return bodyOf(collector, [...head, ...tail], OMISSION);
}

/** Buduje treść wyniku w wybranym trybie w granicach budżetu znaków; tryb `auto` rozstrzyga wywołujący. */
function renderBody(collector: Collector, mode: Exclude<OutputMode, "auto">, budget: number): Body {
  if (mode === "none" || mode === "summary") return { text: "", omitted: 0 };
  if (collector.matches !== null) return bodyOf(collector, fitLines(collector.matches.lines, budget, "head"), SEPARATOR);
  if (mode === "stderr") return bodyOf(collector, fitLines(collector.stderrTail.lines, budget, "tail"), OMISSION);
  if (mode === "errors" && collector.errors.hits > 0) return bodyOf(collector, fitLines(collector.errors.lines, budget, "head"), SEPARATOR);
  if (collector.complete && collector.chars <= budget + 1) return bodyOf(collector, collector.head.lines, OMISSION);
  if (mode === "head") return bodyOf(collector, fitLines(collector.head.lines, budget, "head"), OMISSION);
  if (mode === "head_tail") return headTail(collector, budget);
  return bodyOf(collector, fitLines(collector.tail.lines, budget, "tail"), OMISSION);
}

/** Kompiluje wyrażenie regularne parametru; błąd składni zwraca jako komunikat. */
function compilePattern(source: string, flags = ""): RegExp | string {
  try {
    return new RegExp(source, flags);
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
}

export { OUTPUT_MODES, Collector, renderBody, cleanLine, isErrorLine, compilePattern, fitLines };
export type { OutputMode, StreamName, CollectorOptions, Body, NumberedLine };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
