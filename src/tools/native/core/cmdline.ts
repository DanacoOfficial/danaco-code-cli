// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: cmdline (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przeprowadza statyczny rozbiór składni wiersza poleceń w dialektach bash oraz
//   PowerShell. Dzieli wiersz na polecenia proste, przypisania, przekierowania i bloki pętli, rozpoznaje
//   słowa wraz z ich częściami oraz rozwinięciami pozostawianymi w brzmieniu oryginalnym, a także
//   wydobywa polecenia osadzone. Moduł nie wykonuje żadnego rozwinięcia ani polecenia.
// Zależności: brak zależności od innych modułów sektora; moduł operuje wyłącznie na treści wiersza poleceń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Dialekt składni wiersza poleceń obsługiwany przy rozbiorze: bash albo PowerShell. */
type CommandDialect = "bash" | "powershell";

/** Część słowa polecenia: tekst dosłowny albo rozwinięcie wykonywane dopiero przez interpreter poleceń. */
type WordPart =
  | { kind: "literal"; value: string }
  | { kind: "variable"; name: string; plain: boolean; fallback: string | null; raw: string }
  | { kind: "command"; body: string; raw: string }
  | { kind: "process"; body: string; raw: string }
  | { kind: "pattern"; raw: string };

/** Słowo polecenia po zdjęciu cudzysłowów i znaków ucieczki; rozwinięcia zostają w brzmieniu oryginalnym. */
interface Word {
  parts: WordPart[];
  text: string;
  raw: string;
  /** Czy słowo zawierało cudzysłów albo znak ucieczki. */
  quoted: boolean;
  start: number;
  end: number;
}

/** Przekierowanie polecenia: operator, deskryptor, cel oraz treść dokumentu wbudowanego. */
interface Redirect {
  /** Operator bez deskryptora: `>`, `>>`, `>|`, `&>`, `<`, `<<`, `<<<`, `>&`, `<&`, `<>`. */
  operator: string;
  descriptor: string;
  target: Word | null;
  /** Treść dokumentu wbudowanego albo napisu wejściowego. */
  body: string | null;
}

/** Przypisanie zmiennej w poleceniu: nazwa oraz słowo wartości. */
interface Assignment {
  name: string;
  value: Word;
}

/** Polecenie proste: słowa, przypisania i przekierowania między operatorami sterującymi. */
interface CommandUnit {
  words: Word[];
  assignments: Assignment[];
  redirects: Redirect[];
  raw: string;
  /** Wejście z potoku, przekierowania, dokumentu wbudowanego albo napisu wejściowego. */
  fed: boolean;
  /** Wyjście przekazane potokiem do następnego polecenia. */
  piped: boolean;
  pipeline: number;
  /** Operator wywołania PowerShell (`&`, `.`) przed nazwą programu. */
  call: boolean;
  /** Identyfikatory pętli obejmujących polecenie. */
  loops: number[];
}

/** Blok pętli w wierszu poleceń: rodzaj, nagłówek oraz indeksy poleceń warunku i treści. */
interface LoopBlock {
  kind: "while" | "until" | "for";
  header: string;
  /** Indeksy poleceń warunku pętli. */
  condition: number[];
  /** Indeksy poleceń treści pętli. */
  body: number[];
}

/** Wynik rozbioru wiersza poleceń: dialekt, tekst źródłowy, jego postać z zamaskowanymi cudzysłowami, polecenia proste oraz pętle. */
interface CommandLine {
  dialect: CommandDialect;
  source: string;
  /** Tekst źródłowy ze słowami w cudzysłowach zastąpionymi spacjami (pozycje znaków bez zmian). */
  masked: string;
  units: CommandUnit[];
  loops: LoopBlock[];
}

type Token =
  | { kind: "word"; word: Word }
  | { kind: "operator"; text: string; start: number; end: number }
  | { kind: "redirect"; redirect: Redirect; start: number; end: number };

const ANSI_ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v", "0": "\0" };

function decodeAnsi(text: string): string {
  return text.replace(/\\(x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|[0-7]{1,3}|[^])/g, (_match, code: string) => {
    if (/^[xu]/.test(code)) return String.fromCodePoint(Number.parseInt(code.slice(1), 16));
    if (/^[0-7]+$/.test(code) && code !== "0") return String.fromCodePoint(Number.parseInt(code, 8));
    return ANSI_ESCAPES[code] ?? code;
  });
}

/** Budowa słowa z części; sąsiednie teksty dosłowne są łączone. */
class WordBuilder {
  readonly parts: WordPart[] = [];
  quoted = false;
  #literal: string | null = null;

  literal(value: string, quoted = false): void {
    this.#literal = (this.#literal ?? "") + value;
    if (quoted) this.quoted = true;
  }

