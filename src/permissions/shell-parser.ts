// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: shell-parser (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł rozbiera polecenie powłoki na polecenia proste wraz z przypisaniami i
//   przekierowaniami oraz na znaczniki użytych konstrukcji; rozbiór niepełny albo konstrukcja
//   nierozpoznana dają wynik nierozstrzygnięty.
// Zależności: moduł korzysta z funkcji readGroup modułu config, z grupy PERMISSION, z funkcji i typów
//   leksera modułu shell-lexer oraz z typów polecenia modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { PERMISSION } from "./keys.ts";
import { CONTROL_CHARACTER, tokenize } from "./shell-lexer.ts";
import type { HeredocToken, RedirectToken, ShellToken, WordFeature, WordToken } from "./shell-lexer.ts";
import type {
  CommandAnalysis,
  CommandAnalyzer,
  ShellAssignment,
  ShellConstruct,
  ShellRedirect,
  SimpleCommand,
} from "./types.ts";

/**
 * Granice rozbioru polecenia. Pole `maxChars` określa dopuszczalną długość polecenia, a pole
 * `maxDepth` dopuszczalną głębokość zagnieżdżenia.
 */
interface ShellLimits {
  maxChars: number;
  maxDepth: number;
}

interface CommandDraft {
  words: WordToken[];
  assignments: ShellAssignment[];
  redirects: ShellRedirect[];
  nested: boolean;
}

type GroupOpener = "(" | "{";

/** `first` to indeks pierwszego polecenia grupy; ono niesie przekierowania całej grupy. */
interface GroupFrame {
  opener: GroupOpener;
  first: number;
}

/** `flaw` to pierwszy powód, dla którego rozbiór nie jest rozstrzygnięty. */
interface Collector {
  drafts: CommandDraft[];
  constructs: Set<ShellConstruct>;
  maxDepth: number;
  flaw: string | undefined;
}

/** Oczekiwane polecenie, trwające polecenie proste albo stan po zamknięciu grupy. */
type Phase = "start" | "command" | "closed";

/** Zakresy punktów kodowych znaków niewidocznych i odstępów spoza ASCII, które powłoka i czytelnik widzą inaczej. */
const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
  [0x85, 0x85],
  [0xa0, 0xa0],
  [0xad, 0xad],
  [0x1680, 0x1680],
  [0x180e, 0x180e],
  [0x2000, 0x200f],
  [0x2028, 0x202f],
  [0x205f, 0x206f],
  [0x3000, 0x3000],
  [0xfeff, 0xfeff],
];
const ASCII_LIMIT = 128;

const COMPOUND_WORDS: ReadonlySet<string> = new Set([
  "if",
  "then",
  "elif",
  "else",
  "fi",
  "for",
  "while",
  "until",
  "do",
  "done",
  "case",
  "esac",
  "select",
  "function",
  "time",
  "coproc",
  "[[",
]);

/** Słowa kończące konstrukcję złożoną; po nich dozwolone są przekierowania i separatory. */
const CLOSING_WORDS: ReadonlySet<string> = new Set(["fi", "done", "esac"]);

/** Słowa z nawiasem klamrowym, które nie są rozwinięciem nawiasów. */
const BRACE_WORDS: ReadonlySet<string> = new Set(["{", "}", "{}"]);

const DYNAMIC_FEATURES: ReadonlySet<WordFeature> = new Set(["expansion", "commandSubstitution", "processSubstitution"]);

const FEATURE_CONSTRUCTS: Readonly<Partial<Record<WordFeature, ShellConstruct>>> = {
  expansion: "expansion",
  commandSubstitution: "commandSubstitution",
  processSubstitution: "processSubstitution",
  glob: "glob",
};

const ASSIGNMENT_PREFIX = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/;

