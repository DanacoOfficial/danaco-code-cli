// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: rule-match (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł dopasowuje reguły uprawnień do faktów żądania, obejmujących nazwę
//   narzędzia, polecenia składowe powłoki, ścieżki oraz host; rozstrzygnięcie zachowuje precedencję:
//   odmowa, następnie pytanie, następnie zezwolenie.
// Zależności: moduł korzysta z funkcji matchGlob modułu glob oraz z typów polecenia, reguły i
//   dopasowania modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { matchGlob } from "./glob.ts";
import type {
  CommandAnalysis,
  CommandAnalyzer,
  MatchEnvironment,
  PathAccess,
  PermissionRule,
  RuleEffect,
  RuleSubject,
  RuleVerdict,
  SimpleCommand,
  SubjectCommand,
  SubjectPath,
} from "./types.ts";

/**
 * Fakty polecenia powłoki wykorzystywane przez reguły. Pole `commands` zawiera polecenia składowe, a
 * pole `commandsComplete` znacznik pełnego rozbioru polecenia.
 */
interface CommandFacts {
  commands: readonly SubjectCommand[];
  commandsComplete: boolean;
}

interface PathAnchor {
  base: string;
  pattern: string;
}

/** Stały człon specyfikatora szukany w tekście polecenia o niepełnym rozbiorze. */
interface Piece {
  text: string;
  startsWord: boolean;
  endsWord: boolean;
}

type Element = { kind: "command"; command: SubjectCommand } | { kind: "path"; path: SubjectPath } | { kind: "content" };

/** Reguła odnosząca się do żądania: przez nazwę narzędzia (`direct`) albo przez rodzinę ścieżek (`access`). */
interface Candidate {
  rule: PermissionRule;
  direct: boolean;
  access: PathAccess | undefined;
}

interface Probe {
  subject: RuleSubject;
  environment: MatchEnvironment;
  elements: readonly Element[];
}

