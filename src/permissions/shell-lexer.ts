// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: shell-lexer (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł stanowi lekser poleceń powłoki wykorzystywany przez bramkę uprawnień;
//   dzieli tekst polecenia na słowa, operatory i przekierowania, zdejmuje cudzysłowy oraz wydziela
//   podstawienia; zapis niemożliwy do sprawdzenia statycznie daje wynik z błędem.
// Zależności: moduł korzysta z funkcji err i ok oraz z typu Result sektora współdzielonego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";

/**
 * Cecha słowa polecenia: rozwinięcie, podstawienie polecenia, podstawienie procesu, wzorzec nazw
 * plików, tylda albo nawias klamrowy.
 */
type WordFeature = "expansion" | "commandSubstitution" | "processSubstitution" | "glob" | "tilde" | "brace";

/** Rodzaj podstawienia: podstawienie polecenia albo podstawienie procesu. */
type SubstitutionKind = "command" | "process";

/** Podstawienie wydzielone ze słowa wraz z tokenami polecenia wewnętrznego. */
interface WordSubstitution {
  kind: SubstitutionKind;
  tokens: readonly ShellToken[];
}

/**
 * Token słowa. Pole `source` zawiera zapis bez kontynuacji wiersza, pole `value` wartość po zdjęciu
 * cudzysłowów, a pole `bare` początkową część niecytowaną; pozostałe pola niosą znacznik cytowania,
 * cechy słowa oraz wydzielone podstawienia.
 */
interface WordToken {
  kind: "word";
  source: string;
  value: string;
  bare: string;
  quoted: boolean;
  features: readonly WordFeature[];
  substitutions: readonly WordSubstitution[];
}

/**
 * Token operatora listy, potoku albo grupy. Nowa linia jest reprezentowana tekstem „\n”.
 */
interface OperatorToken {
  kind: "operator";
  text: string;
}

/**
 * Token operatora przekierowania. Celem przekierowania jest następne słowo, a zapis z końcowym
 * myślnikiem, oznaczający zamknięcie deskryptora, celu nie ma.
 */
interface RedirectToken {
  kind: "redirect";
  operator: string;
  descriptor?: number;
}

/**
 * Token dokumentu wbudowanego obejmujący operator, ogranicznik, znacznik cytowania, treść oraz
 * opcjonalny numer deskryptora.
 */
interface HeredocToken {
  kind: "heredoc";
  operator: string;
  delimiter: string;
  quoted: boolean;
  body: string;
  descriptor?: number;
}

/** Token leksera powłoki: słowo, operator, przekierowanie albo dokument wbudowany. */
type ShellToken = WordToken | OperatorToken | RedirectToken | HeredocToken;

/**
 * Błąd leksera powłoki. Pole `reason` niesie powód, a pole `partial` tokeny poziomu głównego:
 * wszystkie przy zapisie niemożliwym do sprawdzenia albo odczytane wcześniej przy błędzie składni.
 */
interface ShellLexError {
  reason: string;
  partial: readonly ShellToken[];
}

/** Wiersz treści heredoc po sklejeniu; `ends[i]` to pozycja źródła tuż za znakiem o indeksie i. */
interface HeredocLine {
  text: string;
  start: number;
  ends: number[];
}

interface WordDraft {
  source: string;
  value: string;
  bare: string;
  bareOpen: boolean;
  quoted: boolean;
  features: Set<WordFeature>;
  substitutions: WordSubstitution[];
}

/** Wyrażenie regularne dopasowujące znaki sterujące poza tabulacją i nową linią. */
const CONTROL_CHARACTER = /[\u0000-\u0008\u000B-\u001F\u007F]/;

const WORD_END: ReadonlySet<string> = new Set(["", " ", "\t", "\n", ";", "&", "|", "(", ")"]);
const OPERATOR_START: ReadonlySet<string> = new Set([";", "&", "|", "(", ")"]);