  part(part: WordPart): void {
    this.#flush();
    this.parts.push(part);
  }

  get empty(): boolean {
    return this.parts.length === 0 && this.#literal === null;
  }

  #flush(): void {
    if (this.#literal !== null) this.parts.push({ kind: "literal", value: this.#literal });
    this.#literal = null;
  }

  build(source: string, start: number, end: number): Word {
    this.#flush();
    const text = this.parts.map((part) => (part.kind === "literal" ? part.value : part.raw)).join("");
    return { parts: this.parts, text, raw: source.slice(start, end), quoted: this.quoted, start, end };
  }
}

const VARIABLE_BODY = /^([!#]?)([A-Za-z_]\w*|[0-9@*?$!#-])([^]*)$/;

function bracedVariable(content: string, raw: string): WordPart {
  const match = VARIABLE_BODY.exec(content);
  if (match === null) return { kind: "variable", name: content, plain: false, fallback: null, raw };
  const rest = match[3] ?? "";
  const fallback = /^:?-([^$`]*)$/.exec(rest)?.[1] ?? null;
  return { kind: "variable", name: match[2] ?? "", plain: match[1] === "" && rest === "", fallback, raw };
}

/** Wspólna część analizatorów leksykalnych: pozycja w tekście i dopasowanie lepkie. */
class Scanner {
  readonly source: string;
  position = 0;

  constructor(source: string) {
    this.source = source;
  }

  get done(): boolean {
    return this.position >= this.source.length;
  }

  peek(offset = 0): string {
    return this.source.charAt(this.position + offset);
  }

  startsWith(text: string): boolean {
    return this.source.startsWith(text, this.position);
  }

  match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.position;
    return pattern.exec(this.source);
  }

  /** Tekst do znacznika końca; pozycja przechodzi za znacznik (albo na koniec tekstu). */
  until(marker: string): string {
    const end = this.source.indexOf(marker, this.position);
    const stop = end === -1 ? this.source.length : end;
    const text = this.source.slice(this.position, stop);
    this.position = Math.min(this.source.length, stop + marker.length);
    return text;
  }
}

const BASH_BLANK = /(?:[ \t\r]|\\\n)+/y;
const BASH_OPERATOR = /;;&|;;|;&|;|&&|\|\||\|&|\||&(?!>)|\(|\)|\n/y;
const BASH_REDIRECT = /(\d*|\{\w+\})(<<<|<<-?|<>|<&|>>|>\||>&|<|>)|()(&>>|&>)/y;
const BASH_WORD_END = /[\s;&|()<>]/;
const BASH_NAME = /[A-Za-z_]\w*|[0-9@*?$!#-]/y;
const BRACKET_PATTERN = /\[[^\s\]]+\]/y;
const INDEX_ASSIGNMENT = /\[[^\s\]]+\]\+?=/y;
const BRACE_PATTERN = /\{[^\s{}]*(?:,|\.\.)[^\s{}]*\}/y;

interface PendingDocument {
  redirect: Redirect;
  delimiter: string;
  strip: boolean;
}

/** Analizator leksykalny powłoki bash: słowa z cytowaniem, operatory, przekierowania i dokumenty wbudowane. */
class BashLexer extends Scanner {
  readonly tokens: Token[] = [];
  #pending: PendingDocument[] = [];
  #conditional = false;

  run(): Token[] {
    while (this.#skipBlank()) this.#next();
    return this.tokens;
  }

  /** Pomija odstępy i komentarze; zwraca fałsz na końcu tekstu. */
  #skipBlank(): boolean {
    this.match(BASH_BLANK);
    this.position = BASH_BLANK.lastIndex > this.position ? BASH_BLANK.lastIndex : this.position;
    if (this.peek() === "#" && !this.#conditional) {
      const end = this.source.indexOf("\n", this.position);
      this.position = end === -1 ? this.source.length : end;
    }
    return !this.done;
  }

  #next(): void {
    if (this.#conditional) return this.#conditionalWord();
    if (this.startsWith("((") && this.#arithmetic()) return;
    const process = (this.peek() === "<" || this.peek() === ">") && this.peek(1) === "(";
    if (!process && (this.#operator() || this.#redirect())) return;
    const word = this.word(BASH_WORD_END, process);
    if (word.end === word.start) this.position += 1;
    else this.tokens.push({ kind: "word", word });
    if (word.text === "[[" && !word.quoted) this.#conditional = true;
  }

  /** Wewnątrz `[[ … ]]` operatory porównania nie są przekierowaniami ani operatorami sterującymi. */
  #conditionalWord(): void {
    if (this.peek() === "\n") {
      this.position += 1;
      return;
    }
    const word = this.word(/\s/);
    if (word.end === word.start) this.position += 1;
    else this.tokens.push({ kind: "word", word });
    if (word.text === "]]") this.#conditional = false;
  }

  #arithmetic(): boolean {
    const end = this.source.indexOf("))", this.position);
    if (end === -1) return false;
    const builder = new WordBuilder();
    builder.literal(this.source.slice(this.position, end + 2));
    this.tokens.push({ kind: "word", word: builder.build(this.source, this.position, end + 2) });
    this.position = end + 2;
    return true;
  }

  #operator(): boolean {
    const match = this.match(BASH_OPERATOR);
    if (match === null) return false;
    const start = this.position;
    this.position += match[0].length;
    this.tokens.push({ kind: "operator", text: match[0], start, end: this.position });
    if (match[0] === "\n") this.#readDocuments();
    return true;
  }

  #redirect(): boolean {
    const match = this.match(BASH_REDIRECT);
    if (match === null) return false;
    const start = this.position;
    this.position += match[0].length;
    const operator = match[2] ?? match[4] ?? "";
    const redirect: Redirect = { operator: operator === "<<-" ? "<<" : operator, descriptor: match[1] ?? "", target: null, body: null };
    redirect.target = this.#redirectTarget();
    if (operator.startsWith("<<") && operator !== "<<<" && redirect.target !== null) this.#pending.push({ redirect, delimiter: redirect.target.text, strip: operator === "<<-" });
    if (operator === "<<<") redirect.body = redirect.target?.text ?? "";
    this.tokens.push({ kind: "redirect", redirect, start, end: this.position });
    return true;
  }

  /** Słowo celu przekierowania, także podstawienie procesu (`< <(polecenie)`); `null`, gdy cel nie następuje. */
  #redirectTarget(): Word | null {
    this.match(BASH_BLANK);
    this.position = Math.max(this.position, BASH_BLANK.lastIndex);
    const process = (this.peek() === "<" || this.peek() === ">") && this.peek(1) === "(";
    if (this.done || (!process && BASH_WORD_END.test(this.peek()))) return null;
    return this.word(BASH_WORD_END, process);
  }

  #readDocuments(): void {
    for (const pending of this.#pending) {
      const lines: string[] = [];
      while (!this.done) {
        const line = this.until("\n");
        if ((pending.strip ? line.replace(/^\t+/, "") : line) === pending.delimiter) break;
        lines.push(line);
      }
      pending.redirect.body = lines.join("\n");
    }
    this.#pending = [];
  }

  /** Czyta słowo do pierwszego znaku końca poza cudzysłowami. */
  word(end: RegExp, process = false): Word {
    const start = this.position;
    const builder = new WordBuilder();
    if (process) this.#process(builder);
    while (!this.done && !end.test(this.peek())) this.#wordPiece(builder);
    return builder.build(this.source, start, this.position);
  }

  #wordPiece(builder: WordBuilder): void {
    const char = this.peek();
    const handler = BASH_PIECES[char];
    if (handler !== undefined) return handler(this, builder);
    this.position += 1;
    builder.literal(char);
  }

  #process(builder: WordBuilder): void {
    const start = this.position;
    const close = this.closing(this.position + 1);
    builder.part({ kind: "process", body: this.source.slice(start + 2, close), raw: this.source.slice(start, close + 1) });
    this.position = close + 1;
  }

  escape(builder: WordBuilder): void {
    const next = this.peek(1);
    this.position += 2;
    if (next !== "\n") builder.literal(next, true);
  }

  single(builder: WordBuilder): void {
    this.position += 1;
    builder.literal(this.until("'"), true);
  }

  double(builder: WordBuilder): void {
    this.position += 1;
    builder.literal("", true);
    while (!this.done && this.peek() !== '"') this.#doublePiece(builder);
    this.position += 1;
  }

  #doublePiece(builder: WordBuilder): void {
    const char = this.peek();
    if (char === "$") return this.dollar(builder, true);
    if (char === "`") return this.backtick(builder);
    if (char === "\\" && /[$`"\\\n]/.test(this.peek(1))) return this.escape(builder);
    this.position += 1;
    builder.literal(char);
  }

  backtick(builder: WordBuilder): void {
    const start = this.position;
    let end = start + 1;
    while (end < this.source.length && this.source.charAt(end) !== "`") end += this.source.charAt(end) === "\\" ? 2 : 1;
    const body = this.source.slice(start + 1, end).replace(/\\([`\\$])/g, "$1");
    builder.part({ kind: "command", body, raw: this.source.slice(start, end + 1) });
    this.position = Math.min(this.source.length, end + 1);
  }

  dollar(builder: WordBuilder, inQuotes: boolean): void {
    const next = this.peek(1);
    const handler = inQuotes && (next === "'" || next === '"') ? undefined : BASH_DOLLARS[next];
    if (handler !== undefined) return handler(this, builder);
    BASH_NAME.lastIndex = this.position + 1;
    const name = BASH_NAME.exec(this.source)?.[0];
    if (name === undefined) {
      this.position += 1;
      return builder.literal("$");
    }
    builder.part({ kind: "variable", name, plain: true, fallback: null, raw: "$" + name });
    this.position += 1 + name.length;
  }

  ansi(builder: WordBuilder): void {
    this.position += 2;
    let end = this.position;
    while (end < this.source.length && this.source.charAt(end) !== "'") end += this.source.charAt(end) === "\\" ? 2 : 1;
    builder.literal(decodeAnsi(this.source.slice(this.position, end)), true);
    this.position = Math.min(this.source.length, end + 1);
  }

  substitution(builder: WordBuilder): void {
    const start = this.position;
    if (this.startsWith("$((")) {
      const stop = Math.min(this.source.length, this.closing(start + 1) + 1);
      builder.part({ kind: "pattern", raw: this.source.slice(start, stop) });
      this.position = stop;
      return;
    }
    const close = this.closing(start + 1);
    builder.part({ kind: "command", body: this.source.slice(start + 2, close), raw: this.source.slice(start, close + 1) });
    this.position = Math.min(this.source.length, close + 1);
  }

  braced(builder: WordBuilder): void {
    const start = this.position;
    let depth = 0;
    let end = start + 1;
    for (; end < this.source.length; end += 1) {
      const char = this.source.charAt(end);
      if (char === "{") depth += 1;
      else if (char === "}" && (depth -= 1) === 0) break;
    }
    builder.part(bracedVariable(this.source.slice(start + 2, end), this.source.slice(start, end + 1)));
    this.position = Math.min(this.source.length, end + 1);
  }

  pattern(builder: WordBuilder, shape: RegExp | null): void {
    const raw = shape === null ? this.peek() : this.match(shape)?.[0];
    const index = this.match(INDEX_ASSIGNMENT)?.[0];
    if (raw === undefined || index !== undefined) {
      builder.literal(index ?? this.peek());
      this.position += (index ?? " ").length;
      return;
    }
    builder.part({ kind: "pattern", raw });
    this.position += raw.length;
  }

  /** Pozycja nawiasu zamykającego dla nawiasu otwartego na pozycji `open`; napisy i zagnieżdżenia są pomijane. */
  closing(open: number): number {
    let depth = 0;
    let index = open;
    while (index < this.source.length) {
      const char = this.source.charAt(index);
      if (char === "(") depth += 1;
      else if (char === ")" && (depth -= 1) === 0) return index;
      index = this.#skipQuoted(index, char);
    }
    return this.source.length;
  }

  #skipQuoted(index: number, char: string): number {
    if (char === "\\") return index + 2;
    if (char === "'") {
      const end = this.source.indexOf("'", index + 1);
      return end === -1 ? this.source.length : end + 1;
    }
    if (char !== '"') return index + 1;
    let inner = index + 1;
    while (inner < this.source.length && this.source.charAt(inner) !== '"') {
      if (this.source.startsWith("$(", inner)) inner = this.closing(inner + 1) + 1;
      else inner += this.source.charAt(inner) === "\\" ? 2 : 1;
    }
    return inner + 1;
  }
}

type PieceHandler<L> = (lexer: L, builder: WordBuilder) => void;

const BASH_PIECES: Readonly<Record<string, PieceHandler<BashLexer>>> = {
  "\\": (lexer, builder) => lexer.escape(builder),
  "'": (lexer, builder) => lexer.single(builder),
  '"': (lexer, builder) => lexer.double(builder),
  "`": (lexer, builder) => lexer.backtick(builder),
  $: (lexer, builder) => lexer.dollar(builder, false),
  "*": (lexer, builder) => lexer.pattern(builder, null),
  "?": (lexer, builder) => lexer.pattern(builder, null),
  "[": (lexer, builder) => lexer.pattern(builder, BRACKET_PATTERN),
  "{": (lexer, builder) => lexer.pattern(builder, BRACE_PATTERN),
};

const BASH_DOLLARS: Readonly<Record<string, PieceHandler<BashLexer>>> = {
  "'": (lexer, builder) => lexer.ansi(builder),
  '"': (lexer) => {
    lexer.position += 1;
  },
  "(": (lexer, builder) => lexer.substitution(builder),
  "{": (lexer, builder) => lexer.braced(builder),
};

const POWER_BLANK = /(?:[ \t\r]|`\r?\n)+/y;
const POWER_OPERATOR = /&&|\|\||@\(|@\{|[;|{}()&\n]/y;
const POWER_REDIRECT = /([1-6*]?)(>>|>)(&[12])?/y;
const POWER_WORD_END = /[\s;|{}()&<>]/;
const POWER_NAME = /(?:[A-Za-z_][\w]*:)?[A-Za-z_?^][\w]*|\{[^}]*\}|[$?^_]/y;
const POWER_ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", "0": "\0", a: "\x07", b: "\b", e: "\x1b", f: "\f", v: "\v" };

/** Analizator leksykalny PowerShell: napisy, znak ucieczki `` ` ``, podwyrażenia, bloki i przekierowania. */
class PowerLexer extends Scanner {
  readonly tokens: Token[] = [];

  run(): Token[] {
    while (this.#skipBlank()) this.#next();
    return this.tokens;
  }

  #skipBlank(): boolean {
    for (;;) {
      this.match(POWER_BLANK);
      this.position = Math.max(this.position, POWER_BLANK.lastIndex);
      if (this.startsWith("<#")) {
        this.position += 2;
        this.until("#>");
      } else if (this.peek() === "#") {
        const end = this.source.indexOf("\n", this.position);
        this.position = end === -1 ? this.source.length : end;
      } else {
        return !this.done;
      }
    }
  }

  #next(): void {
    const start = this.position;
    const operator = this.match(POWER_OPERATOR);
    if (operator !== null) {
      this.position += operator[0].length;
      this.tokens.push({ kind: "operator", text: operator[0].replace("@", ""), start, end: this.position });
      return;
    }
    if (this.#redirect()) return;
    const word = this.word();
    if (word.end === start) this.position += 1;
    else this.tokens.push({ kind: "word", word });
  }

  #redirect(): boolean {
    const match = this.match(POWER_REDIRECT);
    if (match === null) return false;
    const start = this.position;
    this.position += match[0].length;
    const redirect: Redirect = { operator: match[3] === undefined ? (match[2] ?? ">") : ">&", descriptor: match[1] ?? "", target: null, body: null };
    if (match[3] === undefined) {
      this.match(POWER_BLANK);
      this.position = Math.max(this.position, POWER_BLANK.lastIndex);
      redirect.target = this.word();
    }
    this.tokens.push({ kind: "redirect", redirect, start, end: this.position });
    return true;
  }

  word(): Word {
    const start = this.position;
    const builder = new WordBuilder();
    while (!this.done && !POWER_WORD_END.test(this.peek())) this.#wordPiece(builder);
    return builder.build(this.source, start, this.position);
  }

  #wordPiece(builder: WordBuilder): void {
    const char = this.peek();
    if (char === "@" && (this.peek(1) === "'" || this.peek(1) === '"') && builder.empty) return this.#hereString(builder);
    const handler = POWER_PIECES[char];
    if (handler !== undefined) return handler(this, builder);
    this.position += 1;
    builder.literal(char);
  }

  #hereString(builder: WordBuilder): void {
    const quote = this.peek(1);
    this.position += 2;
    builder.literal(this.until("\n" + quote + "@").replace(/^\r?\n/, ""), true);
  }

  escape(builder: WordBuilder): void {
    const next = this.peek(1);
    this.position += 2;
    if (next !== "\n") builder.literal(POWER_ESCAPES[next] ?? next, true);
  }

  single(builder: WordBuilder): void {
    this.position += 1;
    builder.literal("", true);
    for (;;) {
      builder.literal(this.until("'"));
      if (this.peek() !== "'") return;
      builder.literal("'");
      this.position += 1;
    }
  }

  double(builder: WordBuilder): void {
    this.position += 1;
    builder.literal("", true);
    while (!this.done && (this.peek() !== '"' || this.peek(1) === '"')) this.#doublePiece(builder);
    this.position += 1;
  }

  #doublePiece(builder: WordBuilder): void {
    const char = this.peek();
    if (char === "$") return this.dollar(builder);
    if (char === "`") return this.escape(builder);
    this.position += char === '"' ? 2 : 1;
    builder.literal(char);
  }

  dollar(builder: WordBuilder): void {
    const start = this.position;
    if (this.peek(1) === "(") {
      const close = this.closing(start + 1);
      builder.part({ kind: "command", body: this.source.slice(start + 2, close), raw: this.source.slice(start, close + 1) });
      this.position = Math.min(this.source.length, close + 1);
      return;
    }
    POWER_NAME.lastIndex = start + 1;
    const name = POWER_NAME.exec(this.source)?.[0];
    if (name === undefined) {
      this.position += 1;
      return builder.literal("$");
    }
    builder.part({ kind: "variable", name: name.replace(/^\{|\}$/g, "").replace(/^env:/i, ""), plain: true, fallback: null, raw: "$" + name });
    this.position += 1 + name.length;
  }

  pattern(builder: WordBuilder): void {
    builder.part({ kind: "pattern", raw: this.peek() });
    this.position += 1;
  }

  closing(open: number): number {
    let depth = 0;
    let index = open;
    while (index < this.source.length) {
      const char = this.source.charAt(index);
      if (char === "(") depth += 1;
      else if (char === ")" && (depth -= 1) === 0) return index;
      if (char === "`") index += 2;
      else if (char === "'" || char === '"') index = this.#stringEnd(index, char);
      else index += 1;
    }
    return this.source.length;
  }

  #stringEnd(index: number, quote: string): number {
    let inner = index + 1;
    while (inner < this.source.length && this.source.charAt(inner) !== quote) inner += quote === '"' && this.source.charAt(inner) === "`" ? 2 : 1;
    return inner + 1;
  }
}

const POWER_PIECES: Readonly<Record<string, PieceHandler<PowerLexer>>> = {
  "`": (lexer, builder) => lexer.escape(builder),
  "'": (lexer, builder) => lexer.single(builder),
  '"': (lexer, builder) => lexer.double(builder),
  $: (lexer, builder) => lexer.dollar(builder),
  "*": (lexer, builder) => lexer.pattern(builder),
  "?": (lexer, builder) => lexer.pattern(builder),
};

/** Tekst słowa, gdy składa się wyłącznie z tekstu dosłownego bez cudzysłowów; w pozostałych przypadkach `null`. */
function bareText(word: Word | undefined): string | null {
  if (word === undefined || word.quoted || word.parts.length !== 1) return null;
  const part = word.parts[0];
  return part !== undefined && part.kind === "literal" ? part.value : null;
}

const INPUT_OPERATORS = new Set(["<", "<<", "<<<", "<&", "<>"]);

interface Draft {
  words: Word[];
  redirects: Redirect[];
  start: number;
  end: number;
  call: boolean;
}

const emptyDraft = (): Draft => ({ words: [], redirects: [], start: -1, end: -1, call: false });

interface OpenLoop {
  id: number;
  phase: "condition" | "body";
}

/** Składanie poleceń prostych z jednostek leksykalnych; wspólne dla obu dialektów. */
class Assembler {
  readonly units: CommandUnit[] = [];
  readonly loops: LoopBlock[] = [];
  protected readonly source: string;
  protected readonly tokens: Token[];
  protected index = 0;
  protected draft: Draft = emptyDraft();
  protected readonly open: OpenLoop[] = [];
  #fed = false;
  #pipeline = 0;

  constructor(source: string, tokens: Token[]) {
    this.source = source;
    this.tokens = tokens;
  }

  protected extend(start: number, end: number): void {
    if (this.draft.start === -1) this.draft.start = start;
    this.draft.end = end;
  }

  protected addWord(word: Word): void {
    this.draft.words.push(word);
    this.extend(word.start, word.end);
  }

  protected addRedirect(redirect: Redirect, start: number, end: number): void {
    this.draft.redirects.push(redirect);
    this.extend(start, end);
  }

  /** Zamyka bieżące polecenie; `pipe` oznacza potok do następnego polecenia. */
  protected close(pipe: boolean): void {
    const draft = this.draft;
    this.draft = emptyDraft();
    const assignments = this.prepare(draft);
    if (draft.words.length > 0 || assignments.length > 0 || draft.redirects.length > 0) {
      const fed = this.#fed || draft.redirects.some((redirect) => INPUT_OPERATORS.has(redirect.operator));
      const raw = this.source.slice(draft.start, draft.end);
      this.units.push({ words: draft.words, assignments, redirects: draft.redirects, raw, fed, piped: pipe, pipeline: this.#pipeline, call: draft.call, loops: this.open.map((loop) => loop.id) });
      this.#register(this.units.length - 1);
    }
    this.#fed = pipe;
    if (!pipe) this.#pipeline += 1;
  }

  #register(unit: number): void {
    for (const loop of this.open) this.loops[loop.id]?.[loop.phase].push(unit);
  }

  protected openLoop(kind: LoopBlock["kind"], header: string, phase: OpenLoop["phase"]): void {
    this.loops.push({ kind, header, condition: [], body: [] });
    this.open.push({ id: this.loops.length - 1, phase });
  }

  /** Usuwa słowa zastrzeżone i przypisania z początku polecenia; zwraca przypisania. */
  protected prepare(_draft: Draft): Assignment[] {
    return [];
  }
}

const ASSIGNMENT = /^([A-Za-z_]\w*)(?:\[[^\]]*\])?\+?=/;

function assignmentOf(word: Word): Assignment | null {
  const first = word.parts[0];
  if (first === undefined || first.kind !== "literal") return null;
  const match = ASSIGNMENT.exec(first.value);
  if (match === null || word.raw.slice(0, match[0].length) !== match[0]) return null;
  const rest: WordPart[] = [{ kind: "literal", value: first.value.slice(match[0].length) }, ...word.parts.slice(1)];
  const text = rest.map((part) => (part.kind === "literal" ? part.value : part.raw)).join("");
  return { name: match[1] ?? "", value: { ...word, parts: rest, text } };
}

type ReservedEffect = (assembler: BashAssembler, draft: Draft) => boolean;

/** Składanie poleceń powłoki bash: słowa zastrzeżone, pętle, `case`, definicje funkcji i tablice. */
class BashAssembler extends Assembler {
  #caseDepth = 0;
  #casePattern = false;

  run(): void {
    for (this.index = 0; this.index < this.tokens.length; this.index += 1) {
      const token = this.tokens[this.index];
      if (token === undefined) continue;
      if (this.#casePattern) this.#pattern(token);
      else if (token.kind === "word") this.#word(token.word);
      else if (token.kind === "redirect") this.addRedirect(token.redirect, token.start, token.end);
      else this.#operator(token.text, token.start);
    }
    this.close(false);
  }

  /** Wzorzec gałęzi `case` kończy się nawiasem zamykającym; `esac` zamyka instrukcję. */
  #pattern(token: Token): void {
    if (token.kind === "operator" && token.text === ")") this.#casePattern = false;
    if (token.kind !== "word" || bareText(token.word) !== "esac") return;
    this.#casePattern = false;
    this.#caseDepth -= 1;
  }

  #word(word: Word): void {
    this.addWord(word);
    const words = this.draft.words;
    if (words.length !== 3 || bareText(words[0]) !== "case" || bareText(word) !== "in") return;
    this.close(false);
    this.#caseDepth += 1;
    this.#casePattern = true;
  }

  #operator(text: string, start: number): void {
    if (text === "(" && this.#definition(start)) return;
    this.close(text === "|" || text === "|&");
    if (text.startsWith(";;") || text === ";&") this.#casePattern = this.#caseDepth > 0;
  }

  /** Definicja funkcji `nazwa()` albo tablica `nazwa=(…)`: nawiasy nie otwierają podpowłoki. */
  #definition(start: number): boolean {
    const next = this.tokens[this.index + 1];
    const last = this.draft.words[this.draft.words.length - 1];
    if (last === undefined || last.end !== start) return false;
    if (next !== undefined && next.kind === "operator" && next.text === ")") {
      this.draft = emptyDraft();
      this.index += 1;
      return true;
    }
    if (!last.raw.endsWith("=")) return false;
    let depth = 0;
    for (; this.index < this.tokens.length; this.index += 1) {
      const token = this.tokens[this.index];
      if (token === undefined || token.kind !== "operator") continue;
      if (token.text === "(") depth += 1;
      else if (token.text === ")" && (depth -= 1) === 0) break;
    }
    return true;
  }

  protected override prepare(draft: Draft): Assignment[] {
    for (;;) {
      const effect = RESERVED.get(bareText(draft.words[0]) ?? "");
      if (effect === undefined || !effect(this, draft)) break;
    }
    const assignments: Assignment[] = [];
    for (;;) {
      const assignment = draft.words[0] === undefined ? null : assignmentOf(draft.words[0]);
      if (assignment === null) return assignments;
      assignments.push(assignment);
      draft.words.shift();
    }
  }

  loop(kind: LoopBlock["kind"], draft: Draft, phase: OpenLoop["phase"]): void {
    this.openLoop(kind, this.source.slice(draft.start, draft.end), phase);
  }

  phase(next: OpenLoop["phase"]): void {
    const top = this.open[this.open.length - 1];
    if (top !== undefined) top.phase = next;
  }

  endLoop(): void {
    this.open.pop();
  }
}

const dropWord: ReservedEffect = (_assembler, draft) => {
  draft.words.shift();
  return true;
};

const RESERVED = new Map<string, ReservedEffect>(Object.entries({
  if: dropWord,
  then: dropWord,
  else: dropWord,
  elif: dropWord,
  fi: dropWord,
  "!": dropWord,
  "{": dropWord,
  "}": dropWord,
  coproc: dropWord,
  esac: dropWord,
  time: (_assembler, draft) => {
    draft.words.shift();
    if (bareText(draft.words[0]) === "-p") draft.words.shift();
    return true;
  },
  function: (_assembler, draft) => {
    draft.words.splice(0, 2);
    return true;
  },
  while: (assembler, draft) => {
    assembler.loop("while", draft, "condition");
    return dropWord(assembler, draft);
  },
  until: (assembler, draft) => {
    assembler.loop("until", draft, "condition");
    return dropWord(assembler, draft);
  },
  for: (assembler, draft) => {
    assembler.loop("for", draft, "condition");
    return false;
  },
  select: (assembler, draft) => {
    assembler.loop("for", draft, "condition");
    return false;
  },
  do: (assembler, draft) => {
    assembler.phase("body");
    return dropWord(assembler, draft);
  },
  done: (assembler, draft) => {
    assembler.endLoop();
    return dropWord(assembler, draft);
  },
}));

/** Składanie poleceń PowerShell: potoki, bloki, operator wywołania. */
class PowerAssembler extends Assembler {
  run(): void {
    for (const token of this.tokens) {
      if (token.kind === "word") this.#word(token.word);
      else if (token.kind === "redirect") this.addRedirect(token.redirect, token.start, token.end);
      else this.#operator(token.text, token.start, token.end);
    }
    this.close(false);
  }

  #word(word: Word): void {
    if (this.draft.words.length === 0 && !this.draft.call && bareText(word) === ".") {
      this.draft.call = true;
      this.extend(word.start, word.end);
      return;
    }
    this.addWord(word);
  }

  #operator(text: string, start: number, end: number): void {
    if (text === "&" && this.draft.words.length === 0) {
      this.draft.call = true;
      this.extend(start, end);
      return;
    }
    if (text === "(" && this.draft.call && this.draft.words.length === 0) {
      this.addWord({ parts: [{ kind: "pattern", raw: "(" }], text: "(", raw: "(", quoted: false, start, end });
    }
    this.close(text === "|");
  }
}

function maskQuoted(source: string, tokens: readonly Token[]): string {
  let masked = source;
  for (const token of tokens) {
    const word = token.kind === "word" ? token.word : token.kind === "redirect" ? token.redirect.target : null;
    if (word !== null && word.quoted) masked = masked.slice(0, word.start) + " ".repeat(word.end - word.start) + masked.slice(word.end);
  }
  return masked;
}

/** Rozbiór składni wiersza poleceń na polecenia proste i pętle; nie wykonuje żadnego rozwinięcia. */
function parseCommandLine(source: string, dialect: CommandDialect = "bash"): CommandLine {
  const tokens = dialect === "powershell" ? new PowerLexer(source).run() : new BashLexer(source).run();
  const assembler = dialect === "powershell" ? new PowerAssembler(source, tokens) : new BashAssembler(source, tokens);
  assembler.run();
  return { dialect, source, masked: maskQuoted(source, tokens), units: assembler.units, loops: assembler.loops };
}

/** Koniec napisu w cudzysłowie otwartego na pozycji `index`; podstawienia w napisie podwójnym pozostają do rozbioru. */
function quoteEnd(text: string, index: number): number {
  const end = text.indexOf("'", index + 1);
  return end === -1 ? text.length : end + 1;
}

/** Pozycja nawiasu zamykającego podstawienie otwarte na pozycji `open`; napisy w apostrofach są pomijane. */
function substitutionEnd(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === "\\") index += 1;
    else if (char === "'") index = quoteEnd(text, index) - 1;
    else if (char === "(") depth += 1;
    else if (char === ")" && (depth -= 1) === 0) return index;
  }
  return text.length;
}

/**
 * Treści podstawień polecenia (`$(…)`, odwrotne apostrofy) najwyższego poziomu w dowolnym tekście: w rozwinięciu
 * parametru, w arytmetyce i we wzorcu `case`. Z `quotes` napisy w apostrofach są pomijane.
 */
function embeddedCommands(text: string, quotes: boolean): string[] {
  const found: string[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === "\\") index += 2;
    else if (char === "'" && quotes) index = quoteEnd(text, index);
    else if (char === "`") {
      let end = index + 1;
      while (end < text.length && text.charAt(end) !== "`") end += text.charAt(end) === "\\" ? 2 : 1;
      found.push(text.slice(index + 1, end).replace(/\\([`\\$])/g, "$1"));
      index = end + 1;
    } else if (text.startsWith("$((", index)) index += 3;
    else if (text.startsWith("$(", index)) {
      const end = substitutionEnd(text, index + 1);
      found.push(text.slice(index + 2, end));
      index = end + 1;
    } else index += 1;
  }
  return found;
}

export { parseCommandLine, bareText, embeddedCommands };
export type { CommandDialect, CommandLine, CommandUnit, LoopBlock, Word, WordPart, Redirect, Assignment };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
