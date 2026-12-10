// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/templates.ts
// Responsibility:   Szablony agentów: odczyt dokumentu szablonu (nagłówek, sekcje agent.md, environment.yaml, session.yaml), walidacja, odwzorowanie narzędzi i modeli oraz zamiana na definicję agenta i ustawienia sesji.
// Dependencies:     moduły types, shared-types, config/models; biblioteka standardowa (node:fs, node:path); Bun.YAML.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { materialiseEmbedded } from "../core/bundled-files.ts";
import { fileURLToPath } from "node:url";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { modelCatalog } from "@danaco-code-cli/config/models.ts";
import type { AgentDefinition } from "./shared-types.ts";
import type { AgentSource, Effort } from "./types.ts";

/** Ustawienia sieci środowiska szablonu. */
interface TemplateNetwork {
  type: "limited" | "unrestricted";
  allowMcpServers: boolean;
  allowPackageManagers: boolean;
  allowedHosts: string[];
}

/** Środowisko wykonania szablonu: rodzaj (chmura albo lokalne) i sieć. */
interface TemplateEnvironment {
  type: "cloud" | "local";
  network: TemplateNetwork;
}

/** Budżet sesji: górna granica kosztu według cennika w walucie. */
interface TemplateBudget {
  currency: string;
  amount: number;
}

/** Ustawienia sesji: budżet i wiadomości użytkownika wysyłane na starcie. */
interface TemplateSession {
  budget?: TemplateBudget;
  initialMessages: string[];
}

/** Agent szablonu: model, wysiłek, przepływy, podagenci, narzędzia i prompt. */
interface TemplateAgent {
  name: string;
  description: string;
  model?: string;
  effort?: Effort;
  workflows: boolean;
  subagents: boolean;
  /** Narzędzia dozwolone; `undefined` oznacza wszystkie narzędzia sesji. */
  tools?: string[];
  disallowedTools: string[];
  metadata: Record<string, string>;
  prompt: string;
}

/** Odczytany szablon agenta. */
interface AgentTemplate {
  key: string;
  title: string;
  description: string;
  order: number;
  agent: TemplateAgent;
  environment: TemplateEnvironment;
  session: TemplateSession;
  file?: string;
}

/** Wynik odczytu: szablon albo lista błędów z nazwą pliku. */
type TemplateResult = { ok: true; template: AgentTemplate } | { ok: false; errors: string[] };

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** Nazwy narzędzi zestawu szablonu odpowiadające narzędziom silnika. */
const TOOL_NAMES: Readonly<Record<string, string>> = {
  bash: "Bash",
  read: "Read",
  write: "Write",
  edit: "Edit",
  glob: "Glob",
  grep: "Grep",
  web_fetch: "WebFetch",
  web_search: "WebSearch",
  notebook_edit: "NotebookEdit",
  todo_write: "TodoWrite",
};

const DEFAULT_NETWORK: TemplateNetwork = { type: "unrestricted", allowMcpServers: true, allowPackageManagers: true, allowedHosts: [] };

type Doc = Record<string, unknown>;

