// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: catalog (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł buduje wykaz startowy narzędzi z opisami krótkimi oraz ładuje pełne
//   definicje narzędzi z plików pluginów: schemat wejścia i dokument skilla. Rozbiera dokument skilla
//   na nagłówek, tytuł i sekcje, wydziela część zasadniczą skilla, składa opis zastępczy z definicji w
//   kodzie oraz porównuje rozmiar wykazu startowego z sumą pełnych definicji.
// Zależności: moduły środowiska uruchomieniowego `node:fs` i `node:path`, klasa błędu i typy schematu
//   z modułu kontraktu, przynależność do rodziny z modułu nazewnictwa, przekształcenia schematu z
//   modułu rejestru oraz wartości domyślne ustawień.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tryReadResource } from "../../../core/resources.ts";
import { ToolError } from "./contract.ts";
import type { JsonSchemaObject, SideEffects, ToolDefinition } from "./contract.ts";
import { family } from "./naming.ts";
import { compactItems, withLimit } from "./registry.ts";
import type { ToolRegistry } from "./registry.ts";
import { DEFAULTS } from "./settings.ts";

/** Nazwa katalogu pluginów oraz ustalone nazwy plików standardu pluginu, narzędzia, schematu i skilla. */
const PLUGINS_DIRECTORY = "plugins";
const PLUGIN_FILE = "plugin.json";
const PLUGIN_SOURCE_FILE = "plugin.source.json";
const TOOLS_DIRECTORY = "tools";
const TOOL_FILE = "tool.json";
const SCHEMA_FILE = "schema.json";
const SKILL_FILE = "SKILL.md";

/** Najdłuższy opis krótki narzędzia w wykazie startowym (limit twardy, także dla opisu zastępczego z kodu). */
const SHORT_LIMIT = 500;
/** Cel Operatora dla opisu krótkiego z `tool.json`; dłuższy opis jest naruszeniem kontroli pluginów także poza trybem ścisłym. */
const SHORT_TARGET = 350;
/** Znacznik nieuzupełnionej treści szkieletu. */
const SKELETON_MARKER = "SZKIELET";
/** Pole wywołania, które zwraca definicję narzędzia bez jego wykonania. */
const DEFINITION_PARAMETER = "definition";

/** Sekcje obowiązkowe skilla w wymaganej kolejności. */
const SKILL_SECTIONS: readonly string[] = ["Do czego służy", "Kiedy używać, a kiedy innego narzędzia", "Polecenia i parametry", "Przykłady", "Zasady działania", "Pułapki i typowe błędy", "Narzędzia powiązane"];
/** Sekcje części zasadniczej skilla doręczanej do kontekstu; pozostałe zostają w pliku. */
const ESSENTIAL_SECTIONS: readonly string[] = ["Do czego służy", "Zasady działania", "Pułapki i typowe błędy"];

/** Katalog pluginów wbudowanych; jego pliki są odczytywane loaderem zasobów, a nie z dysku. */
const DEFAULT_ROOT = join(import.meta.dir, "..", PLUGINS_DIRECTORY);
/** Ścieżka logiczna katalogu pluginów wbudowanych w loaderze zasobów. */
const PLUGINS_RESOURCES = "tools/native/" + PLUGINS_DIRECTORY;

/** Pozycja narzędzia w manifeście pluginu: nazwa, opis krótki, program, ścieżka, efekty uboczne, rola Operatora i polecenia. */
interface PluginToolEntry {
  name: string;
  short: string;
  program: string;
  path: string;
  side_effects: SideEffects;
  operator: boolean;
  commands: string[];
}

/** Pozycja skilla w manifeście pluginu: nazwa, narzędzie, ścieżka pliku i opis. */
interface PluginSkillEntry {
  name: string;
  tool: string;
  path: string;
  description: string;
}

/** Zmienna konfiguracyjna deklarowana przez plugin: nazwa, wartość domyślna, opis i źródło. */
interface PluginVariable {
  name: string;
  default: string;
  description: string;
  source: string;
}

