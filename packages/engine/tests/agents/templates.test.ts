// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/templates.test.ts
// Responsibility:   Testy szablonów agentów: odczyt dokumentu, odwzorowanie narzędzi i modeli, budżet, katalog szablonów, definicja agenta i polecenie `templates`.
// Dependencies:     bun:test; moduły agents/templates i agents/templates-command.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { definitionFromTemplate, loadTemplates, parseTemplate } from "@danaco-code-cli/engine/agents/templates.ts";
import { runTemplatesCommand } from "@danaco-code-cli/engine/agents/templates-command.ts";

const FENCE = "```";
const DOC = [
  "---",
  "title: Ekstraktor",
  "description: Zamienia tekst na JSON.",
  "console_key: structured-extractor",
  "order: 2",
  "---",
  "",
  "## agent.md",
  "",
  FENCE + "markdown",
  "---",
  "name: Extractor",
  "description: Extracts fields",
  "model:",
  "  id: '{{OPUS_ID}}'",
  "  effort: high",
  "multiagent:",
  "  workflows:",
  "    type: enabled",
  "tools:",
  "  - type: toolset",
  "    default_config:",
  "      enabled: true",
  "    configs:",
  "      - name: bash",
  "        enabled: false",
  "---",
  "Return JSON only.",
  FENCE,
  "",
  "## environment.yaml",
  "",
  FENCE + "yaml",
  "type: cloud",
  "networking:",
  "  type: limited",
  "  allowed_hosts: [example.com]",
  FENCE,
  "",
  "## session.yaml",
  "",
  FENCE + "yaml",
  "budget:",
  "  max_list_cost:",
  "    currency: USD",
  "    amount: 2.5",
  "initial_events:",
  "  - type: user.message",
  "    content: Extract the invoice.",
  FENCE,
  "",
].join("\n");

let work = "";
beforeEach(() => void (work = mkdtempSync(join(tmpdir(), "danaco-templates-"))));
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("parseTemplate", () => {
  test("reads the three sections", () => {
    const result = parseTemplate(DOC);
    if (!result.ok) throw new Error(result.errors.join("; "));
    const { template } = result;
    expect(template.key).toBe("structured-extractor");
    expect(template.order).toBe(2);
    expect(template.agent.prompt).toBe("Return JSON only.");
    expect(template.agent.effort).toBe("high");
    expect(template.agent.workflows).toBe(true);
    expect(template.agent.subagents).toBe(false);
    expect(template.agent.tools).toBeUndefined();
    expect(template.agent.disallowedTools).toEqual(["Bash"]);
    expect(template.environment).toMatchObject({ type: "cloud", network: { type: "limited", allowedHosts: ["example.com"] } });
    expect(template.session.budget).toEqual({ currency: "USD", amount: 2.5 });
    expect(template.session.initialMessages).toEqual(["Extract the invoice."]);
  });

  test("reports missing sections and invalid values", () => {
    expect(parseTemplate("---\ntitle: x\n---\nbrak").ok).toBe(false);
    const broken = DOC.replace("effort: high", "effort: huge").replace("amount: 2.5", "amount: -1");
    const result = parseTemplate(broken, {}, "plik.md");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join("\n")).toContain("plik.md: agent.md: unknown effort huge");
  });
});

describe("catalog and definitions", () => {
  test("loads files in order, later directories win, and builds a definition", () => {
    const first = join(work, "a");
    const second = join(work, "b");
    mkdirSync(first);
    mkdirSync(second);
    writeFileSync(join(first, "x.md"), DOC);
    writeFileSync(join(first, "bad.md"), "nic");
    writeFileSync(join(second, "x.md"), DOC.replace("title: Ekstraktor", "title: Nowy"));
    const catalog = loadTemplates([first, second, join(work, "brak")]);
    expect(catalog.templates.map((item) => item.title)).toEqual(["Nowy"]);
    expect(catalog.errors.length).toBe(1);
    const definition = definitionFromTemplate(catalog.templates[0]!);
    expect(definition).toMatchObject({ name: "structured-extractor", prompt: "Return JSON only.", effort: "high", disallowedTools: ["Bash"] });
  });
});

describe("templates command", () => {
  test("list, show, check and usage errors", () => {
    const dir = join(work, "t");
    mkdirSync(dir);
    writeFileSync(join(dir, "x.md"), DOC);
    const out: string[] = [];
    const err: string[] = [];
    const deps = { env: { DANACO_CODE_CLI_AGENT_TEMPLATES_DIRS: dir }, out: (line: string) => void out.push(line), err: (line: string) => void err.push(line) };
    expect(runTemplatesCommand(["list"], deps)).toBe(0);
    expect(out[0]).toContain("structured-extractor");
    out.length = 0;
    expect(runTemplatesCommand(["show", "structured-extractor"], deps)).toBe(0);
    expect(out.join("\n")).toContain("Budget: 2.5 USD");
    expect(runTemplatesCommand(["show", "nope"], deps)).toBe(1);
    expect(runTemplatesCommand(["check", join(dir, "x.md")], deps)).toBe(0);
    writeFileSync(join(dir, "bad.md"), "nic");
    expect(runTemplatesCommand(["check", join(dir, "bad.md")], deps)).toBe(1);
    expect(runTemplatesCommand(["show"], deps)).toBe(2);
    expect(runTemplatesCommand(["list", "extra"], deps)).toBe(2);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