const MCP_PREFIX = "mcp__";
const MCP_SEPARATOR = "__";
const DOMAIN_PREFIX = "domain:";
const LEGACY_PREFIX_MARK = ":*";
const WILDCARD = "*";
const ESCAPE = "\\";
const QUOTING = /['"\\]/g;
const WORD_CHAR = /[\w-]/;
const BLANK = /[ \t]/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const NON_ASCII = /[^\p{ASCII}]/u;
const RESTRICTIVE_EFFECTS: readonly RuleEffect[] = ["deny", "ask"];
const NO_WRAPPERS: ReadonlySet<string> = new Set();

/** Rodziny reguł ścieżek: nazwa reguły i rodzaj dostępu, którego dotyczy. */
const PATH_FAMILIES: ReadonlyMap<string, PathAccess> = new Map<string, PathAccess>([
  ["Edit", "write"],
  ["Read", "read"],
]);

/** Dopasowuje cały tekst do stałych członów rozdzielonych gwiazdkami. */
function matchParts(parts: readonly string[], text: string): boolean {
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  if (parts.length < 2) return first === text;
  const limit = text.length - last.length;
  if (limit < first.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  let position = first.length;
  for (const middle of parts.slice(1, -1)) {
    const at = text.indexOf(middle, position);
    if (at === -1 || at + middle.length > limit) return false;
    position = at + middle.length;
  }
  return true;
}

/** Serwer narzędzia MCP: człon nazwy do pierwszego separatora. */
function serverOfTool(tool: string): string | undefined {
  if (!tool.startsWith(MCP_PREFIX)) return undefined;
  const rest = tool.slice(MCP_PREFIX.length);
  const separator = rest.indexOf(MCP_SEPARATOR);
  return separator > 0 ? rest.slice(0, separator) : undefined;
}

/**
 * Sprawdza, czy wzorzec nazwy obejmuje narzędzie przez równość, gwiazdkę albo wskazanie całego
 * serwera MCP w postaci „mcp__serwer”.
 *
 * @param pattern Wzorzec nazwy narzędzia zapisany w regule.
 * @param tool Nazwa narzędzia będąca przedmiotem dopasowania.
 * @returns Wartość logiczna „prawda”, gdy wzorzec obejmuje narzędzie.
 */
function matchToolName(pattern: string, tool: string): boolean {
  if (pattern === "" || tool === "") return false;
  if (pattern === tool) return true;
  if (pattern.includes(WILDCARD)) return matchParts(pattern.split(WILDCARD), tool);
  if (!pattern.startsWith(MCP_PREFIX)) return false;
  const server = pattern.slice(MCP_PREFIX.length);
  return server !== "" && !server.includes(MCP_SEPARATOR) && serverOfTool(tool) === server;
}

function collapseBlanks(text: string): string {
  return text.replace(/[ \t]+/g, " ");
}

/** Dawny zapis „przedrostek:*” jest równoważny zapisowi „przedrostek *”. */
function modernSpecifier(specifier: string): string {
  const trimmed = specifier.trim();
  const legacy = trimmed.length > LEGACY_PREFIX_MARK.length && trimmed.endsWith(LEGACY_PREFIX_MARK);
  return collapseBlanks(legacy ? `${trimmed.slice(0, -LEGACY_PREFIX_MARK.length)} ${WILDCARD}` : trimmed);
}

/** Stałe człony wzorca rozdzielone gwiazdkami niechronionymi; wzorzec bez takiej gwiazdki daje brak wyniku. */
function wildcardParts(pattern: string): string[] | undefined {
  const parts: string[] = [];
  let current = "";
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index] ?? "";
    const next = pattern[index + 1];
    if (char === ESCAPE && (next === WILDCARD || next === ESCAPE)) {
      current += next;
      index++;
    } else if (char === WILDCARD) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  if (parts.length === 0) return undefined;
  parts.push(current);
  return parts;
}

/**
 * Sprawdza, czy specyfikator obejmuje pojedyncze polecenie składowe. Wzorzec „x *” z jedyną gwiazdką
 * obejmuje także samo „x”.
 *
 * @param specifier Specyfikator polecenia zapisany w regule.
 * @param command Tekst polecenia składowego.
 * @returns Wartość logiczna „prawda”, gdy specyfikator obejmuje polecenie.
 */
function matchCommandSpecifier(specifier: string, command: string): boolean {
  const pattern = modernSpecifier(specifier);
  const text = collapseBlanks(command.trim());
  const parts = wildcardParts(pattern);
  if (parts === undefined) return pattern === text;
  if (matchParts(parts, text)) return true;
  const head = parts[0] ?? "";
  return parts.length === 2 && parts[1] === "" && head.endsWith(" ") && text === head.slice(0, -1);
}

function withoutPort(host: string): string {
  const colon = host.lastIndexOf(":");
  return colon !== -1 && /^\d*$/.test(host.slice(colon + 1)) ? host.slice(0, colon) : host;
}

/** Zapis ASCII nazwy hosta zawierającej znaki spoza ASCII; nazwa nierozpoznana wraca bez zmian; funkcja wewnętrzna modułu. */
function asciiHost(host: string): string {
  if (!NON_ASCII.test(host)) return host;
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return host;
  }
}

/** Host do porównania: bez wielkości liter, portu i końcowych kropek. */
function normalizeHost(value: string): string {
  const lowered = value.trim().toLowerCase();
  const bracket = lowered.startsWith("[") ? lowered.indexOf("]") : -1;
  const bare = bracket === -1 ? withoutPort(lowered) : lowered.slice(0, bracket + 1);
  let end = bare.length;
  while (end > 0 && bare[end - 1] === ".") end--;
  return asciiHost(bare.slice(0, end));
}

/**
 * Sprawdza, czy wzorzec „domain:” obejmuje host. Dopasowanie obejmuje cały host albo poddomenę w
 * zapisie „*.”, nigdy podciąg.
 *
 * @param specifier Specyfikator domeny zapisany w regule.
 * @param host Nazwa hosta żądania.
 * @returns Wartość logiczna „prawda”, gdy wzorzec obejmuje host.
 */
function matchDomainSpecifier(specifier: string, host: string): boolean {
  if (!specifier.startsWith(DOMAIN_PREFIX)) return false;
  const pattern = specifier.slice(DOMAIN_PREFIX.length).trim();
  const target = normalizeHost(host);
  if (pattern === "" || target === "") return false;
  if (pattern === WILDCARD) return true;
  const subdomains = pattern.startsWith("*.");
  const name = normalizeHost(subdomains ? pattern.slice(2) : pattern);
  if (name === "" || name.includes(WILDCARD)) return false;
  if (!subdomains) return name === target;
  if (!target.endsWith(`.${name}`)) return false;
  const labels = target.slice(0, -name.length);
  return labels.length > 1 && !labels.startsWith(".") && !labels.includes("..");
}

