// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/templates-command.ts
// Responsibility:   Polecenie `danaco-code templates`: wykaz szablonów agentów, szczegóły szablonu oraz sprawdzenie pliku szablonu.
// Dependencies:     moduły templates, definitions; pakiet i18n; biblioteka standardowa (node:fs).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync } from "node:fs";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { t } from "@danaco-code-cli/i18n/catalog.ts";
import { readAgentDefinitionsConfig } from "./definitions.ts";
import { bundledTemplatesDirectory, loadTemplates, parseTemplate } from "./templates.ts";
import type { AgentTemplate } from "./templates.ts";

/** Zależności polecenia; testy podstawiają środowisko i wyjście. */
interface TemplatesCommandDeps {
  env: EnvSource;
  out: (line: string) => void;
  err: (line: string) => void;
  read?: (path: string) => string;
}

function details(template: AgentTemplate): string[] {
  const { agent, environment, session } = template;
  const lines = [
    `${template.title} (${template.key})`,
    template.description,
    t("templates.model", { model: agent.model ?? "inherit", effort: agent.effort ?? "-" }),
    t("templates.tools", { tools: agent.tools === undefined ? t("templates.tools_all") : agent.tools.join(", ") || "-" }),
    t("templates.workflows", { workflows: agent.workflows ? "on" : "off", subagents: agent.subagents ? "on" : "off" }),
    t("templates.environment", { type: environment.type, network: environment.network.type, hosts: environment.network.allowedHosts.join(", ") || "-" }),
  ];
  if (agent.disallowedTools.length > 0) lines.push(t("templates.disallowed", { tools: agent.disallowedTools.join(", ") }));
  if (session.budget !== undefined) lines.push(t("templates.budget", { amount: String(session.budget.amount), currency: session.budget.currency }));
  for (const message of session.initialMessages) lines.push(t("templates.initial_message", { message: message.split("\n")[0] ?? "" }));
  if (template.file !== undefined) lines.push(t("templates.file", { file: template.file }));
  return lines;
}

/**
 * Obsługuje `danaco-code templates [list | show <klucz> | check <plik>]`.
 *
 * @returns Kod wyjścia: 0 powodzenie, 1 brak szablonu albo błędy pliku, 2 błędne użycie.
 */
function runTemplatesCommand(args: readonly string[], deps: TemplatesCommandDeps): number {
  const [sub = "list", target, ...rest] = args;
  if (sub === "--help" || sub === "-h" || sub === "help") {
    deps.out(t("templates.usage"));
    return 0;
  }
  if (rest.length > 0 || (sub === "list" && target !== undefined)) {
    deps.err(t("templates.usage"));
    return 2;
  }
  if (sub === "check") {
    if (target === undefined) {
      deps.err(t("templates.usage"));
      return 2;
    }
    const result = parseTemplate((deps.read ?? ((path: string) => readFileSync(path, "utf8")))(target), deps.env, target);
    if (!result.ok) {
      for (const error of result.errors) deps.err(error);
      return 1;
    }
    deps.out(t("templates.valid", { key: result.template.key }));
    return 0;
  }
  const catalog = loadTemplates([bundledTemplatesDirectory(), ...readAgentDefinitionsConfig(deps.env).templateDirs], deps.env);
  for (const error of catalog.errors) deps.err(error);
  if (sub === "list") {
    if (catalog.templates.length === 0) deps.out(t("templates.none"));
    for (const template of catalog.templates) deps.out(`${template.key.padEnd(28)} ${template.title} — ${template.description}`);
    return 0;
  }
  if (sub === "show" && target !== undefined) {
    const template = catalog.templates.find((item) => item.key === target);
    if (template === undefined) {
      deps.err(t("templates.not_found", { key: target }));
      return 1;
    }
    for (const line of details(template)) deps.out(line);
    return 0;
  }
  deps.err(t("templates.usage"));
  return 2;
}

export { runTemplatesCommand };
export type { TemplatesCommandDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
