// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/definition-loader.ts
// Responsibility:   moduł wczytuje definicje agentów z plików markdown z nagłówkiem YAML umieszczonych w katalogu .danaco/agents. Odczytuje wyłącznie pliki położone bezpośrednio w katalogu źródła i sprawdza poprawność pól definicji.
// Dependencies:     operacje systemu plików i ścieżek z bibliotek standardowych; parser nagłówka z modułu skills; typy sektora agentów oraz typ wartości nagłówka.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "../skills/loader.ts";
import type { AgentSource, Effort } from "./types.ts";
import type { AgentDefinition, AgentMemoryRef, DefinitionPermissionMode } from "./shared-types.ts";
import type { FrontmatterValue } from "../skills/frontmatter.ts";

/** To dozwolone tryby uprawnień definicji agenta. */
const PERMISSION_MODES: readonly DefinitionPermissionMode[] = ["default", "plan", "acceptEdits", "bypassPermissions", "dontAsk", "bubble"];

/** To dozwolone poziomy wysiłku definicji agenta. */
const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** Para katalogu źródła definicji oraz pochodzenia definicji w nim zawartych. */
interface SourceDir {
  dir: string;
  source: AgentSource;
}

/** To ostrzeżenie wczytywania: plik oraz treść komunikatu ostrzeżenia. */
interface LoadWarning {
  file: string;
  message: string;
}

/** To wynik wczytywania definicji: lista definicji oraz lista ostrzeżeń. */
interface LoadResult {
  definitions: AgentDefinition[];
  warnings: LoadWarning[];
}

type Field = FrontmatterValue | undefined;

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function stringField(value: Field): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function listField(value: Field): string[] | undefined {
  if (Array.isArray(value)) return value.length > 0 ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") return value.split(/[,\s]+/).filter((item) => item !== "");
  return undefined;
}

function boolField(value: Field): boolean | undefined {
  const text = stringField(value)?.toLowerCase();
  if (text === undefined) return undefined;
  if (text === "true" || text === "1" || text === "yes" || text === "on") return true;
  if (text === "false" || text === "0" || text === "no" || text === "off") return false;
  return undefined;
}

function effortField(value: Field): Effort | undefined {
  const text = stringField(value);
  return text !== undefined && EFFORTS.includes(text as Effort) ? (text as Effort) : undefined;
}

/**
 * Odczytuje z nagłówka strojenie modelu, to jest poziom wysiłku oraz czas życia pamięci podręcznej;
 * wartości spoza dozwolonego zakresu są pomijane.
 */
function modelTuning(fields: Readonly<Record<string, Field>>): Pick<AgentDefinition, "effort" | "cacheTtl"> {
  const effort = effortField(fields["effort"]);
  const cacheTtl = stringField(fields["cacheTtl"] ?? fields["cache-ttl"]);
  return { ...(effort !== undefined ? { effort } : {}), ...(cacheTtl === "5m" || cacheTtl === "1h" ? { cacheTtl } : {}) };
}

function permissionField(value: Field, file: string, warnings: LoadWarning[]): DefinitionPermissionMode | undefined {
  const text = stringField(value);
  if (text === undefined) return undefined;
  if (PERMISSION_MODES.includes(text as DefinitionPermissionMode)) return text as DefinitionPermissionMode;
  warnings.push({ file, message: `unknown permissionMode '${text}'` });
  return undefined;
}

function memoryField(value: Field): AgentMemoryRef | undefined {
  const text = stringField(value);
  return text !== undefined ? { store: "file", path: text } : undefined;
}

function definitionFrom(path: string, source: AgentSource, fileName: string, text: string, warnings: LoadWarning[]): AgentDefinition | undefined {
  const { fields, body } = parseFrontmatter(text);
  const name = stringField(fields["name"]) ?? fileName.replace(/\.md$/, "");
  if (name === "") {
    warnings.push({ file: path, message: "definition has no name" });
    return undefined;
  }
  const tools = listField(fields["tools"]);
  const disallowed = listField(fields["disallowedTools"] ?? fields["disallowed-tools"]);
  const model = stringField(fields["model"]);
  const permissionMode = permissionField(fields["permissionMode"] ?? fields["permission-mode"], path, warnings);
  const hooks = listField(fields["hooks"]);
  const memory = memoryField(fields["memory"]);
  const omit = boolField(fields["omitDanacoMd"] ?? fields["omit-danaco-md"]);
  return {
    name,
    description: stringField(fields["description"]) ?? "",
    source,
    filePath: path,
    prompt: body.trim(),
    ...(tools !== undefined ? { tools } : {}),
    ...(disallowed !== undefined ? { disallowedTools: disallowed } : {}),
    ...(model !== undefined ? { model } : {}),
    ...modelTuning(fields),
    ...(permissionMode !== undefined ? { permissionMode } : {}),
    ...(hooks !== undefined ? { hooks } : {}),
    ...(memory !== undefined ? { memory } : {}),
    ...(omit !== undefined ? { omitDanacoMd: omit } : {}),
  };
}

function loadFromDir(dir: string, source: AgentSource, warnings: LoadWarning[]): AgentDefinition[] {
  if (!isDirectory(dir)) return [];
  const definitions: AgentDefinition[] = [];
  for (const entry of readdirSync(dir).sort()) {
    if (!entry.endsWith(".md")) continue;
    const path = join(dir, entry);
    if (!isFile(path)) continue;
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      warnings.push({ file: path, message: "file could not be read" });
      continue;
    }
    const definition = definitionFrom(path, source, entry, text, warnings);
    if (definition !== undefined) definitions.push(definition);
  }
  return definitions;
}

/**
 * Wczytuje definicje agentów w kolejności podanych źródeł. Przy powtórzonej nazwie zachowywana jest
 * definicja ze źródła wcześniejszego.
 *
 * @param dirs Uporządkowana lista katalogów źródeł definicji.
 * @returns Wynik wczytywania z listą definicji oraz listą ostrzeżeń.
 * @remarks Metoda odczytuje definicje z systemu plików.
 */
function loadDefinitions(dirs: readonly SourceDir[]): LoadResult {
  const warnings: LoadWarning[] = [];
  const byName = new Map<string, AgentDefinition>();
  for (const { dir, source } of dirs) {
    for (const definition of loadFromDir(dir, source, warnings)) {
      if (!byName.has(definition.name)) byName.set(definition.name, definition);
    }
  }
  return { definitions: [...byName.values()], warnings };
}

export { loadDefinitions, PERMISSION_MODES, EFFORTS };
export type { SourceDir, LoadWarning, LoadResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