/** Nazwa z nawiasem kwadratowym na pozycji polecenia: powłoka czyta indeks tablicy do zamknięcia, także przez odstępy. */
const ARRAY_PREFIX = /^[A-Za-z_][A-Za-z0-9_]*\[/;
const DESCRIPTOR_TARGET = /^\d+-?$/;
const READ_OPERATORS: ReadonlySet<string> = new Set(["<", "<&"]);
const DUPLICATING_OPERATORS: ReadonlySet<string> = new Set([">&", "<&"]);

/** Zamknięcie deskryptora nie ma celu; lekser zwraca je jako jeden operator. */
const CLOSING_REDIRECTS: ReadonlySet<string> = new Set([">&-", "<&-"]);

/** Wartość z samych takich znaków ma w powłoce to samo znaczenie z cudzysłowami i bez nich. */
const PLAIN_WORD = /^[A-Za-z0-9_%+,./:=@-]+$/;

function isLiteral(word: WordToken): boolean {
  return !word.features.some((feature) => DYNAMIC_FEATURES.has(feature));
}

/** Słowo stałe nie zależy od środowiska ani od zawartości katalogu; tylda jest dopuszczalna. */
function isConstant(word: WordToken): boolean {
  return word.features.every((feature) => feature === "tilde");
}

/**
 * Zapis kanoniczny: słowo stałe ze zbędnymi cudzysłowami traci je, aby reguła widziała faktyczną nazwę.
 * Nazwa polecenia o postaci przypisania zachowuje zapis źródłowy, bo bez cudzysłowów znaczy co innego.
 */
function spelling(word: WordToken, index: number): string {
  const plain = word.features.length === 0 && PLAIN_WORD.test(word.value);
  return plain && !(index === 0 && ASSIGNMENT_PREFIX.test(word.value)) ? word.value : word.source;
}

function toAssignment(word: WordToken): ShellAssignment | undefined {
  const match = ASSIGNMENT_PREFIX.exec(word.bare);
  const name = match?.[1];
  if (match === null || name === undefined) return undefined;
  return { name, value: word.value.slice(match[0].length), literal: isLiteral(word) };
}

function redirectShape(operator: string, target: WordToken): Pick<ShellRedirect, "kind" | "access"> {
  if (operator === "<<<") return { kind: "inline" };
  const duplicates = DUPLICATING_OPERATORS.has(operator) && !target.quoted && DESCRIPTOR_TARGET.test(target.value);
  if (duplicates) return { kind: "descriptor" };
  return { kind: "file", access: READ_OPERATORS.has(operator) ? "read" : "write" };
}

function toRedirect(token: RedirectToken, target: WordToken): ShellRedirect {
  const redirect: ShellRedirect = {
    operator: token.operator,
    target: target.value,
    literal: isConstant(target),
    ...redirectShape(token.operator, target),
  };
  if (token.descriptor !== undefined) redirect.descriptor = token.descriptor;
  return redirect;
}

function toCommand(draft: CommandDraft): SimpleCommand {
  const [head, ...rest] = draft.words;
  const constant = head !== undefined && isConstant(head);
  return {
    text: draft.words.map(spelling).join(" "),
    name: constant ? head.value : "",
    args: rest.map((word) => word.value),
    assignments: draft.assignments,
    redirects: draft.redirects,
    literal: (head === undefined || constant) && draft.words.every(isLiteral),
    nested: draft.nested,
  };
}

/**
 * Automat jednej sekwencji poleceń; podstawienia rozbiera kolejny automat. Błąd składni jest zapisywany,
 * a rozbiór trwa, aby reguły odmowy widziały także polecenia stojące za konstrukcją nierozpoznaną.
 */
class SequenceParser {
  private readonly collector: Collector;
  private readonly nested: boolean;
  private readonly depth: number;
  private readonly stack: GroupFrame[] = [];
  private current: CommandDraft | undefined;
  private awaiting: RedirectToken | undefined;
  private closed: GroupFrame | undefined;
  private phase: Phase = "start";
  private required = false;

  constructor(collector: Collector, nested: boolean, depth: number) {
    this.collector = collector;
    this.nested = nested;
    this.depth = depth;
  }

  run(tokens: readonly ShellToken[]): void {
    for (const token of tokens) this.accept(token);
    if (this.awaiting !== undefined) this.note("redirect without a target");
    if (this.stack.length > 0) this.note("unclosed group");
    if (this.required) this.note("operator without a following command");
  }

  private note(reason: string): void {
    this.collector.flaw ??= reason;
  }

  private accept(token: ShellToken): void {
    if (this.awaiting !== undefined) return this.target(this.awaiting, token);
    switch (token.kind) {
      case "word":
        return this.word(token);
      case "redirect":
        if (CLOSING_REDIRECTS.has(token.operator)) return this.closeDescriptor(token);
        this.awaiting = token;
        return;
      case "heredoc":
        return this.heredoc(token);
      case "operator":
        return this.operator(token.text);
    }
  }

  private word(token: WordToken): void {
    if (this.phase === "closed") this.restart("unexpected word after a group");
    if (this.phase === "start" && this.reserved(token)) return;
    const draft = this.current ?? this.open();
    this.absorb(token);
    if (draft.words.length === 0 && ARRAY_PREFIX.test(token.bare)) this.note("array subscript at the command position");
    const assignment = draft.words.length === 0 ? toAssignment(token) : undefined;
    if (assignment === undefined) {
      draft.words.push(token);
      return;
    }
    draft.assignments.push(assignment);
    this.collector.constructs.add("assignment");
  }

  /** Słowo zastrzeżone działa tylko bez cudzysłowów i tylko tam, gdzie może zacząć się polecenie. */
  private reserved(token: WordToken): boolean {
    if (token.quoted || token.substitutions.length > 0) return false;
    const text = token.source;
    if (COMPOUND_WORDS.has(text)) this.compound(text, CLOSING_WORDS.has(text));
    else if (text === "{") this.push("{", "group");
    else if (text === "}") this.close("{");
    else if (text === "!") this.required = true;
    else return false;
    return true;
  }

  private compound(text: string, closes: boolean): void {
    this.collector.constructs.add("compound");
    this.note(`compound construct: ${text}`);
    this.separate(false);
    if (!closes) return;
    this.phase = "closed";
    this.closed = undefined;
  }

  private absorb(token: WordToken): void {
    if (token.features.includes("brace") && !BRACE_WORDS.has(token.source)) this.note("brace expansion");
    for (const feature of token.features) {
      const construct = FEATURE_CONSTRUCTS[feature];
      if (construct !== undefined) this.collector.constructs.add(construct);
    }
    for (const substitution of token.substitutions)
      new SequenceParser(this.collector, true, this.depth + 1).run(substitution.tokens);
  }

  private open(): CommandDraft {
    const draft: CommandDraft = {
      words: [],
      assignments: [],
      redirects: [],
      nested: this.nested || this.stack.length > 0,
    };
    this.collector.drafts.push(draft);
    this.current = draft;
    this.phase = "command";
    this.required = false;
    return draft;
  }

  private target(operator: RedirectToken, token: ShellToken): void {
    this.awaiting = undefined;
    if (token.kind !== "word") {
      this.note("redirect without a target");
      return this.accept(token);
    }
    this.absorb(token);
    const redirect = toRedirect(operator, token);
    this.collector.constructs.add(redirect.kind === "inline" ? "herestring" : "redirect");
    this.attach(redirect);
  }

  private closeDescriptor(token: RedirectToken): void {
    const redirect: ShellRedirect = { operator: token.operator.slice(0, -1), kind: "descriptor", target: "-", literal: true };
    if (token.descriptor !== undefined) redirect.descriptor = token.descriptor;
    this.collector.constructs.add("redirect");
    this.attach(redirect);
  }

  private heredoc(token: HeredocToken): void {
    const redirect: ShellRedirect = { operator: token.operator, kind: "inline", target: token.delimiter, literal: true };
    if (token.descriptor !== undefined) redirect.descriptor = token.descriptor;
    this.collector.constructs.add("heredoc");
    this.attach(redirect);
  }

  /**
   * Przekierowanie po grupie trafia do jej pierwszego polecenia: cel jest widoczny raz, a koszt nie rośnie z
   * liczbą poleceń grupy. Po konstrukcji złożonej zostaje jako osobny wpis bez nazwy.
   */
  private attach(redirect: ShellRedirect): void {
    const frame = this.phase === "closed" ? this.closed : undefined;
    const draft = frame === undefined ? this.current : this.collector.drafts[frame.first];
    (draft ?? this.open()).redirects.push(redirect);
  }

  private operator(text: string): void {
    switch (text) {
      case "\n":
        if (this.phase !== "start") this.separate(false);
        return;
      case ";":
        return this.terminate("list", false);
      case "&":
        return this.terminate("background", false);
      case "&&":
      case "||":
        return this.terminate("list", true);
      case "|":
      case "|&":
        return this.terminate("pipeline", true);
      case "(":
        if (this.phase !== "start") this.restart("unexpected parenthesis");
        return this.push("(", "subshell");
      case ")":
        return this.close("(");
      default:
        return this.compound(text, false);
    }
  }

  private terminate(construct: ShellConstruct, required: boolean): void {
    if (this.phase === "start") this.note("operator without a command");
    this.collector.constructs.add(construct);
    this.separate(required);
  }

  private separate(required: boolean): void {
    this.current = undefined;
    this.phase = "start";
    this.required = required;
  }

  private restart(reason: string): void {
    this.note(reason);
    this.separate(false);
  }

  private push(opener: GroupOpener, construct: ShellConstruct): void {
    if (!(this.stack.length + this.depth < this.collector.maxDepth)) this.note("nesting too deep");
    this.stack.push({ opener, first: this.collector.drafts.length });
    this.collector.constructs.add(construct);
  }

  private close(opener: GroupOpener): void {
    const frame = this.stack.at(-1);
    if (frame === undefined || frame.opener !== opener) return this.restart("unbalanced group");
    this.stack.pop();
    if (this.required || this.collector.drafts.length === frame.first) this.note("incomplete group");
    this.current = undefined;
    this.phase = "closed";
    this.closed = frame;
  }
}

function hasHiddenCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= ASCII_LIMIT && HIDDEN_RANGES.some(([low, high]) => code >= low && code <= high)) return true;
  }
  return false;
}