/** Operatory od najdłuższego, aby dopasowanie było zachłanne. */
const OPERATORS: readonly string[] = [";;&", "&>>", ";;", ";&", "&&", "&>", "||", "|&", "((", ";", "&", "|", "(", ")"];
const REDIRECTS: readonly string[] = ["<<<", "<<-", "<<", "<&", "<>", ">>", ">&", ">|", "<", ">"];
const PAREN_DELTA: Readonly<Record<string, number>> = { "(": 1, "((": 2, ")": -1 };

const GLOB_CHARACTERS: ReadonlySet<string> = new Set(["*", "?", "["]);
const DOUBLE_ESCAPABLE: ReadonlySet<string> = new Set(["$", "`", '"', "\\"]);
const BACKTICK_ESCAPABLE: ReadonlySet<string> = new Set(["$", "`", "\\"]);
const DESCRIPTOR = /^\d+$/;
const MAX_DESCRIPTOR = 2147483647;
const PARAMETER = /[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-]/y;

/** Postaci rozwinięcia parametru bez przypisania, pośredniości, indeksu i arytmetyki. */
const CHECKABLE_PARAMETER =
  /^(?:#?[A-Za-z_][A-Za-z0-9_]*|[0-9]+|[@*#?$!-]|[A-Za-z_][A-Za-z0-9_]*(?::?[-+?]|##?|%%?|\/\/?|\^\^?|,,?)[^$`'"\\{}]*)$/;

/** Arytmetyka wyłącznie z liczb i operatorów; nazwa zmiennej mogłaby uruchomić podstawienie z jej wartości. */
const ARITHMETIC_CHARACTER = /[\d\s+\-*\/%()<>=!&|^~?:,]/;

/** Zapisy rozwijane tylko przez zsh: =polecenie oraz ~[nazwa]. */
const ZSH_ONLY = /^(?:=[A-Za-z_]|~\[)/;

const ANSI_SIMPLE: Readonly<Record<string, string>> = {
  a: "\u0007",
  b: "\b",
  e: "\u001B",
  E: "\u001B",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  "'": "'",
  '"': '"',
  "?": "?",
};
const ANSI_NUMERIC = /^(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))/;
const ANSI_WINDOW = 9;
const MAX_CODE_POINT = 0x10ffff;
const ASCII_LIMIT = 128;
const BYTE_RANGE = 256;

/** Słowa, po których zaczyna się polecenie, więc case i esac są tam słowami zastrzeżonymi. */
const COMMAND_LEADERS: ReadonlySet<string> = new Set(["then", "do", "else", "elif", "if", "while", "until", "{", "!"]);

/** Błąd składni, po którym dalszy odczyt nie ma podstaw. */
class LexFailure extends Error {}

function fail(reason: string): never {
  throw new LexFailure(reason);
}

/** Zmiana licznika otwartych konstrukcji case: nawias wzorca nie może zamknąć podstawienia. */
function caseDelta(token: ShellToken, previous: ShellToken | undefined, inCase: boolean): number {
  if (token.kind !== "word" || token.quoted) return 0;
  const afterOperator = previous?.kind === "operator" && (inCase || previous.text !== ")");
  const afterLeader = previous?.kind === "word" && COMMAND_LEADERS.has(previous.source);
  if (previous !== undefined && !afterOperator && !afterLeader) return 0;
  if (token.source === "case") return 1;
  return token.source === "esac" ? -1 : 0;
}

function emptyDraft(): WordDraft {
  return { source: "", value: "", bare: "", bareOpen: true, quoted: false, features: new Set(), substitutions: [] };
}

/** Bajt spoza ASCII powłoka składa w znak inaczej niż zapis punktu kodowego, więc nie ma dla niego wyniku. */
function ansiCharacter(match: RegExpExecArray): string | undefined {
  const wide = match[2] ?? match[3];
  if (wide !== undefined) {
    const point = Number.parseInt(wide, 16);
    return point <= MAX_CODE_POINT ? String.fromCodePoint(point) : undefined;
  }
  const byte = match[1] !== undefined ? Number.parseInt(match[1], 16) : Number.parseInt(match[4] ?? "", 8) % BYTE_RANGE;
  return byte < ASCII_LIMIT ? String.fromCharCode(byte) : undefined;
}

class Lexer {
  readonly top: ShellToken[] = [];
  flaw: string | undefined;
  private readonly text: string;
  private readonly maxDepth: number;
  private readonly pending: HeredocToken[] = [];
  private level: number;
  private pos = 0;
  private parens = 0;
  private heredocFloor = 0;

  constructor(text: string, level: number, maxDepth: number) {
    this.text = text;
    this.level = level;
    this.maxDepth = maxDepth;
  }

  run(): ShellToken[] {
    this.sequence(false, this.top);
    return this.top;
  }

  /** Zapis niesprawdzalny: odczyt trwa, aby polecenia były widoczne dla reguł, a wynik niesie pierwszy powód. */
  private note(reason: string): void {
    this.flaw ??= reason;
  }

  private at(offset = 0): string {
    return this.text[this.pos + offset] ?? "";
  }

  /** W trybie zagnieżdżonym odczyt kończy nawias zamykający bez pary, o ile nie należy do wzorca konstrukcji case. */
  private sequence(nested: boolean, tokens: ShellToken[]): void {
    let open = 0;
    let cases = 0;
    for (;;) {
      this.skipBlanks();
      if (this.pos >= this.text.length) break;
      if (nested && open === 0 && cases === 0 && this.at() === ")") {
        this.pos += 1;
        if (this.pending.length > this.heredocFloor) fail("here-document without a body inside a substitution");
        return;
      }
      const token = this.next();
      if (token.kind !== "operator") cases = Math.max(0, cases + caseDelta(token, tokens.at(-1), cases > 0));
      else if (cases === 0) open += PAREN_DELTA[token.text] ?? 0;
      tokens.push(token);
    }
    if (nested) fail("unterminated substitution");
    if (this.pending.length > 0) fail("unterminated here-document");
  }

  private skipBlanks(): void {
    for (;;) {
      const char = this.at();
      if (char === " " || char === "\t") this.pos += 1;
      else if (char === "\\" && this.at(1) === "\n") this.pos += 2;
      else if (char === "#") this.pos = this.lineEnd();
      else return;
    }
  }

  private lineEnd(): number {
    const end = this.text.indexOf("\n", this.pos);
    return end === -1 ? this.text.length : end;
  }

  private next(): ShellToken {
    const char = this.at();
    if (char === "\n") return this.newline();
    if (OPERATOR_START.has(char)) return this.operator();
    if ((char === "<" || char === ">") && this.at(1) !== "(") return this.redirect(undefined);
    return this.word();
  }

  private newline(): ShellToken {
    this.pos += 1;
    if (this.pending.length > 0) this.readHeredocs();
    return { kind: "operator", text: "\n" };
  }

  private operator(): ShellToken {
    const text = OPERATORS.find((candidate) => this.text.startsWith(candidate, this.pos)) ?? this.at();
    this.pos += text.length;
    if (text === "&>" || text === "&>>") return { kind: "redirect", operator: text };
    return { kind: "operator", text };
  }

  private redirect(descriptor: number | undefined): ShellToken {
    const found = REDIRECTS.find((candidate) => this.text.startsWith(candidate, this.pos)) ?? this.at();
    this.pos += found.length;
    if (found === "<<" || found === "<<-") return this.heredoc(found, descriptor);
    const operator = (found === ">&" || found === "<&") && this.closesDescriptor() ? `${found}-` : found;
    return descriptor === undefined ? { kind: "redirect", operator } : { kind: "redirect", operator, descriptor };
  }

  /** Myślnik bez cudzysłowu za operatorem powielenia zamyka deskryptor; dalszy tekst jest osobnym słowem, także nazwą polecenia. */
  private closesDescriptor(): boolean {
    this.skipBlanks();
    if (this.at() !== "-") return false;
    this.pos += 1;
    return true;
  }

  private heredoc(operator: string, descriptor: number | undefined): HeredocToken {
    while (this.at() === " " || this.at() === "\t") this.pos += 1;
    const word = this.scanWord();
    if (word.features.length > 0) this.note("unsupported here-document delimiter");
    const token: HeredocToken = { kind: "heredoc", operator, delimiter: word.value, quoted: word.quoted, body: "" };
    if (descriptor !== undefined) token.descriptor = descriptor;
    this.pending.push(token);
    return token;
  }

  /** Treść heredoc bez cudzysłowu przy ograniczniku podlega rozwinięciom, więc znak dolara albo odwrotny apostrof ją dyskwalifikuje. */
  private readHeredocs(): void {
    if (this.heredocFloor > 0) fail("here-document crossing a substitution");
    for (const heredoc of this.pending.splice(0)) {
      heredoc.body = this.heredocBody(heredoc);
      if (!heredoc.quoted && /[$`]/.test(heredoc.body)) this.note("here-document body with an expansion");
    }
  }

  private heredocBody(heredoc: HeredocToken): string {
    const lines: string[] = [];
    for (;;) {
      if (this.pos >= this.text.length) fail("unterminated here-document");
      const line = this.heredocLine(!heredoc.quoted);
      const tabs = heredoc.operator === "<<-" ? line.text.length - line.text.replace(/^\t+/, "").length : 0;
      if (line.text.slice(tabs) === heredoc.delimiter || this.sharedTerminator(heredoc, line, tabs)) return lines.join("\n");
      lines.push(line.text);
    }
  }

  /** Bez cudzysłowu przy ograniczniku ukośnik przed nową linią skleja wiersze treści, więc ogranicznik może powstać z dwóch wierszy. */
  private heredocLine(joins: boolean): HeredocLine {
    const line: HeredocLine = { text: "", start: this.pos, ends: [] };
    while (this.pos < this.text.length) {
      const char = this.at();
      this.pos += 1;
      if (char === "\n") break;
      const escapes = joins && char === "\\";
      if (escapes && this.at() === "\n") {
        this.pos += 1;
        continue;
      }
      line.text += char;
      line.ends.push(this.pos);
      if (!escapes || this.pos >= this.text.length) continue;
      line.text += this.at();
      this.pos += 1;
      line.ends.push(this.pos);
    }
    return line;
  }

  /**
   * W podstawieniu wiersz zaczynający się ogranicznikiem, z nawiasem zamykającym w dalszej części, kończy
   * heredoc, a reszta wiersza jest kodem powłoki. Odczyt wraca za ogranicznik i oznacza zapis jako niepewny.
   */
  private sharedTerminator(heredoc: HeredocToken, line: HeredocLine, tabs: number): boolean {
    const rest = line.text.slice(tabs);
    const shared = this.parens > 0 && rest.startsWith(heredoc.delimiter) && rest.includes(")", heredoc.delimiter.length);
    if (!shared) return false;
    this.note("here-document terminator shares a line with a closing parenthesis");
    this.pos = line.ends[tabs + heredoc.delimiter.length - 1] ?? line.start;
    return true;
  }

  /** Słowo z samych cyfr tuż przed operatorem przekierowania jest numerem deskryptora, o ile mieści się w zakresie liczby całkowitej powłoki. */
  private word(): ShellToken {
    const word = this.scanWord();
    const next = this.at();
    const digits = !word.quoted && DESCRIPTOR.test(word.source) && Number(word.source) <= MAX_DESCRIPTOR;
    return digits && (next === "<" || next === ">") ? this.redirect(Number(word.source)) : word;
  }

  private scanWord(): WordToken {
    const draft = emptyDraft();
    let more = true;
    while (more) more = this.part(draft);
    if (draft.source === "") fail("missing word");
    if (ZSH_ONLY.test(draft.bare)) this.note("zsh-specific expansion");
    return {
      kind: "word",
      source: draft.source,
      value: draft.value,
      bare: draft.bare,
      quoted: draft.quoted,
      features: [...draft.features],
      substitutions: draft.substitutions,
    };
  }

  private part(draft: WordDraft): boolean {
    const char = this.at();
    if (WORD_END.has(char)) return false;
    if (char === "<" || char === ">") {
      if (this.at(1) !== "(") return false;
      this.substitution(draft, "process");
      return true;
    }
    switch (char) {
      case "\\":
        this.escape(draft);
        break;
      case "'":
        this.single(draft);
        break;
      case '"':
        this.double(draft);
        break;
      case "$":
        this.dollar(draft, false);
        break;
      case "`":
        this.backtick(draft, false);
        break;
      default:
        this.plain(draft, char);
    }
    return true;
  }

  private plain(draft: WordDraft, char: string): void {
    if (char === "~" && draft.source === "") draft.features.add("tilde");
    if (GLOB_CHARACTERS.has(char)) draft.features.add("glob");
    if (char === "{" || char === "}") draft.features.add("brace");
    draft.source += char;
    draft.value += char;
    if (draft.bareOpen) draft.bare += char;
    this.pos += 1;
  }

  private quote(draft: WordDraft, source: string, value: string): void {
    draft.source += source;
    draft.value += value;
    draft.quoted = true;
    draft.bareOpen = false;
  }

  /** Część zależna od środowiska: wartością jest zapis źródłowy bez kontynuacji wiersza. */
  private dynamic(draft: WordDraft, raw: string, feature: WordFeature): void {
    const text = raw.replace(/\\\n/g, "");
    draft.source += text;
    draft.value += text;
    draft.bareOpen = false;
    draft.features.add(feature);
  }

  private escape(draft: WordDraft): void {
    const next = this.at(1);
    if (next === "") fail("trailing backslash");
    this.pos += 2;
    if (next !== "\n") this.quote(draft, `\\${next}`, next);
  }

  private single(draft: WordDraft): void {
    const end = this.text.indexOf("'", this.pos + 1);
    if (end === -1) fail("unterminated single quote");
    this.quote(draft, this.text.slice(this.pos, end + 1), this.text.slice(this.pos + 1, end));
    this.pos = end + 1;
  }

  private double(draft: WordDraft): void {
    this.quote(draft, '"', "");
    this.pos += 1;
    while (this.at() !== '"') {
      if (this.at() === "") fail("unterminated double quote");
      this.inner(draft, this.at());
    }
    draft.source += '"';
    this.pos += 1;
  }

  /** Znak wewnątrz cudzysłowu podwójnego albo rozwinięcia parametru. */
  private inner(draft: WordDraft, char: string): void {
    if (char === "\\") this.escapeInner(draft);
    else if (char === "$") this.dollar(draft, true);
    else if (char === "`") this.backtick(draft, true);
    else {
      draft.source += char;
      draft.value += char;
      this.pos += 1;
    }
  }

  private escapeInner(draft: WordDraft): void {
    const next = this.at(1);
    if (next === "") fail("unterminated quoted text");
    this.pos += 2;
    if (next === "\n") return;
    draft.source += `\\${next}`;
    draft.value += DOUBLE_ESCAPABLE.has(next) ? next : `\\${next}`;
  }

  private dollar(draft: WordDraft, inDouble: boolean): void {
    const next = this.at(1);
    if (next === "(") return this.at(2) === "(" ? this.arithmetic(draft) : this.substitution(draft, "command");
    if (next === "{") return this.parameter(draft);
    if (next === "'" && !inDouble) return this.ansi(draft);
    if (next === "[") this.note("legacy arithmetic expansion");
    if (next === "\\" && this.at(2) === "\n") this.note("line continuation inside an expansion");
    PARAMETER.lastIndex = this.pos + 1;
    const name = PARAMETER.exec(this.text)?.[0];
    if (name === undefined) return this.dollarSign(draft, inDouble);
    this.dynamic(draft, `$${name}`, "expansion");
    this.pos += name.length + 1;
  }

  /** Znak dolara bez nazwy jest dosłowny; przed cudzysłowem podwójnym zaczyna napis tłumaczony, którego treść zależy od środowiska. */
  private dollarSign(draft: WordDraft, inDouble: boolean): void {
    const localized = !inDouble && this.at(1) === '"';
    if (localized) this.note("locale-translated quote");
    draft.source += "$";
    if (!localized) draft.value += "$";
    draft.bareOpen = false;
    this.pos += 1;
  }

  private substitution(draft: WordDraft, kind: SubstitutionKind): void {
    const start = this.pos;
    const tokens: ShellToken[] = [];
    if (this.level < this.maxDepth) this.descend(tokens);
    else this.skipBalanced("(", ")");
    draft.substitutions.push({ kind, tokens });
    const feature = kind === "command" ? "commandSubstitution" : "processSubstitution";
    this.dynamic(draft, this.text.slice(start, this.pos), feature);
  }

  private descend(tokens: ShellToken[]): void {
    const floor = this.heredocFloor;
    this.pos += 2;
    this.level += 1;
    this.parens += 1;
    this.heredocFloor = this.pending.length;
    this.sequence(true, tokens);
    this.heredocFloor = floor;
    this.parens -= 1;
    this.level -= 1;
  }

  /** Zagnieżdżenie ponad granicę: treść jest pomijana po parach nawiasów, bez dalszego zejścia. */
  private skipBalanced(opener: string, closer: string): void {
    let open = 1;
    this.note("nesting too deep");
    this.pos += 2;
    while (open > 0) {
      const char = this.at();
      if (char === "") fail("unterminated expansion");
      if (char === opener) open += 1;
      if (char === closer) open -= 1;
      this.pos += 1;
    }
  }

  private backtick(draft: WordDraft, inDouble: boolean): void {
    const start = this.pos;
    const body = this.backtickBody(inDouble);
    draft.substitutions.push({ kind: "command", tokens: this.backtickTokens(body) });
    this.dynamic(draft, this.text.slice(start, this.pos), "commandSubstitution");
  }

  private backtickBody(inDouble: boolean): string {
    let body = "";
    this.pos += 1;
    for (;;) {
      const char = this.at();
      if (char === "") fail("unterminated backtick substitution");
      this.pos += 1;
      if (char === "`") return body;
      const next = this.at();
      const unescaped = char === "\\" && (BACKTICK_ESCAPABLE.has(next) || (inDouble && next === '"'));
      if (unescaped) this.pos += 1;
      body += unescaped ? next : char;
    }
  }

  /** Puste podstawienie skleja sąsiednie słowa, więc granice poleceń są niepewne. */
  private backtickTokens(body: string): readonly ShellToken[] {
    if (body.trim() === "") this.note("empty backtick substitution");
    if (!(this.level < this.maxDepth)) {
      this.note("nesting too deep");
      return [];
    }
    const inner = new Lexer(body, this.level + 1, this.maxDepth);
    const tokens = inner.run();
    if (inner.flaw !== undefined) this.note(inner.flaw);
    return tokens;
  }

  /** Zapis $(( o treści innej niż liczby i operatory jest czytany jak podstawienie polecenia z podpowłoką. */
  private arithmetic(draft: WordDraft): void {
    const end = this.arithmeticEnd();
    if (end === undefined) {
      this.note("arithmetic expansion is not statically checkable");
      this.substitution(draft, "command");
      return;
    }
    this.dynamic(draft, this.text.slice(this.pos, end), "expansion");
    this.pos = end;
  }

  private arithmeticEnd(): number | undefined {
    let open = 0;
    for (let index = this.pos + 3; index < this.text.length; index += 1) {
      const char = this.text[index] ?? "";
      if (char === ")" && open === 0) return this.text[index + 1] === ")" ? index + 2 : undefined;
      if (!ARITHMETIC_CHARACTER.test(char)) return undefined;
      if (char === "(") open += 1;
      if (char === ")") open -= 1;
    }
    return undefined;
  }

  private parameter(draft: WordDraft): void {
    const start = this.pos;
    const end = this.text.indexOf("}", start + 2);
    if (end !== -1 && CHECKABLE_PARAMETER.test(this.text.slice(start + 2, end))) this.pos = end + 1;
    else this.opaqueParameter(draft);
    this.dynamic(draft, this.text.slice(start, this.pos), "expansion");
  }

  /** Rozwinięcie niesprawdzalne jest czytane do zamknięcia z wydzieleniem podstawień, aby polecenia wewnętrzne były widoczne. */
  private opaqueParameter(draft: WordDraft): void {
    this.note("parameter expansion is not statically checkable");
    if (!(this.level < this.maxDepth)) return this.skipBalanced("{", "}");
    const scratch = emptyDraft();
    this.level += 1;
    this.pos += 2;
    while (this.at() !== "}") {
      if (this.at() === "") fail("unterminated parameter expansion");
      this.inner(scratch, this.at());
    }
    this.pos += 1;
    this.level -= 1;
    draft.substitutions.push(...scratch.substitutions);
    for (const feature of scratch.features) draft.features.add(feature);
  }

  private ansi(draft: WordDraft): void {
    const start = this.pos;
    let value = "";
    this.pos += 2;
    for (;;) {
      const char = this.at();
      if (char === "") fail("unterminated ANSI-C quote");
      this.pos += 1;
      if (char === "'") break;
      value += char === "\\" ? this.ansiEscape() : char;
    }
    if (CONTROL_CHARACTER.test(value) || !value.isWellFormed()) this.note("control character in an ANSI-C quote");
    this.quote(draft, this.text.slice(start, this.pos), value);
  }

  private ansiEscape(): string {
    const numeric = ANSI_NUMERIC.exec(this.text.slice(this.pos, this.pos + ANSI_WINDOW));
    if (numeric !== null) {
      this.pos += numeric[0].length;
      const decoded = ansiCharacter(numeric);
      if (decoded === undefined) this.note("unsupported ANSI-C escape");
      return decoded ?? "";
    }
    const char = this.at();
    if (char === "") fail("unterminated ANSI-C quote");
    this.pos += 1;
    if (char === "c") this.note("unsupported ANSI-C escape");
    return ANSI_SIMPLE[char] ?? `\\${char}`;
  }
}

/**
 * Dzieli polecenie powłoki na tokeny. W razie błędu wynik niesie pierwszy powód oraz tokeny poziomu
 * głównego, które udało się odczytać.
 *
 * @param source Treść polecenia powłoki.
 * @param maxDepth Dopuszczalna głębokość zagnieżdżenia.
 * @returns Wynik pomyślny z listą tokenów albo wynik błędu z powodem i tokenami częściowymi.
 */
function tokenize(source: string, maxDepth: number): Result<readonly ShellToken[], ShellLexError> {
  const lexer = new Lexer(source, 0, maxDepth);
  try {
    const tokens = lexer.run();
    return lexer.flaw === undefined ? ok(tokens) : err({ reason: lexer.flaw, partial: tokens });
  } catch (failure) {
    const reason = lexer.flaw ?? (failure instanceof LexFailure ? failure.message : "lexer failure");
    return err({ reason, partial: lexer.top });
  }
}

export { CONTROL_CHARACTER, tokenize };
export type {
  HeredocToken,
  OperatorToken,
  RedirectToken,
  ShellLexError,
  ShellToken,
  SubstitutionKind,
  WordFeature,
  WordSubstitution,
  WordToken,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
