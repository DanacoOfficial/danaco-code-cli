// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: rule-syntax (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł rozbiera i zapisuje tekstową postać reguły uprawnień obejmującą samą
//   nazwę narzędzia albo postać „Narzędzie(specyfikator)” ze znakami ucieczki; niepoprawny zapis daje
//   wynik błędu, nigdy reguły domyślnej.
// Zależności: moduł korzysta z funkcji err i ok oraz z typu Result sektora współdzielonego, a także
//   z typów kodeka i reguły modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { RuleCodec, RuleEffect, RuleSyntaxError, RuleSyntaxErrorCode, RuleValue } from "./types.ts";

const MCP_PREFIX = "mcp__";
const MCP_SEPARATOR = "__";
const WILDCARD = "*";
const ESCAPE = "\\";
const TOOL_NAME = /^[A-Za-z0-9_.*-]+$/;

function failure(code: RuleSyntaxErrorCode, message: string, text: string): Result<never, RuleSyntaxError> {
  return err({ code, message, text });
}

/** Nawias jest nawiasem składni, gdy poprzedza go parzysta liczba odwrotnych ukośników. */
function isSyntaxAt(text: string, index: number): boolean {
  let escapes = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === ESCAPE; cursor--) escapes++;
  return escapes % 2 === 0;
}

function firstSyntax(text: string, paren: string): number {
  for (let index = 0; index < text.length; index++) {
    if (text[index] === paren && isSyntaxAt(text, index)) return index;
  }
  return -1;
}

function lastSyntax(text: string, paren: string): number {
  for (let index = text.length - 1; index >= 0; index--) {
    if (text[index] === paren && isSyntaxAt(text, index)) return index;
  }
  return -1;
}

/** Gwiazdka reguły zezwolenia jest dozwolona tylko za dosłownym przedrostkiem mcp__<serwer>__. */
function wildcardFollowsServer(name: string): boolean {
  if (!name.startsWith(MCP_PREFIX)) return false;
  const rest = name.slice(MCP_PREFIX.length);
  const separator = rest.indexOf(MCP_SEPARATOR);
  return separator > 0 && rest.indexOf(WILDCARD) >= separator + MCP_SEPARATOR.length;
}

function checkTool(name: string, effect: RuleEffect | undefined, text: string): Result<string, RuleSyntaxError> {
  if (name === "") return failure("missing-tool", "the rule has no tool name before the parenthesis", text);
  if (!TOOL_NAME.test(name))
    return failure("invalid-tool", "the tool name contains a character outside the allowed set", text);
  if (effect === "allow" && name.includes(WILDCARD) && !wildcardFollowsServer(name))
    return failure("wildcard-tool", "an allow rule accepts a wildcard only after mcp__<server>__", text);
  return ok(name);
}

function unescapeContent(raw: string): string {
  return raw.replaceAll("\\(", "(").replaceAll("\\)", ")").replaceAll("\\\\", "\\");
}

function escapeContent(content: string): string {
  return content.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
}

function toolOnly(name: string, effect: RuleEffect | undefined, text: string): Result<RuleValue, RuleSyntaxError> {
  const tool = checkTool(name, effect, text);
  return tool.ok ? ok({ tool: tool.value }) : tool;
}

/**
 * Rozbiera tekstowy zapis reguły uprawnień do postaci wartości reguły. Zapis obejmuje samą nazwę
 * narzędzia albo postać „Narzędzie(specyfikator)” ze znakami ucieczki. Skutek „allow” włącza kontrolę
 * gwiazdki w nazwie narzędzia.
 *
 * @param text Tekstowy zapis reguły.
 * @param effect Opcjonalny skutek reguły wpływający na kontrolę gwiazdki.
 * @returns Wynik pomyślny z wartością reguły albo wynik błędu z opisem niepoprawnego zapisu.
 */
function parseRule(text: string, effect?: RuleEffect): Result<RuleValue, RuleSyntaxError> {
  const trimmed = text.trim();
  if (trimmed === "") return failure("empty", "the rule is empty", text);
  const open = firstSyntax(trimmed, "(");
  const close = lastSyntax(trimmed, ")");
  if (open === -1 && close === -1) return toolOnly(trimmed, effect, text);
  if (open === -1 || close !== trimmed.length - 1)
    return failure("malformed", "the rule needs one opening parenthesis and a closing parenthesis at its end", text);
  const tool = checkTool(trimmed.slice(0, open), effect, text);
  if (!tool.ok) return tool;
  const raw = trimmed.slice(open + 1, close);
  if (raw.trim() === "") return failure("empty-content", "the rule has an empty specifier", text);
  if (raw === WILDCARD) return ok({ tool: tool.value });
  if (tool.value.startsWith(MCP_PREFIX))
    return failure("mcp-content", "a rule for an MCP tool takes no specifier", text);
  return ok({ tool: tool.value, content: unescapeContent(raw) });
}

/**
 * Zapisuje wartość reguły w postaci tekstowej, stanowiącej operację odwrotną do rozbioru. Reguła bez
 * specyfikatora jest zapisywana jako sama nazwa narzędzia.
 *
 * @param value Wartość reguły do zapisu.
 * @returns Tekstowy zapis reguły.
 */
function formatRule(value: RuleValue): string {
  if (value.content === undefined || value.content === "") return value.tool;
  return `${value.tool}(${escapeContent(value.content)})`;
}

/**
 * Kodek reguł łączący rozbiór z wymaganym skutkiem oraz zapis tekstowy, przeznaczony dla modułów,
 * które odczytują i utrwalają reguły.
 */
const ruleCodec: RuleCodec = { parse: (text, effect) => parseRule(text, effect), format: formatRule };

export { parseRule, formatRule, ruleCodec };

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