/** Manifest pluginu (`plugin.json`); plik generowany, nieedytowany ręcznie. */
interface PluginManifest {
  name: string;
  title: string;
  version: string;
  kind: "family" | "program";
  family: string | null;
  programs: string[];
  description: string;
  license: string;
  tools: PluginToolEntry[];
  skills: PluginSkillEntry[];
  variables: PluginVariable[];
}

/** Pozycja polecenia w opisie narzędzia: nazwa, opis, efekty uboczne oraz wymóg roli Operatora. */
interface ToolCommandEntry {
  name: string;
  description: string;
  side_effects: SideEffects;
  operator: boolean;
}

/** Opis narzędzia (`tool.json`): pola `short` i `related` pisze autor, pozostałe wypełnia generator. */
interface ToolManifest {
  name: string;
  plugin: string;
  short: string;
  program: { key: string; directory: string };
  side_effects: SideEffects;
  operator: boolean;
  commands: ToolCommandEntry[];
  related: string[];
}

/** Opis polecenia w dokumencie schematu: opis, pola wymagane oraz nazwy parametrów. */
interface SchemaCommand {
  description: string;
  required: string[];
  parameters: string[];
}

/** Pełny schemat wejścia narzędzia (`schema.json`) generowany z definicji w kodzie. */
interface SchemaDocument {
  tool: string;
  input_schema: JsonSchemaObject;
  commands: { parameter: string; default: string | null; entries: Record<string, SchemaCommand> } | null;
}

/** Sekcja dokumentu skilla: nagłówek oraz treść sekcji. */
interface SkillSection {
  heading: string;
  body: string;
}

/** Rozebrany dokument skilla: nagłówek, mapa metadanych, tytuł, sekcje oraz treść zasadnicza. */
interface SkillDocument {
  front: Record<string, string>;
  metadata: Record<string, string>;
  title: string;
  sections: SkillSection[];
  body: string;
}

/** Pozycja narzędzia w wykazie startowym: nazwa oraz opis krótki. */
interface CatalogTool {
  name: string;
  short: string;
}

/** Grupa narzędzi w wykazie startowym należących do jednego pluginu: nazwa, tytuł oraz lista narzędzi. */
interface CatalogPlugin {
  name: string;
  title: string;
  tools: CatalogTool[];
}

/** Wykaz startowy sesji: nazwy i opisy krótkie według pluginu, bez parametrów. */
interface StartCatalog {
  plugins: CatalogPlugin[];
  tools: number;
  text: string;
  chars: number;
}

interface LoadedDefinition {
  tool: string;
  plugin: string;
  program: string;
  short: string;
  schema: SchemaDocument;
  /** `plugin`: schemat z pliku pluginu; `code`: plik nie istnieje, schemat złożono z definicji w kodzie. */
  schemaSource: "plugin" | "code";
  /** Pełna treść skilla bez nagłówka YAML albo `null`, gdy skilla brak lub jest szkieletem. */
  skill: string | null;
  skillPath: string | null;
  /** Część zasadnicza skilla (sekcje `ESSENTIAL_SECTIONS`). */
  essential: string;
}

/** Pomiar: wykaz startowy wobec pełnych definicji wszystkich narzędzi. */
interface CatalogMeasure {
  tools: number;
  plugins: number;
  catalogChars: number;
  wireChars: number;
  skillChars: number;
  fullChars: number;
  ratio: number;
}

/** Plugin narzędzia: rodzina pojęciowa nazwy małymi literami albo program narzędzia bez rodziny. */
function pluginOf(tool: string, program: string): string {
  const group = family(tool);
  return group === "" ? program : group.toLowerCase();
}

