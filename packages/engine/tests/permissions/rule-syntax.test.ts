// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/rule-syntax.test.ts
// Responsibility:   Moduł rule-syntax.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { formatRule, parseRule, ruleCodec } from "@danaco-code-cli/engine/permissions/rule-syntax.ts";
import type { RuleEffect, RuleSyntaxErrorCode, RuleValue } from "@danaco-code-cli/engine/permissions/types.ts";

function parsed(text: string, effect?: RuleEffect): RuleValue {
  const result = parseRule(text, effect);
  if (!result.ok) throw new Error(`unexpected syntax error ${result.error.code} for ${text}`);
  return result.value;
}

function errorCode(text: string, effect?: RuleEffect): RuleSyntaxErrorCode | "parsed" {
  const result = parseRule(text, effect);
  return result.ok ? "parsed" : result.error.code;
}

test("a bare tool name parses to a rule for the whole tool", () => {
  expect(parsed("Bash")).toEqual({ tool: "Bash" });
  expect(parsed("  Read\n")).toEqual({ tool: "Read" });
  expect(parsed("mcp__files__read")).toEqual({ tool: "mcp__files__read" });
});

test("a specifier in parentheses becomes the rule content", () => {
  expect(parsed("Bash(git *)")).toEqual({ tool: "Bash", content: "git *" });
  expect(parsed("Edit(docs/**)")).toEqual({ tool: "Edit", content: "docs/**" });
  expect(parsed("Read(~/.zshrc)")).toEqual({ tool: "Read", content: "~/.zshrc" });
  expect(parsed("WebFetch(domain:*.google.com)")).toEqual({ tool: "WebFetch", content: "domain:*.google.com" });
});

test("parentheses between the first opening and the last closing one are literal", () => {
  expect(parsed('Bash(python -c "print(1)")')).toEqual({ tool: "Bash", content: 'python -c "print(1)"' });
  expect(parsed("Bash(ls))")).toEqual({ tool: "Bash", content: "ls)" });
  expect(parsed("Bash((ls)")).toEqual({ tool: "Bash", content: "(ls" });
});

test("escape sequences are removed from the specifier in the documented order", () => {
  expect(parsed("Bash(echo \\(x\\))").content).toBe("echo (x)");
  expect(parsed("Bash(a\\\\b)").content).toBe("a\\b");
  expect(parsed("Bash(ls\\\\)").content).toBe("ls\\");
  expect(parsed("Bash(\\\\\\()").content).toBe("\\(");
});

test("whitespace around the rule is trimmed and whitespace inside the specifier is kept", () => {
  expect(parsed("   Bash(git status)  ")).toEqual({ tool: "Bash", content: "git status" });
  expect(parsed("Bash( ls )")).toEqual({ tool: "Bash", content: " ls " });
  expect(parsed("Bash(echo a\tb)").content).toBe("echo a\tb");
});

test("a lone star specifier means the whole tool", () => {
  expect(parsed("Bash(*)")).toEqual({ tool: "Bash" });
  expect(parsed("mcp__files__read(*)")).toEqual({ tool: "mcp__files__read" });
  expect(parsed("Bash( * )")).toEqual({ tool: "Bash", content: " * " });
});

test("an empty rule is rejected", () => {
  expect(errorCode("")).toBe("empty");
  expect(errorCode(" \t\n ")).toBe("empty");
});

test("unbalanced or misplaced syntax parentheses are rejected as malformed", () => {
  expect(errorCode("Bash(")).toBe("malformed");
  expect(errorCode("Bash(ls")).toBe("malformed");
  expect(errorCode("Bash)")).toBe("malformed");
  expect(errorCode("Bash(ls)extra")).toBe("malformed");
  expect(errorCode(")Bash(")).toBe("malformed");
  expect(errorCode("Bash(ls\\)")).toBe("malformed");
  expect(errorCode("Bash\\(ls)")).toBe("malformed");
});

test("a second rule smuggled after a newline does not parse as one rule", () => {
  expect(errorCode("Bash(ls)\nBash")).toBe("malformed");
  expect(errorCode("Bash(ls)\nBash(rm -rf /)")).toBe("parsed");
  expect(parsed("Bash(ls)\nBash(rm -rf /)").content).toBe("ls)\nBash(rm -rf /");
});

test("a missing or invalid tool name is rejected", () => {
  expect(errorCode("(ls)")).toBe("missing-tool");
  expect(errorCode("Ba sh(ls)")).toBe("invalid-tool");
  expect(errorCode("Bash (ls)")).toBe("invalid-tool");
  expect(errorCode("Bash\\(x\\)")).toBe("invalid-tool");
  expect(errorCode("Ba\u0000sh")).toBe("invalid-tool");
  expect(errorCode("Вash")).toBe("invalid-tool");
  expect(errorCode("Bash,Read")).toBe("invalid-tool");
  expect(errorCode("Bash/Read(x)")).toBe("invalid-tool");
});