/**
 * Wyznacza znormalizowaną nazwę hosta adresu w protokole http albo https; inna wartość daje brak
 * wyniku.
 *
 * @param value Adres poddawany rozbiorowi albo wartość undefined.
 * @returns Znormalizowana nazwa hosta albo wartość undefined, gdy adresu nie można rozpoznać.
 */
function hostOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  const host = normalizeHost(url.hostname);
  return host === "" ? undefined : host;
}

/** Kotwica: podwójny ukośnik to korzeń systemu plików, tylda katalog domowy, ukośnik korzeń źródła ustawień. */
function pathAnchor(specifier: string, root: string | undefined, environment: MatchEnvironment): PathAnchor {
  if (specifier.startsWith("//")) return { base: "/", pattern: specifier.slice(1) };
  if (specifier.startsWith("~/")) return { base: environment.home, pattern: specifier.slice(1) };
  if (specifier.startsWith("/")) return { base: root ?? environment.cwd, pattern: specifier };
  return { base: environment.cwd, pattern: specifier };
}

/**
 * Sprawdza, czy specyfikator ścieżki obejmuje kanoniczną ścieżkę żądania. Parametr korzenia wskazuje
 * korzeń źródła ustawień reguły.
 *
 * @param specifier Specyfikator ścieżki zapisany w regule.
 * @param path Kanoniczna ścieżka żądania.
 * @param root Korzeń źródła ustawień reguły albo wartość undefined.
 * @param environment Środowisko dopasowania z funkcją rozwiązywania ścieżek.
 * @returns Wartość logiczna „prawda”, gdy specyfikator obejmuje ścieżkę.
 */
function matchPathSpecifier(
  specifier: string,
  path: string,
  root: string | undefined,
  environment: MatchEnvironment,
): boolean {
  const anchor = pathAnchor(specifier, root, environment);
  const canonical = environment.resolver.canonicalize(anchor.base);
  const base = canonical.ok ? canonical.value : environment.resolver.normalize(anchor.base);
  return matchGlob(anchor.pattern, path, base);
}

function analysisOf(command: string, analyzer: CommandAnalyzer): CommandAnalysis | undefined {
  try {
    return analyzer.analyze(command);
  } catch {
    return undefined;
  }
}

/** Zapisy polecenia opakowanego: każdy końcowy ciąg argumentów i polecenia rozebrane z argumentu będącego tekstem powłoki. */
function wrappedForms(simple: SimpleCommand, analyzer: CommandAnalyzer): string[] {
  const forms = simple.args.map((_, index) => simple.args.slice(index).join(" "));
  for (const script of simple.args.filter((argument) => BLANK.test(argument))) {
    forms.push(...(analysisOf(script, analyzer)?.commands ?? []).map((inner) => inner.text));
  }
  return forms;
}

function subjectCommand(simple: SimpleCommand, analyzer: CommandAnalyzer, wrappers: ReadonlySet<string>): SubjectCommand {
  const command = { text: simple.text, allowEligible: simple.assignments.length === 0 && simple.name !== "" };
  const wrapped = wrappers.has(simple.name.slice(simple.name.lastIndexOf("/") + 1));
  return wrapped ? { ...command, inner: wrappedForms(simple, analyzer) } : command;
}

/**
 * Wyznacza fakty polecenia powłoki na podstawie jego rozbioru. Rozbiór niepełny, pusty albo
 * przerwany wyjątkiem dodaje wpis całego tekstu bez prawa do zezwolenia. Polecenie o nazwie
 * należącej do zbioru opakowań niesie zapisy polecenia opakowanego, widoczne wyłącznie dla reguł
 * odmowy i pytania.
 *
 * @param command Tekst polecenia powłoki.
 * @param analyzer Analizator poleceń powłoki.
 * @param wrappers Zbiór nazw poleceń opakowujących inne polecenia.
 * @returns Fakty polecenia powłoki.
 */