function isDoc(value: unknown): value is Doc {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

/** Odczytuje YAML wbudowanym parserem Bun; błąd składni trafia do listy błędów. */
function parseYaml(source: string, label: string, errors: string[]): Doc {
  try {
    const parsed = Bun.YAML.parse(source);
    if (parsed === null || parsed === undefined) return {};
    if (isDoc(parsed)) return parsed;
    errors.push(`${label}: expected a mapping`);
  } catch (error) {
    errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return {};
}

/** Dzieli tekst z nagłówkiem `---` na nagłówek i treść. */
function splitFrontmatter(source: string): { head: string; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source.replace(/^﻿/, ""));
  return match === null ? { head: "", body: source } : { head: match[1] ?? "", body: match[2] ?? "" };
}

/** Zwraca treść bloku kodu po nagłówku `## <nazwa>`; blok może mieć trzy i więcej znaków akcentu. */
function section(source: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp("^##\\s+" + escaped + "\\s*\\r?\\n+(`{3,})[^\\n]*\\r?\\n([\\s\\S]*?)\\r?\\n\\1[ \\t]*$", "m");
  return pattern.exec(source)?.[2];
}

/** Zamienia symbol modelu `{{OPUS_ID}}` albo nazwę klasy (`opus`) na kod modelu z katalogu. */
function modelCodeFor(value: string, env: EnvSource): string {
  const placeholder = /^\{\{\s*([A-Za-z]+)_ID\s*\}\}$/.exec(value.trim());
  const family = (placeholder?.[1] ?? value).trim().toLowerCase();
  const found = modelCatalog(env).find((choice) => choice.label.toLowerCase() === family || choice.code === family);
  return found?.code ?? value.trim();
}

function toolName(name: string): string {
  return TOOL_NAMES[name.toLowerCase()] ?? name;
}

/** Odwzorowuje listę zestawów narzędzi szablonu na narzędzia dozwolone i zakazane. */
function toolsFrom(value: unknown, errors: string[]): { tools?: string[]; disallowed: string[] } {
  if (value === undefined) return { disallowed: [] };
  if (!Array.isArray(value)) {
    errors.push("agent.md: tools must be a list");
    return { disallowed: [] };
  }
  let all = false;
  const enabled = new Set<string>();
  const disabled = new Set<string>();
  for (const entry of value) {
    if (typeof entry === "string") {
      enabled.add(toolName(entry));
      continue;
    }
    if (!isDoc(entry)) continue;
    const defaults = isDoc(entry["default_config"]) ? entry["default_config"] : {};
    if (defaults["enabled"] !== false) all = true;
    const configs = Array.isArray(entry["configs"]) ? entry["configs"] : [];
    for (const config of configs) {
      if (!isDoc(config) || typeof config["name"] !== "string") continue;
      const name = toolName(config["name"]);
      if (config["enabled"] === false) disabled.add(name);
      else enabled.add(name);
    }
  }
  if (all) return { disallowed: [...disabled] };
  return { tools: [...enabled].filter((name) => !disabled.has(name)), disallowed: [] };
}

function agentFrom(source: string, env: EnvSource, errors: string[]): TemplateAgent {
  const { head, body } = splitFrontmatter(source);
  const fields = parseYaml(head, "agent.md", errors);
  const name = text(fields["name"]) ?? "";
  if (name === "") errors.push("agent.md: name is required");
  const model = fields["model"];
  const modelId = isDoc(model) ? text(model["id"]) : text(model);
  const effortValue = isDoc(model) ? text(model["effort"]) : text(fields["effort"]);
  if (effortValue !== undefined && !EFFORTS.includes(effortValue as Effort)) errors.push(`agent.md: unknown effort ${effortValue}`);
  const multi = isDoc(fields["multiagent"]) ? fields["multiagent"] : {};
  const enabled = (key: string): boolean => isDoc(multi[key]) && (multi[key] as Doc)["type"] === "enabled";
  const { tools, disallowed } = toolsFrom(fields["tools"], errors);
  const metadata: Record<string, string> = {};
  if (isDoc(fields["metadata"])) for (const [key, value] of Object.entries(fields["metadata"])) if (text(value) !== undefined) metadata[key] = text(value) as string;
  const prompt = body.trim();
  if (prompt === "") errors.push("agent.md: the prompt is empty");
  return {
    name,
    description: text(fields["description"]) ?? "",
    ...(modelId === undefined ? {} : { model: modelCodeFor(modelId, env) }),
    ...(effortValue !== undefined && EFFORTS.includes(effortValue as Effort) ? { effort: effortValue as Effort } : {}),
    workflows: enabled("workflows"),
    subagents: enabled("subagents"),
    ...(tools === undefined ? {} : { tools }),
    disallowedTools: disallowed,
    metadata,
    prompt,
  };
}

function environmentFrom(source: string | undefined, errors: string[]): TemplateEnvironment {
  if (source === undefined) return { type: "local", network: { ...DEFAULT_NETWORK } };
  const doc = parseYaml(source, "environment.yaml", errors);
  const config = isDoc(doc["config"]) ? doc["config"] : doc;
  const type = text(config["type"]) ?? "local";
  if (type !== "cloud" && type !== "local") errors.push(`environment.yaml: unknown type ${type}`);
  const net = isDoc(config["networking"]) ? config["networking"] : {};
  const netType = text(net["type"]) ?? "unrestricted";
  if (netType !== "limited" && netType !== "unrestricted") errors.push(`environment.yaml: unknown networking type ${netType}`);
  const hosts = Array.isArray(net["allowed_hosts"]) ? net["allowed_hosts"].filter((host): host is string => typeof host === "string") : [];
  return {
    type: type === "cloud" ? "cloud" : "local",
    network: {
      type: netType === "limited" ? "limited" : "unrestricted",
      allowMcpServers: net["allow_mcp_servers"] !== false,
      allowPackageManagers: net["allow_package_managers"] !== false,
      allowedHosts: hosts,
    },
  };
}

function sessionFrom(source: string | undefined, errors: string[]): TemplateSession {
  if (source === undefined) return { initialMessages: [] };
  const doc = parseYaml(source, "session.yaml", errors);
  const session: TemplateSession = { initialMessages: [] };
  const budget = isDoc(doc["budget"]) ? doc["budget"] : undefined;
  const limit = budget !== undefined && isDoc(budget["max_list_cost"]) ? budget["max_list_cost"] : undefined;
  if (limit !== undefined) {
    const amount = Number(text(limit["amount"]));
    if (!Number.isFinite(amount) || amount <= 0) errors.push("session.yaml: budget amount must be a positive number");
    else session.budget = { currency: text(limit["currency"]) ?? "USD", amount };
  }
  const events = Array.isArray(doc["initial_events"]) ? doc["initial_events"] : [];
  for (const event of events) {
    if (!isDoc(event) || event["type"] !== "user.message") continue;
    const content = event["content"];
    if (typeof content === "string") session.initialMessages.push(content);
    else if (Array.isArray(content)) {
      const joined = content.filter(isDoc).map((block) => text(block["text"]) ?? "").join("\n").trim();
      if (joined !== "") session.initialMessages.push(joined);
    }
  }
  return session;
}

/**
 * Odczytuje dokument szablonu. Dokument ma nagłówek YAML (`title`, `description`, `console_key`, `order`) oraz sekcje
 * `## agent.md` (wymagana), `## environment.yaml` i `## session.yaml` z blokami kodu; sam plik `agent.md` też jest szablonem.
 */
function parseTemplate(source: string, env: EnvSource = {}, file?: string): TemplateResult {
  const errors: string[] = [];
  const { head } = splitFrontmatter(source);
  const meta = parseYaml(head, "template", errors);
  const agentSource = section(source, "agent.md") ?? (isDoc(meta) && meta["name"] !== undefined ? source : undefined);
  if (agentSource === undefined) return { ok: false, errors: [...errors, "template: the agent.md section is missing"] };
  const agent = agentFrom(agentSource, env, errors);
  const environment = environmentFrom(section(source, "environment.yaml"), errors);
  const session = sessionFrom(section(source, "session.yaml"), errors);
  const key = text(meta["console_key"]) ?? text(agent.metadata["template"]) ?? agent.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (key === "") errors.push("template: key is empty");
  if (errors.length > 0) return { ok: false, errors: file === undefined ? errors : errors.map((error) => `${file}: ${error}`) };
  const order = Number(text(meta["order"]));
  return {
    ok: true,
    template: {
      key,
      title: text(meta["title"]) ?? agent.name,
      description: text(meta["description"]) ?? agent.description,
      order: Number.isFinite(order) ? order : Number.MAX_SAFE_INTEGER,
      agent,
      environment,
      session,
      ...(file === undefined ? {} : { file }),
    },
  };
}

/** Wynik odczytu katalogów: szablony uporządkowane według `order` i nazwy oraz błędy plików odrzuconych. */
interface TemplateCatalog {
  templates: AgentTemplate[];
  errors: string[];
}

/** Odczytuje szablony z plików `.md` wskazanych katalogów; katalog późniejszy nadpisuje szablon o tym samym kluczu. */
function loadTemplates(dirs: readonly string[], env: EnvSource = {}): TemplateCatalog {
  const byKey = new Map<string, AgentTemplate>();
  const errors: string[] = [];
  for (const dir of dirs) {
    if (dir === "") continue;
    let names: string[];
    try {
      if (!statSync(dir).isDirectory()) continue;
      names = readdirSync(dir).filter((name) => name.endsWith(".md")).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const file = join(dir, name);
      const result = parseTemplate(readFileSync(file, "utf8"), env, file);
      if (result.ok) byKey.set(result.template.key, result.template);
      else errors.push(...result.errors);
    }
  }
  const templates = [...byKey.values()].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
  return { templates, errors };
}

/** Zamienia szablon na definicję agenta rejestru; typ agenta to klucz szablonu. */
function definitionFromTemplate(template: AgentTemplate, source: AgentSource = "project"): AgentDefinition {
  const { agent } = template;
  return {
    name: template.key,
    description: template.description,
    source,
    prompt: agent.prompt,
    ...(template.file === undefined ? {} : { filePath: template.file }),
    ...(agent.tools === undefined ? {} : { tools: agent.tools }),
    ...(agent.disallowedTools.length === 0 ? {} : { disallowedTools: agent.disallowedTools }),
    ...(agent.model === undefined ? {} : { model: agent.model }),
    ...(agent.effort === undefined ? {} : { effort: agent.effort }),
  };
}

/** Katalog szablonów agentów wbudowanych w produkt; wstawiany przed katalogami użytkownika, więc ich szablon o tym samym kluczu go zastępuje. */
function bundledTemplatesDirectory(): string {
  const directory = dirname(fileURLToPath(import.meta.url));
  return directory.startsWith("/$bunfs") ? materialiseEmbedded("agents/builtin-templates") : join(directory, "builtin-templates");
}

export { DEFAULT_NETWORK, TOOL_NAMES, bundledTemplatesDirectory, definitionFromTemplate, loadTemplates, modelCodeFor, parseTemplate };
export type { AgentTemplate, TemplateAgent, TemplateBudget, TemplateCatalog, TemplateEnvironment, TemplateNetwork, TemplateResult, TemplateSession };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