function rejectInput(command: string, limits: ShellLimits): string | undefined {
  if (!(command.length <= limits.maxChars)) return "command exceeds the length limit";
  if (!command.isWellFormed()) return "lone surrogate";
  if (CONTROL_CHARACTER.test(command)) return "control character";
  if (hasHiddenCharacter(command)) return "invisible or non-ASCII whitespace character";
  return undefined;
}

/**
 * Rozbiera polecenie powłoki. Stan nierozstrzygnięty niesie pierwszy powód oraz polecenia, które
 * udało się odczytać; polecenie dłuższe niż granica jest czytane wyłącznie do granicy.
 *
 * @param command Treść polecenia powłoki.
 * @param limits Granice rozbioru polecenia.
 * @returns Wynik analizy polecenia obejmujący polecenia proste, konstrukcje oraz stan rozbioru.
 */
function analyzeCommand(command: string, limits: ShellLimits): CommandAnalysis {
  const collector: Collector = {
    drafts: [],
    constructs: new Set(),
    maxDepth: limits.maxDepth,
    flaw: rejectInput(command, limits),
  };
  const lexed = tokenize(command.slice(0, limits.maxChars), limits.maxDepth);
  if (!lexed.ok) collector.flaw ??= lexed.error.reason;
  try {
    new SequenceParser(collector, false, 0).run(lexed.ok ? lexed.value : lexed.error.partial);
  } catch {
    collector.flaw ??= "parser failure";
  }
  const commands = collector.drafts.map(toCommand);
  const constructs = [...collector.constructs];
  if (collector.flaw === undefined) return { status: "parsed", commands, constructs };
  return { status: "undetermined", commands, constructs, reason: collector.flaw };
}