test("an empty or blank specifier is rejected", () => {
  expect(errorCode("Bash()")).toBe("empty-content");
  expect(errorCode("Bash(   )")).toBe("empty-content");
});

test("an MCP tool rule takes no specifier", () => {
  expect(errorCode("mcp__files__read(/etc/**)")).toBe("mcp-content");
  expect(errorCode("mcp__files(x)", "deny")).toBe("mcp-content");
});

test("an allow rule accepts a tool wildcard only after a literal MCP server prefix", () => {
  expect(parsed("mcp__files__*", "allow")).toEqual({ tool: "mcp__files__*" });
  expect(parsed("mcp__files__get_*", "allow")).toEqual({ tool: "mcp__files__get_*" });
  expect(errorCode("*", "allow")).toBe("wildcard-tool");
  expect(errorCode("Bash*", "allow")).toBe("wildcard-tool");
  expect(errorCode("*(rm -rf /)", "allow")).toBe("wildcard-tool");
  expect(errorCode("mcp__*", "allow")).toBe("wildcard-tool");
  expect(errorCode("mcp__*__read", "allow")).toBe("wildcard-tool");
  expect(errorCode("mcp__fi*les__read", "allow")).toBe("wildcard-tool");
  expect(errorCode("mcp____*", "allow")).toBe("wildcard-tool");
  expect(errorCode("mcpx__files__*", "allow")).toBe("wildcard-tool");
});

test("deny and ask rules, and parsing without an effect, accept a wildcard anywhere in the tool name", () => {
  expect(parsed("*", "deny")).toEqual({ tool: "*" });
  expect(parsed("mcp__*", "ask")).toEqual({ tool: "mcp__*" });
  expect(parsed("Bash*", "deny")).toEqual({ tool: "Bash*" });
  expect(parsed("*")).toEqual({ tool: "*" });
});

test("a syntax error carries the code, a message and the original text, never a default rule", () => {
  const result = parseRule("  Bash(  ", "allow");
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.code).toBe("malformed");
  expect(result.error.text).toBe("  Bash(  ");
  expect(result.error.message.length).toBeGreaterThan(0);
  expect("value" in result).toBe(false);
});

test("formatRule writes the tool name alone or the escaped specifier", () => {
  expect(formatRule({ tool: "Bash" })).toBe("Bash");
  expect(formatRule({ tool: "Bash", content: "" })).toBe("Bash");
  expect(formatRule({ tool: "Bash", content: "git *" })).toBe("Bash(git *)");
  expect(formatRule({ tool: "Bash", content: 'python -c "print(1)"' })).toBe('Bash(python -c "print\\(1\\)")');
  expect(formatRule({ tool: "Bash", content: "a\\b" })).toBe("Bash(a\\\\b)");
});

test("parsing a formatted rule returns the same value for hostile specifier content", () => {
  const alphabet = ["\\", "(", ")", "a", "*", " ", ":", "\n"];
  let seed = 20261119;
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed;
  };
  for (let round = 0; round < 2000; round++) {
    const length = 1 + (next() % 12);
    let content = "";
    for (let index = 0; index < length; index++) content += alphabet[next() % alphabet.length] ?? "";
    if (content.trim() === "" || content === "*") continue;
    const value: RuleValue = { tool: "Bash", content };
    expect(parsed(formatRule(value))).toEqual(value);
  }
});

test("formatted rules without a specifier round-trip as well", () => {
  for (const tool of ["Bash", "mcp__files__read", "mcp__files__*", "Web.Fetch-2"]) {
    expect(parsed(formatRule({ tool }))).toEqual({ tool });
  }
});

test("the codec parses with a required effect and formats with the same writer", () => {
  expect(ruleCodec.parse("Bash(git *)", "allow")).toEqual({ ok: true, value: { tool: "Bash", content: "git *" } });
  const refused = ruleCodec.parse("*", "allow");
  expect(refused.ok).toBe(false);
  expect(ruleCodec.parse("*", "deny").ok).toBe(true);
  expect(ruleCodec.format({ tool: "Read", content: "~/.zshrc" })).toBe("Read(~/.zshrc)");
});

test("long hostile inputs are parsed in linear time", () => {
  const started = performance.now();
  expect(parsed(`Bash(${"(".repeat(100000)})`).content?.length).toBe(100000);
  expect(errorCode(`Bash(${"\\".repeat(100001)})`)).toBe("malformed");
  expect(parsed(`Bash(${"\\".repeat(100000)})`).content?.length).toBe(50000);
  expect(performance.now() - started).toBeLessThan(2000);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