/** Nazwa skilla narzędzia: nazwa narzędzia w zapisie z łącznikami (nazwa `SearchContent` daje `search-content`). */
function skillName(tool: string): string {
  return tool.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/** Schemat przekazywany modelowi: ze wspólnym parametrem limitu znaków i bez powtórzonych opisów pozycji list. */
function schemaDocument(tool: ToolDefinition): SchemaDocument {
  const commands = tool.commands;
  const entries: Record<string, SchemaCommand> = {};
  for (const [name, entry] of Object.entries(commands?.entries ?? {})) {
    entries[name] = { description: entry.description, required: [...(entry.schema.required ?? [])], parameters: Object.keys(entry.schema.properties).filter((key) => key !== commands?.parameter) };
  }
  return {
    tool: tool.name,
    input_schema: compactItems(withLimit(tool.inputSchema, DEFAULTS.resultLimit)),
    commands: commands === undefined ? null : { parameter: commands.parameter, default: commands.fallback, entries },
  };
}

/** Serializuje wartość do tekstu JSON z wcięciem dwóch spacji, zakończonego znakiem nowego wiersza. */
function serialize(value: unknown): string {
  return JSON.stringify(value, null, 2) + "\n";
}

/** Rozbiera treść JSON; zwraca `null`, gdy treści brak lub jest niepoprawna. */
function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Odczytuje i rozbiera plik JSON ze wskazanej ścieżki; zwraca `null`, gdy plik nie istnieje lub jest niepoprawny. */
function readJson(path: string): unknown {
  if (!existsSync(path)) return null;
  try {
    return parseJson(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

const ABBREVIATIONS = /(?<![\p{L}\p{N}])(?:np|m\.in|tj|tzn|itd|itp|zob|por|wg|tzw|min|maks|ok|nr|pkt)\./giu;

/** Liczba zdań tekstu; skróty z kropką nie kończą zdania. */
function sentenceCount(text: string): number {
  const plain = text.replace(ABBREVIATIONS, (match) => match.replace(/\./g, ""));
  return plain.split(/[.!?]+(?:\s+|$)/).filter((part) => part.trim() !== "").length;
}

/** Opis zastępczy z definicji w kodzie: pierwsze zdanie w granicy opisu krótkiego. */
function fallbackShort(description: string): string {
  const flat = description.replace(/\s+/g, " ").trim();
  const first = /^.*?[.!?](?=\s|$)/.exec(flat)?.[0] ?? flat;
  return first.length <= SHORT_LIMIT ? first : first.slice(0, SHORT_LIMIT - 1) + "…";
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) return trimmed.slice(1, -1).replace(/\\"/g, '"');
  return trimmed;
}

/** Nagłówek YAML skilla: pola `klucz: wartość` oraz mapa `metadata` z wcięciem dwóch spacji. */
function parseFront(lines: readonly string[]): { front: Record<string, string>; metadata: Record<string, string> } {
  const front: Record<string, string> = {};
  const metadata: Record<string, string> = {};
  let nested = false;
  for (const line of lines) {
    const match = /^(\s*)([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (match === null) continue;
    const [, indent = "", key = "", value = ""] = match;
    if (indent === "") {
      nested = key === "metadata" && value.trim() === "";
      if (!nested) front[key] = unquote(value);
    } else if (nested) metadata[key] = unquote(value);
  }
  return { front, metadata };
}

/** Dzieli treść na sekcje `## `; wiersze w blokach kodu nie otwierają sekcji. */
function splitSections(body: string): { title: string; sections: SkillSection[] } {
  const sections: SkillSection[] = [];
  let title = "";
  let fenced = false;
  let current: { heading: string; lines: string[] } | null = null;
  for (const line of body.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    const heading = fenced ? null : /^## +(.+?)\s*$/.exec(line);
    if (heading !== null) {
      if (current !== null) sections.push({ heading: current.heading, body: current.lines.join("\n").trim() });
      current = { heading: heading[1] ?? "", lines: [] };
    } else if (current !== null) current.lines.push(line);
    else if (!fenced && title === "" && line.startsWith("# ")) title = line.slice(2).trim();
  }
  if (current !== null) sections.push({ heading: current.heading, body: current.lines.join("\n").trim() });
  return { title, sections };
}

/** Rozbiera `SKILL.md` na nagłówek YAML, tytuł i sekcje. */
function parseSkill(text: string): SkillDocument {
  const normalized = text.replace(/\r\n/g, "\n");
  const end = normalized.startsWith("---\n") ? normalized.indexOf("\n---\n", 3) : -1;
  const head = end < 0 ? [] : normalized.slice(4, end).split("\n");
  const body = end < 0 ? normalized : normalized.slice(end + 5);
  return { ...parseFront(head), ...splitSections(body), body: body.trim() };
}

/** Część zasadnicza skilla: sekcje `ESSENTIAL_SECTIONS` w kolejności standardu. */
function essentialSkill(skill: SkillDocument): string {
  return ESSENTIAL_SECTIONS.flatMap((heading) => {
    const section = skill.sections.find((item) => item.heading === heading);
    return section === undefined || section.body === "" ? [] : ["## " + heading + "\n" + section.body];
  }).join("\n\n");
}

const CATALOG_INTRO =
  "Wykaz podaje nazwę i opis krótki każdego narzędzia; parametrów tu nie ma. Schemat wejścia i skill narzędzia są doręczane zdarzeniem przy pierwszym wywołaniu w sesji, a wywołanie z poprawnymi argumentami wykonuje się od razu. " +
  'Samą definicję bez wykonania zwraca wywołanie narzędzia z jedynym polem {"' +
  DEFINITION_PARAMETER +
  '": true}.';

function catalogText(plugins: readonly CatalogPlugin[], tools: number): string {
  const blocks = plugins.map((plugin) => "[" + plugin.name + "] " + plugin.title + "\n" + plugin.tools.map((tool) => "- " + tool.name + ": " + tool.short).join("\n"));
  return "Narzędzia wbudowane: " + tools + " w " + plugins.length + " pluginach. " + CATALOG_INTRO + "\n\n" + blocks.join("\n\n");
}

/** Katalog narzędzi sesji: wykaz startowy z opisami krótkimi oraz schemat i skill narzędzia z plików pluginu. */
class ToolCatalog {
  readonly root: string;
  readonly #registry: ToolRegistry;
  readonly #manifests = new Map<string, PluginManifest | null>();

  constructor(registry: ToolRegistry, root: string = DEFAULT_ROOT) {
    this.#registry = registry;
    this.root = root;
  }

  /** Plugin zarejestrowanego narzędzia; nieznane narzędzie zgłasza `unknown_tool`. */
  plugin(name: string): string {
    const program = this.#registry.program(name);
    if (program === undefined) throw new ToolError("unknown_tool", "Narzędzie " + name.slice(0, 80) + " nie jest zarejestrowane.");
    return pluginOf(name, program);
  }

  /** Zwraca katalog plików narzędzia w obrębie jego pluginu. */
  toolDirectory(name: string): string {
    return join(this.root, this.plugin(name), TOOLS_DIRECTORY, name);
  }

  /** Treść pliku pluginu o ścieżce względnej wobec katalogu pluginów; wartość pusta, gdy plik nie istnieje. */
  #text(relative: string): string | null {
    if (this.root === DEFAULT_ROOT) return tryReadResource(`${PLUGINS_RESOURCES}/${relative}`);
    const path = join(this.root, relative);
    if (!existsSync(path)) return null;
    try {
      return readFileSync(path, "utf8");
    } catch {
      return null;
    }
  }

  #manifest(plugin: string): PluginManifest | null {
    if (!this.#manifests.has(plugin)) this.#manifests.set(plugin, parseJson(this.#text(`${plugin}/${PLUGIN_FILE}`)) as PluginManifest | null);
    return this.#manifests.get(plugin) ?? null;
  }

  /** Opis krótki z manifestu pluginu; brak albo pusty opis zastępuje pierwsze zdanie opisu z kodu. */
  short(tool: ToolDefinition): string {
    const listed = this.#manifest(this.plugin(tool.name))?.tools?.find((entry) => entry.name === tool.name)?.short ?? "";
    return listed.trim() === "" ? fallbackShort(tool.description) : listed.trim();
  }

  /** Wykaz startowy: wszystkie narzędzia rejestru pogrupowane według pluginu, bez parametrów. */
  catalog(): StartCatalog {
    const groups = new Map<string, CatalogTool[]>();
    for (const tool of this.#registry.list()) {
      const plugin = this.plugin(tool.name);
      groups.set(plugin, [...(groups.get(plugin) ?? []), { name: tool.name, short: this.short(tool) }]);
    }
    const plugins = [...groups.keys()].sort().map((name) => ({ name, title: this.#manifest(name)?.title || name, tools: groups.get(name) ?? [] }));
    const tools = plugins.reduce((sum, plugin) => sum + plugin.tools.length, 0);
    const text = catalogText(plugins, tools);
    return { plugins, tools, text, chars: text.length };
  }

  /** Pełny schemat i skill narzędzia z plików pluginu; brak pliku schematu zastępuje schemat z kodu. */
  load(name: string): LoadedDefinition {
    const tool = this.#registry.get(name);
    if (tool === undefined) throw new ToolError("unknown_tool", "Narzędzie " + name.slice(0, 80) + " nie jest zarejestrowane.");
    const directory = `${this.plugin(name)}/${TOOLS_DIRECTORY}/${name}`;
    const stored = parseJson(this.#text(`${directory}/${SCHEMA_FILE}`)) as SchemaDocument | null;
    const usable = stored !== null && typeof stored === "object" && stored.tool === name && stored.input_schema?.type === "object";
    const raw = this.#text(`${directory}/${SKILL_FILE}`) ?? "";
    const ready = raw.trim() !== "" && !raw.includes(SKELETON_MARKER);
    const skill = ready ? parseSkill(raw) : null;
    return {
      tool: name,
      plugin: this.plugin(name),
      program: this.#registry.program(name) ?? "",
      short: this.short(tool),
      schema: usable ? stored : schemaDocument(tool),
      schemaSource: usable ? "plugin" : "code",
      skill: skill?.body ?? null,
      skillPath: skill === null ? null : join(this.toolDirectory(name), SKILL_FILE),
      essential: skill === null ? "" : essentialSkill(skill),
    };
  }

  /** Rozmiar wykazu startowego wobec sumy pełnych definicji (schematy przekazywane modelowi i skille). */
  measure(): CatalogMeasure {
    const start = this.catalog();
    let wireChars = 0;
    let skillChars = 0;
    for (const tool of this.#registry.list()) {
      const loaded = this.load(tool.name);
      wireChars += JSON.stringify({ name: tool.name, description: tool.description, input_schema: loaded.schema.input_schema }).length;
      skillChars += loaded.skill?.length ?? 0;
    }
    const fullChars = wireChars + skillChars;
    return { tools: start.tools, plugins: start.plugins.length, catalogChars: start.chars, wireChars, skillChars, fullChars, ratio: fullChars === 0 ? 0 : Math.round((start.chars / fullChars) * 10_000) / 10_000 };
  }
}

export {
  PLUGINS_DIRECTORY,
  PLUGIN_FILE,
  PLUGIN_SOURCE_FILE,
  TOOLS_DIRECTORY,
  TOOL_FILE,
  SCHEMA_FILE,
  SKILL_FILE,
  SHORT_LIMIT,
  SHORT_TARGET,
  SKELETON_MARKER,
  DEFINITION_PARAMETER,
  SKILL_SECTIONS,
  ESSENTIAL_SECTIONS,
  DEFAULT_ROOT,
  ToolCatalog,
  pluginOf,
  skillName,
  schemaDocument,
  serialize,
  readJson,
  sentenceCount,
  fallbackShort,
  parseSkill,
  essentialSkill,
};
export type { PluginManifest, PluginToolEntry, PluginSkillEntry, PluginVariable, ToolManifest, ToolCommandEntry, SchemaDocument, SchemaCommand, SkillDocument, SkillSection, StartCatalog, CatalogPlugin, CatalogTool, LoadedDefinition, CatalogMeasure };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