/**
 * Tworzy analizator poleceń powłoki związany z zadanymi granicami rozbioru.
 *
 * @param limits Granice rozbioru polecenia.
 * @returns Analizator poleceń powłoki.
 */
function createCommandAnalyzer(limits: ShellLimits): CommandAnalyzer {
  return { analyze: (command) => analyzeCommand(command, limits) };
}

function positiveInteger(value: number, fallback: number): number {
  const whole = Math.floor(value);
  return whole >= 1 ? whole : fallback;
}

/**
 * Wyznacza granice rozbioru z grupy konfiguracji PERMISSION; wartość niedodatnia albo nieliczbowa
 * ustępuje wartości domyślnej odpowiedniego klucza.
 *
 * @param env źródło zmiennych konfiguracji.
 * @returns Granice rozbioru polecenia.
 */
function shellLimitsFromConfig(env: EnvSource): ShellLimits {
  const values = readGroup(PERMISSION, env);
  return {
    maxChars: positiveInteger(values.COMMAND_MAX_CHARS, PERMISSION.members.COMMAND_MAX_CHARS.fallback),
    maxDepth: positiveInteger(values.COMMAND_MAX_DEPTH, PERMISSION.members.COMMAND_MAX_DEPTH.fallback),
  };
}

export { analyzeCommand, createCommandAnalyzer, shellLimitsFromConfig };
export type { ShellLimits };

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