function commandFacts(command: string, analyzer: CommandAnalyzer, wrappers: ReadonlySet<string> = NO_WRAPPERS): CommandFacts {
  const analysis = analysisOf(command, analyzer);
  const commands = (analysis?.commands ?? []).map((simple) => subjectCommand(simple, analyzer, wrappers));
  const commandsComplete = analysis?.status === "parsed" && commands.length > 0;
  if (!commandsComplete) commands.push({ text: command, allowEligible: false });
  return { commands, commandsComplete };
}

function withoutDirectory(text: string): string {
  const trimmed = text.trimStart();
  const end = trimmed.search(/\s/);
  const name = end === -1 ? trimmed : trimmed.slice(0, end);
  return name.slice(name.lastIndexOf("/") + 1) + trimmed.slice(name.length);
}

/** Zapisy polecenia sprawdzane przez reguły odmowy i pytania: także bez cudzysłowów i bez katalogu w nazwie. */
function restrictiveForms(text: string): string[] {
  const bare = text.replace(QUOTING, "");
  return [text, bare, withoutDirectory(text), withoutDirectory(bare)];
}

function restrictedBy(specifier: string, command: SubjectCommand): boolean {
  const texts = [command.text, ...(command.inner ?? [])];
  return texts.some((text) => restrictiveForms(text).some((form) => matchCommandSpecifier(specifier, form)));
}

function specifierPieces(specifier: string): Piece[] {
  const pattern = modernSpecifier(specifier);
  const parts = wildcardParts(pattern) ?? [pattern];
  const pieces = parts.map(
    (part, index): Piece => ({
      text: part.trim(),
      startsWord: index === 0 || BLANK.test(part[0] ?? ""),
      endsWord: index === parts.length - 1 || BLANK.test(part[part.length - 1] ?? ""),
    }),
  );
  return pieces.filter((piece) => piece.text !== "");
}

function pieceAt(piece: Piece, text: string, from: number): number {
  const onBounds = (at: number): boolean =>
    !(piece.startsWord && WORD_CHAR.test(text[at - 1] ?? "")) &&
    !(piece.endsWord && WORD_CHAR.test(text[at + piece.text.length] ?? ""));
  let at = text.indexOf(piece.text, from);
  while (at !== -1 && !onBounds(at)) at = text.indexOf(piece.text, at + 1);
  return at;
}

function piecesInOrder(pieces: readonly Piece[], text: string): boolean {
  let position = 0;
  for (const piece of pieces) {
    const at = pieceAt(piece, text, position);
    if (at === -1) return false;
    position = at + piece.text.length;
  }
  return true;
}

/** Czy stałe człony specyfikatora występują kolejno, na granicach słów, w tekście polecenia. */
function mentionedInText(specifier: string, text: string): boolean {
  const pieces = specifierPieces(specifier);
  if (!pieces.some((piece) => LETTER_OR_DIGIT.test(piece.text))) return false;
  const flat = collapseBlanks(text.replaceAll("\\\n", ""));
  return piecesInOrder(pieces, flat) || piecesInOrder(pieces, flat.replace(QUOTING, ""));
}

function subjectElements(subject: RuleSubject): Element[] {
  const commands = (subject.commands ?? []).map((command): Element => ({ kind: "command", command }));
  const paths = (subject.paths ?? []).map((path): Element => ({ kind: "path", path }));
  if (subject.commands === undefined && paths.length === 0) return [{ kind: "content" }];
  return [...commands, ...paths];
}

function candidatesFor(rules: readonly PermissionRule[], subject: RuleSubject): Candidate[] {
  const accesses = new Set((subject.paths ?? []).map((path) => path.access));
  return rules
    .map((rule): Candidate => {
      return { rule, direct: matchToolName(rule.tool, subject.tool), access: PATH_FAMILIES.get(rule.tool) };
    })
    .filter((candidate) => candidate.direct || (candidate.access !== undefined && accesses.has(candidate.access)));
}

function isWhole(candidate: Candidate): boolean {
  return candidate.direct && candidate.rule.content === undefined;
}

function hostMatches(candidate: Candidate, subject: RuleSubject): boolean {
  const specifier = candidate.rule.content;
  if (!candidate.direct || specifier === undefined || subject.host === undefined) return false;
  return matchDomainSpecifier(specifier, subject.host);
}

