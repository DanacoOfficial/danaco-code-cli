// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rozbiór i zapis tekstowy reguły uprawnień: sama nazwa narzędzia albo Narzędzie(specyfikator) ze
// znakami ucieczki. Błędny zapis daje błąd, nigdy regułę domyślną.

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

/** Rozbiera zapis reguły; skutek `allow` włącza kontrolę gwiazdki w nazwie narzędzia. */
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

/** Zapis odwrotny do `parseRule`; reguła bez specyfikatora to sama nazwa narzędzia. */
function formatRule(value: RuleValue): string {
  if (value.content === undefined || value.content === "") return value.tool;
  return `${value.tool}(${escapeContent(value.content)})`;
}

/** Rozbiór z wymaganym skutkiem i zapis dla modułów, które czytają i utrwalają reguły. */
const ruleCodec: RuleCodec = { parse: (text, effect) => parseRule(text, effect), format: formatRule };

export { parseRule, formatRule, ruleCodec };