/** Reguła rodziny obejmuje tylko ścieżki o swoim dostępie; inna reguła tylko żądanie bez poleceń. */
function coversPath(candidate: Candidate, path: SubjectPath, probe: Probe): boolean {
  const { rule, access, direct } = candidate;
  const inScope = access === undefined ? direct && probe.subject.commands === undefined : path.access === access;
  if (!inScope) return false;
  if (rule.content === undefined) return true;
  if (rule.content.startsWith(DOMAIN_PREFIX)) return false;
  return matchPathSpecifier(rule.content, path.path, rule.root, probe.environment);
}

/** Czy reguła obejmuje element żądania; reguła całego narzędzia obejmuje każdy element. */
function covers(candidate: Candidate, element: Element, probe: Probe, restrictive: boolean): boolean {
  if (isWhole(candidate)) return true;
  if (element.kind === "path") return coversPath(candidate, element.path, probe);
  const specifier = candidate.rule.content;
  if (!candidate.direct || specifier === undefined) return false;
  if (specifier.startsWith(DOMAIN_PREFIX)) return element.kind === "content" && hostMatches(candidate, probe.subject);
  if (element.kind === "content") return specifier === probe.subject.content;
  if (!restrictive) return matchCommandSpecifier(specifier, element.command.text);
  return restrictedBy(specifier, element.command);
}

function mentionedInIncomplete(candidate: Candidate, subject: RuleSubject): boolean {
  const specifier = candidate.rule.content;
  if (!candidate.direct || specifier === undefined || subject.commandsComplete !== false) return false;
  if (specifier.startsWith(DOMAIN_PREFIX)) return false;
  return (subject.commands ?? []).some((command) => mentionedInText(specifier, command.text));
}

/** Odmowa i pytanie: wystarcza jeden element, host albo wzmianka w poleceniu o niepełnym rozbiorze. */
function restricts(candidate: Candidate, probe: Probe): boolean {
  if (isWhole(candidate) || hostMatches(candidate, probe.subject)) return true;
  if (probe.elements.some((element) => covers(candidate, element, probe, true))) return true;
  return mentionedInIncomplete(candidate, probe.subject);
}

/** Zezwolenie: każdy element objęty regułą i rozbiór pełny; inaczej zezwala tylko reguła całego narzędzia. */
function allowingRule(candidates: readonly Candidate[], probe: Probe): PermissionRule | undefined {
  const { subject, elements } = probe;
  const eligible = (subject.commands ?? []).every((command) => command.allowEligible);
  if (!eligible || elements.length === 0 || subject.commandsComplete === false) return candidates.find(isWhole)?.rule;
  const covering = elements.map((element) => candidates.find((candidate) => covers(candidate, element, probe, false)));
  return covering.includes(undefined) ? undefined : covering[0]?.rule;
}

/**
 * Rozstrzyga reguły uprawnień wobec faktów żądania, zachowując precedencję: odmowa, następnie
 * pytanie, następnie zezwolenie.
 *
 * @param rules Lista reguł uprawnień poddawanych ocenie.
 * @param subject Podmiot żądania obejmujący narzędzie, polecenia, ścieżki i host.
 * @param environment Środowisko dopasowania z funkcją rozwiązywania ścieżek.
 * @returns Wynik dopasowania z regułą i jej źródłem albo wartość undefined, gdy żadna reguła nie pasuje.
 */
function matchRules(
  rules: readonly PermissionRule[],
  subject: RuleSubject,
  environment: MatchEnvironment,
): RuleVerdict | undefined {
  const probe: Probe = { subject, environment, elements: subjectElements(subject) };
  const candidates = candidatesFor(rules, subject);
  for (const effect of RESTRICTIVE_EFFECTS) {
    const hit = candidates.find((candidate) => candidate.rule.effect === effect && restricts(candidate, probe));
    if (hit !== undefined) return { effect, rule: hit.rule, source: hit.rule.source };
  }
  const allowing = candidates.filter((candidate) => candidate.rule.effect === "allow");
  const rule = allowingRule(allowing, probe);
  return rule === undefined ? undefined : { effect: "allow", rule, source: rule.source };
}

export {
  matchToolName,
  matchCommandSpecifier,
  matchPathSpecifier,
  matchDomainSpecifier,
  hostOf,
  commandFacts,
  matchRules,
};
export type { CommandFacts };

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
