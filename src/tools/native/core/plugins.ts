// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: plugins (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł generuje i kontroluje strukturę pluginów narzędzi. Przydziela narzędzia do
//   pluginów, składa manifesty, dokumenty README i szkielety plików pisanych ręcznie, zbiera zmienne
//   konfiguracyjne z dokumentacji programów oraz zgłasza rozjazdy z kodem, przekroczenia długości opisów
//   krótkich i braki treści pisanej ręcznie.
// Zależności: moduły środowiska uruchomieniowego `node:fs` i `node:path` oraz moduły sektora: katalog,
//   kontrole spójności, kontrakt, nazewnictwo, rejestr i ustawienia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { DEFINITION_PARAMETER, ESSENTIAL_SECTIONS, PLUGINS_DIRECTORY, PLUGIN_FILE, PLUGIN_SOURCE_FILE, SCHEMA_FILE, SHORT_LIMIT, SHORT_TARGET, SKELETON_MARKER, SKILL_FILE, SKILL_SECTIONS, TOOLS_DIRECTORY, TOOL_FILE } from "./catalog.ts";
import { essentialSkill, parseSkill, pluginOf, readJson, schemaDocument, sentenceCount, serialize, skillName } from "./catalog.ts";
import type { PluginManifest, PluginVariable, SkillDocument, ToolManifest } from "./catalog.ts";
import { licenseText } from "./checks.ts";
import type { LocatedTool } from "./checks.ts";
import type { JsonSchemaProperty, ToolDefinition } from "./contract.ts";
import { FAMILIES, textProblems } from "./naming.ts";
import { validateCall } from "./registry.ts";
import { DEFAULTS } from "./settings.ts";

const LICENSE_FILE = "LICENSE";
const README_FILE = "README.md";
/** Opis programu; jego tabele zmiennych uzupełniają tabele README programu. */
const PROGRAM_FILE = "PROGRAM.md";
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const INITIAL_VERSION = "1.1.0";
const DESCRIPTION_LIMIT = 1024;
const SHORT_MINIMUM = 40;
const BANNED_WORD = /silnik/i;
/** Wiersz dopisywany przez hook zapisu środowiska do plików `.md`. */
const HOOK_NOTE = /^<!--[^\n]*Agent[^\n]*-->\s*$/m;
const TOOL_KEYS: readonly string[] = ["name", "plugin", "short", "program", "side_effects", "operator", "commands", "related"];
const SOURCE_KEYS: readonly string[] = ["title", "description", "version", "selection", "rules"];

/** Pola opisowe pluginu pisane ręcznie w `plugin.source.json`. */
interface PluginSource {
  title: string;
  description: string;
  version: string;
  /** Tabela doboru narzędzia w pluginie: zadanie i narzędzie; pole opcjonalne. */
  selection?: Array<{ task: string; tool: string }>;
  /** Zasady wspólne narzędzi pluginu; pole opcjonalne. */
  rules?: string[];
}

/** Plan pluginu: nazwa, rodzaj, rodzina pojęciowa, programy źródłowe oraz przydzielone narzędzia. */
interface PluginPlan {
  name: string;
  kind: "family" | "program";
  family: string | null;
  programs: string[];
  items: LocatedTool[];
}

/** Złożony opis narzędzia: odnalezione narzędzie, katalog, manifest oraz treść skilla i jej obecność. */
interface BuiltTool {
  item: LocatedTool;
  directory: string;
  manifest: ToolManifest;
  skill: string;
  skillExists: boolean;
}

/** Złożony plugin: plan, katalog, pola opisowe, narzędzia, manifest oraz mapy plików generowanych i szkieletów. */
interface BuiltPlugin {
  plan: PluginPlan;
  directory: string;
  source: PluginSource;
  sourceExists: boolean;
  tools: BuiltTool[];
  manifest: PluginManifest;
  /** Pliki generowane: treść zawsze wynika z kodu i plików pisanych ręcznie. */
  generated: Map<string, string>;
  /** Szkielety plików pisanych ręcznie: tworzone wyłącznie, gdy pliku nie ma. */
  scaffold: Map<string, string>;
}

/** Raport kontroli pluginów: rozjazdy ze strukturą, przekroczenia długości opisów krótkich, braki treści oraz zestawienie pluginów. */
interface PluginReport {
  /** Rozjazd z kodem i układem katalogów; naprawia go generator. */
  structure: string[];
  /** Opisy krótkie dłuższe niż cel `SHORT_TARGET`; naruszenie także poza trybem ścisłym. */
  limits: string[];
  /** Braki treści pisanej ręcznie: opisy krótkie, skille, pola opisowe pluginu. */
  content: string[];
  plugins: Array<{ name: string; tools: number }>;
}

/** Tytuły i opisy pluginów wpisywane do nowego `plugin.source.json`. */
const PLUGIN_SEEDS: Readonly<Record<string, { title: string; description: string }>> = {
  agent: { title: "Agenci w tle", description: "Uruchamianie agentów w tle, wymiana wiadomości, odbiór wyników, bariery, przepływy, przegląd i scalanie ich pracy." },
  code: { title: "Analiza i przekształcenia kodu", description: "Analiza kodu narzędziami projektu, profil projektu oraz zmiana nazwy symbolu wraz z odwołaniami." },
  cron: { title: "Zadania terminowe", description: "Harmonogram sesji: tworzenie, wykaz, wstrzymanie i usuwanie zadań powtarzalnych oraz jednorazowych." },
  evidence: { title: "Dowody wykonania", description: "Zapis twierdzeń o wykonanej pracy razem z dowodem oraz kontrola, czy dowody są aktualne dla bieżącego stanu kodu." },
  files: { title: "Pliki", description: "Odczyt, zapis, edycja, metadane i usuwanie plików oraz edycja notatników, z podglądem zmiany i możliwością cofnięcia." },
  git: { title: "Repozytorium git", description: "Stan, różnice, historia, gałęzie, przygotowanie i zapis rewizji, punkty kontrolne oraz przegląd zmian w repozytorium git." },
  lsp: { title: "Serwery języka", description: "Nawigacja po kodzie przez serwery języka z pulą serwerów utrzymywaną między wywołaniami." },
  media: { title: "Multimedia", description: "Odczyt treści obrazów, skanów, plików PDF, dźwięku i wideo oraz obsługa głosu: dyktowanie, odczyt tekstu i rozmowa." },
  programs: { title: "Katalog programów", description: "Wykaz, karty i uruchamianie programów katalogu według dziedzin." },
  "prompt-query": { title: "Kolejka wiadomości Operatora", description: "Kolejka wiadomości Operatora wydawanych agentowi pojedynczo po zakończonej turze." },
  safety: { title: "Cofanie zmian", description: "Cofanie operacji zmieniających pliki wykonanych w sesji, także usunięć i operacji wieloplikowych." },
  search: { title: "Wyszukiwanie", description: "Wyszukiwanie plików po nazwie, treści wyrażeniem regularnym, symboli kodu, programów katalogu oraz informacji w sieci." },
  session: { title: "Sesja", description: "Stan i raport sesji, załączniki, punkty kontrolne, cofanie tur, koszt, dziennik, zasady i przestrzeń robocza." },
  "sub-assist": { title: "Asystenci boczni", description: "Asystenci Operatora w oknach bocznych: redakcja promptów, koordynator i weryfikator." },
  task: { title: "Zadania sesji", description: "Lista zadań sesji: tworzenie, odczyt, wykaz, zmiana i rozdział zadań." },
  terminal: { title: "Terminal i zadania w tle", description: "Polecenia bash i PowerShell, nadzór nad zadaniami w tle oraz obserwacja ich wyjścia." },
  test: { title: "Testy", description: "Uruchamianie testów projektu oraz bramka porównująca pokrycie i kontrole jakości z progami Operatora." },
  vm: { title: "Maszyny wirtualne", description: "Sesje maszyn Linux, Windows, Android i Design Studio: start, polecenia, pliki, ekran i zatrzymanie." },
  web: { title: "Sieć", description: "Pobieranie stron i danych spod adresów http i https." },
};

function pluginsRoot(root: string): string {
  return join(root, PLUGINS_DIRECTORY);
}

/** Przydział narzędzi rejestru do pluginów: rodzina pojęciowa nazwy albo program narzędzia. */
function planPlugins(located: readonly LocatedTool[]): PluginPlan[] {
  const plans = new Map<string, PluginPlan>();
  for (const item of located) {
    const name = pluginOf(item.tool.name, item.program);
    const group = FAMILIES.find((candidate) => candidate.toLowerCase() === name) ?? null;
    const plan = plans.get(name) ?? { name, kind: group === null ? "program" : "family", family: group, programs: [], items: [] };
    if (!plan.programs.includes(item.program)) plan.programs.push(item.program);
    plan.items.push(item);
    plans.set(name, plan);
  }
  for (const plan of plans.values()) {
    plan.programs.sort();
    plan.items.sort((left, right) => left.tool.name.localeCompare(right.tool.name));
  }
  return [...plans.values()].sort((left, right) => left.name.localeCompare(right.name));
}

function readText(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function readSource(directory: string, plugin: string): { source: PluginSource; exists: boolean } {
  const stored = readJson(join(directory, PLUGIN_SOURCE_FILE)) as Partial<PluginSource> | null;
  const seed = PLUGIN_SEEDS[plugin] ?? { title: "", description: "" };
  if (stored === null || typeof stored !== "object") return { source: { ...seed, version: INITIAL_VERSION }, exists: false };
  const source: PluginSource = { title: String(stored.title ?? ""), description: String(stored.description ?? ""), version: String(stored.version ?? "") };
  if (Array.isArray(stored.selection)) source.selection = stored.selection.map((row) => ({ task: String(row?.task ?? ""), tool: String(row?.tool ?? "") }));
  if (Array.isArray(stored.rules)) source.rules = stored.rules.map((rule) => String(rule));
  return { source, exists: true };
}

/** Opis narzędzia: pola techniczne z definicji w kodzie, pola `short` i `related` z istniejącego pliku. */
function toolManifest(root: string, item: LocatedTool, plugin: string, existing: Partial<ToolManifest> | null): ToolManifest {
  const { tool } = item;
  const commands = Object.entries(tool.commands?.entries ?? {}).map(([name, entry]) => ({ name, description: entry.description, side_effects: entry.sideEffects, operator: entry.operator ?? tool.operator ?? false }));
  return {
    name: tool.name,
    plugin,
    short: typeof existing?.short === "string" ? existing.short : "",
    program: { key: item.program, directory: relative(root, item.directory).split(sep).join("/") },
    side_effects: tool.sideEffects,
    operator: tool.operator ?? false,
    commands,
    related: stringList(existing?.related),
  };
}

function cell(text: string): string {
  return text.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
}

function typeText(property: JsonSchemaProperty): string {
  if (property.enum !== undefined) return property.enum.map((value) => "`" + String(value) + "`").join(", ");
  const type = Array.isArray(property.type) ? property.type.join(" albo ") : (property.type ?? "dowolny");
  return type === "array" && property.items?.type !== undefined ? "array<" + String(property.items.type) + ">" : type;
}

function parameterTable(properties: Record<string, JsonSchemaProperty>, required: readonly string[], skipped: string | null): string {
  const rows = Object.entries(properties)
    .filter(([name]) => name !== skipped)
    .map(([name, property]) => "| `" + name + "` | " + cell(typeText(property)) + " | " + (required.includes(name) ? "tak" : "nie") + " | " + cell(property.description ?? "") + " |");
  if (rows.length === 0) return "Bez parametrów.";
  return "| Parametr | Typ | Wymagany | Opis i wartość domyślna |\n|---|---|---|---|\n" + rows.join("\n");
}

/** Tabele parametrów z definicji w kodzie jako punkt wyjścia sekcji „Polecenia i parametry”. */
function parametersDraft(tool: ToolDefinition): string {
  const commands = tool.commands;
  if (commands === undefined) return parameterTable(tool.inputSchema.properties, tool.inputSchema.required ?? [], null);
  const fallback = commands.fallback === null ? "wymagany" : "domyślnie `" + commands.fallback + "`";
  const blocks = Object.entries(commands.entries).map(([name, entry]) => "### `" + name + "`\n\n" + cell(entry.description) + "\n\n" + parameterTable(entry.schema.properties, entry.schema.required ?? [], commands.parameter));
  return "Polecenie wybiera parametr `" + commands.parameter + "` (" + fallback + ").\n\n" + blocks.join("\n\n");
}

/**
 * Składa odwołanie do pliku licencji właściwego dla pluginu.
 *
 * @param plugin Nazwa pluginu.
 * @returns Tekst odwołania do pliku licencji pluginu.
 */
function licenseReference(plugin: string): string {
  return "Plik LICENSE pluginu " + plugin;
}

const SECTION_HINTS: Readonly<Record<string, string>> = {
  "Do czego służy": "dwa–cztery zdania: co narzędzie robi, na czym działa i co zwraca.",
  "Kiedy używać, a kiedy innego narzędzia": "tabela „Zadanie | Narzędzie” z wierszami dla tego narzędzia i dla narzędzi, z którymi bywa mylone.",
  "Polecenia i parametry": "sprawdź tabele z kodu, dopisz znaczenie wartości i zależności między parametrami.",
  Przykłady: "co najmniej dwa przykłady: blok json z wejściem wywołania i blok text z wynikiem.",
  "Zasady działania": "praca w tle, doręczenie wyniku zdarzeniem, limit 1000 znaków i plik pełnego wyniku; dla narzędzia zmieniającego treść: podgląd, alarm, cofanie.",
  "Pułapki i typowe błędy": "typowe błędy z kodami (np. `invalid_argument`) i sposób naprawy.",
  "Narzędzia powiązane": "lista narzędzi z pola related pliku tool.json z jednym zdaniem o każdym.",
};

/** Szkielet skilla: nagłówek YAML, sekcje obowiązkowe i tabele parametrów z kodu. */
function skillSkeleton(tool: ToolDefinition, plugin: string, version: string): string {
  const head = ["---", "name: " + skillName(tool.name), 'description: "' + SKELETON_MARKER + ": co narzędzie robi oraz frazy wyzwalające w cudzysłowach „…”.\"", 'license: "' + licenseReference(plugin) + '"', "metadata:", "  tool: " + tool.name, "  plugin: " + plugin, '  version: "' + version + '"', "---", "", "# " + tool.name, ""];
  const sections = SKILL_SECTIONS.map((heading) => {
    const draft = heading === "Polecenia i parametry" ? "\n\n" + parametersDraft(tool) : "";
    return "## " + heading + "\n\n" + SKELETON_MARKER + ": " + (SECTION_HINTS[heading] ?? "") + draft + "\n";
  });
  return head.join("\n") + "\n" + sections.join("\n");
}

function tableCells(line: string): string[] {
  const hidden = line.trim().replace(/\\\|/g, "\u0000");
  return hidden
    .slice(hidden.startsWith("|") ? 1 : 0, hidden.endsWith("|") ? -1 : undefined)
    .split("|")
    .map((part) => part.replace(/\u0000/g, "|").trim());
}

function variableRows(cells: readonly string[], columns: { name: number; fallback: number; description: number }, prefix: string, source: string): PluginVariable[] {
  const names = [...(cells[columns.name] ?? "").matchAll(/`([A-Z][A-Z0-9_]*)`/g)].map((match) => match[1] ?? "");
  const fallback = (cells[columns.fallback] ?? "").replace(/`/g, "");
  const parts = fallback.split(/,\s*/);
  return names.flatMap((name, index) => {
    const full = name.startsWith("DANACO_") ? name : prefix === "" ? "" : prefix + name;
    if (full === "") return [];
    return [{ name: full, default: (parts.length === names.length ? (parts[index] ?? "") : fallback).trim(), description: (cells[columns.description] ?? "").replace(/\s+/g, " "), source }];
  });
}

function headerColumns(cells: readonly string[]): { name: number; fallback: number; description: number } | null {
  const name = cells.findIndex((item) => /^zmienn/i.test(item));
  const fallback = cells.findIndex((item) => /domyśl/i.test(item));
  if (name < 0 || fallback < 0) return null;
  const described = cells.findIndex((item, index) => index !== name && index !== fallback);
  return { name, fallback, description: described };
}

/**
 * Zmienne środowiska z tabel README programu: tabela z kolumnami „Zmienna” i „Domyślnie”; nazwa skrócona
 * dostaje przedrostek z ostatniego wcześniejszego zapisu `DANACO_TOOLS_<PROGRAM>_<NAZWA>`.
 */
function readmeVariables(root: string, directory: string, file: string = README_FILE): PluginVariable[] {
  const path = join(directory, file);
  const text = readText(path);
  if (text === null) return [];
  const source = relative(root, path).split(sep).join("/");
  const found: PluginVariable[] = [];
  let prefix = "";
  let columns: ReturnType<typeof headerColumns> = null;
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    const declared = /(DANACO_TOOLS_[A-Z0-9_]*_)(?:<|\*)/.exec(line);
    if (declared !== null) prefix = declared[1] ?? prefix;
    if (!line.trim().startsWith("|")) {
      columns = null;
      return;
    }
    if (/^\|\s*:?-{3,}/.test(lines[index + 1]?.trim() ?? "")) columns = headerColumns(tableCells(line));
    else if (columns !== null && !/^\|\s*:?-{3,}/.test(line.trim())) found.push(...variableRows(tableCells(line), columns, prefix, source));
  });
  return found;
}

/** Zmienne programów, z których pochodzą narzędzia pluginu; pierwsze wystąpienie nazwy wygrywa. */
function pluginVariables(root: string, plan: PluginPlan): PluginVariable[] {
  const directories = [...new Set(plan.items.flatMap((item) => [join(root, item.program), item.directory]))].sort();
  const byName = new Map<string, PluginVariable>();
  const found = directories.flatMap((directory) => [...readmeVariables(root, directory), ...readmeVariables(root, directory, PROGRAM_FILE)]);
  for (const variable of found) if (!byName.has(variable.name)) byName.set(variable.name, variable);
  return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** Sekcje README pisane w `plugin.source.json`: tabela doboru narzędzia i zasady wspólne. */
function guideLines(source: PluginSource | undefined): string[] {
  const selection = source?.selection ?? [];
  const rules = source?.rules ?? [];
  const lines: string[] = [];
  if (selection.length > 0) lines.push("## Dobór narzędzia", "", "| Zadanie | Narzędzie |", "|---|---|", ...selection.map((row) => "| " + cell(row.task) + " | " + cell(row.tool) + " |"), "");
  if (rules.length > 0) lines.push("## Zasady wspólne", "", ...rules.map((rule, index) => index + 1 + ". " + cell(rule)), "");
  return lines;
}

/**
 * Składa treść dokumentu README pluginu na podstawie manifestu oraz pól opisowych pisanych ręcznie.
 *
 * @param manifest Manifest pluginu.
 * @param source Pola opisowe pluginu pisane ręcznie; pomin‍ięcie pozostawia sekcje opisowe puste.
 * @returns Treść dokumentu README pluginu.
 */
function pluginReadme(manifest: PluginManifest, source?: PluginSource): string {
  const kind = manifest.kind === "family" ? "rodzina `" + manifest.family + "`" : "program `" + manifest.name + "`";
  const tools = manifest.tools.map((tool) => "| `" + tool.name + "` | `" + tool.program + "` | " + (tool.commands.map((name) => "`" + name + "`").join(", ") || "—") + " | " + (cell(tool.short) || "—") + " |");
  const variables = manifest.variables.map((item) => "| `" + item.name + "` | " + (cell(item.default) || "—") + " | " + cell(item.description) + " | `" + item.source + "` |");
  const lines = [
    "# Plugin " + manifest.name + (manifest.title === "" ? "" : " — " + manifest.title),
    "",
    manifest.description === "" ? "Opis pluginu nie został jeszcze uzupełniony w `" + PLUGIN_SOURCE_FILE + "`." : manifest.description,
    "",
    "| | |",
    "|---|---|",
    "| **Nazwa** | `" + manifest.name + "` |",
    "| **Wersja** | " + manifest.version + " |",
    "| **Zakres** | " + kind + " |",
    "| **Programy** | " + manifest.programs.map((name) => "`" + name + "`").join(", ") + " |",
    "| **Licencja** | `" + manifest.license + "` |",
    "",
    ...guideLines(source),
    "## Narzędzia",
    "",
    "| Narzędzie | Program | Polecenia | Opis krótki |",
    "|---|---|---|---|",
    ...tools,
    "",
    "Każde narzędzie ma katalog `" + TOOLS_DIRECTORY + "/<Narzędzie>/` z plikami `" + TOOL_FILE + "`, `" + SCHEMA_FILE + "` i `" + SKILL_FILE + "`.",
    "",
    "## Zmienne środowiska",
    "",
    ...(variables.length === 0 ? ["Programy pluginu nie deklarują zmiennych w tabelach README."] : ["| Zmienna | Domyślnie | Znaczenie | Źródło |", "|---|---|---|---|", ...variables]),
    "",
    "Plik generowany poleceniem `bun core/scripts/plugins.ts`; zmiany wprowadza się w `" + PLUGIN_SOURCE_FILE + "`, `" + TOOL_FILE + "` i `" + SKILL_FILE + "`.",
    "",
  ];
  return lines.join("\n");
}

function buildTool(root: string, directory: string, item: LocatedTool, plugin: string, version: string): BuiltTool {
  const toolDirectory = join(directory, TOOLS_DIRECTORY, item.tool.name);
  const existing = readJson(join(toolDirectory, TOOL_FILE)) as Partial<ToolManifest> | null;
  const stored = readText(join(toolDirectory, SKILL_FILE));
  return { item, directory: toolDirectory, manifest: toolManifest(root, item, plugin, existing), skill: stored ?? skillSkeleton(item.tool, plugin, version), skillExists: stored !== null };
}

function buildManifest(root: string, plan: PluginPlan, source: PluginSource, tools: readonly BuiltTool[]): PluginManifest {
  return {
    name: plan.name,
    title: source.title,
    version: source.version,
    kind: plan.kind,
    family: plan.family,
    programs: plan.programs,
    description: source.description,
    license: LICENSE_FILE,
    tools: tools.map(({ manifest }) => ({ name: manifest.name, short: manifest.short, program: manifest.program.key, path: TOOLS_DIRECTORY + "/" + manifest.name, side_effects: manifest.side_effects, operator: manifest.operator, commands: manifest.commands.map((entry) => entry.name) })),
    skills: tools.map((built) => ({ name: skillName(built.manifest.name), tool: built.manifest.name, path: TOOLS_DIRECTORY + "/" + built.manifest.name + "/" + SKILL_FILE, description: parseSkill(built.skill).front["description"] ?? "" })),
    variables: pluginVariables(root, plan),
  };
}

/** Oczekiwana zawartość katalogu jednego pluginu. */
function buildPlugin(root: string, plan: PluginPlan, baseLicense: string): BuiltPlugin {
  const directory = join(pluginsRoot(root), plan.name);
  const { source, exists } = readSource(directory, plan.name);
  const tools = plan.items.map((item) => buildTool(root, directory, item, plan.name, source.version));
  const manifest = buildManifest(root, plan, source, tools);
  const generated = new Map<string, string>([
    [join(directory, PLUGIN_FILE), serialize(manifest)],
    [join(directory, LICENSE_FILE), licenseText(baseLicense, tools.map((built) => built.manifest.name))],
    [join(directory, README_FILE), pluginReadme(manifest, source)],
  ]);
  const scaffold = new Map<string, string>([[join(directory, PLUGIN_SOURCE_FILE), serialize(source)]]);
  for (const built of tools) {
    generated.set(join(built.directory, TOOL_FILE), serialize(built.manifest));
    generated.set(join(built.directory, SCHEMA_FILE), serialize(schemaDocument(built.item.tool)));
    scaffold.set(join(built.directory, SKILL_FILE), built.skill);
  }
  return { plan, directory, source, sourceExists: exists, tools, manifest, generated, scaffold };
}

/**
 * Składa złożone pluginy dla wszystkich odnalezionych narzędzi na podstawie planu przydziału.
 *
 * @param root Katalog główny z plikami pluginów.
 * @param located Odnalezione narzędzia wraz z ich programami.
 * @returns Lista złożonych pluginów.
 */
function buildAll(root: string, located: readonly LocatedTool[]): BuiltPlugin[] {
  const base = readText(join(root, LICENSE_FILE)) ?? "";
  return planPlugins(located).map((plan) => buildPlugin(root, plan, base));
}

function writeFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Tworzy brakujące szkielety i zapisuje pliki generowane; zwraca ścieżki zapisanych plików. */
function generatePlugins(root: string, located: readonly LocatedTool[]): { written: string[]; plugins: Array<{ name: string; tools: number }> } {
  const written: string[] = [];
  for (const built of buildAll(root, located)) {
    for (const [path, text] of built.scaffold) {
      if (existsSync(path)) continue;
      writeFile(path, text);
      written.push(path);
    }
    for (const [path, text] of built.generated) {
      if (readText(path) === text) continue;
      writeFile(path, text);
      written.push(path);
    }
  }
  return { written, plugins: planPlugins(located).map((plan) => ({ name: plan.name, tools: plan.items.length })) };
}

function directories(path: string): string[] {
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** Rozjazd układu: pliki generowane, brak szkieletów, pluginy i narzędzia spoza rejestru, przynależność narzędzi. */
function structureProblems(root: string, located: readonly LocatedTool[], builds: readonly BuiltPlugin[]): string[] {
  const base = pluginsRoot(root);
  const shown = (path: string): string => relative(base, path).split(sep).join("/");
  const problems: string[] = [];
  if (!existsSync(join(root, LICENSE_FILE))) problems.push("LICENSE: brak pliku licencji katalogu głównego");
  for (const built of builds) {
    for (const [path, text] of built.generated) {
      const stored = readText(path);
      if (stored === null) problems.push(shown(path) + ": brak pliku generowanego");
      else if (stored !== text) problems.push(shown(path) + ": plik niezgodny z kodem albo z polami spoza standardu; uruchom generator");
    }
    for (const path of built.scaffold.keys()) if (!existsSync(path)) problems.push(shown(path) + ": brak pliku");
    if (!SEMVER.test(built.source.version)) problems.push(shown(join(built.directory, PLUGIN_SOURCE_FILE)) + ": wersja " + built.source.version + " nie jest zgodna z Semantic Versioning");
    const expected = built.tools.map((tool) => tool.manifest.name);
    for (const name of directories(join(built.directory, TOOLS_DIRECTORY))) if (!expected.includes(name)) problems.push(built.plan.name + "/" + TOOLS_DIRECTORY + "/" + name + ": narzędzie spoza rejestru albo spoza tego pluginu");
  }
  const planned = builds.map((built) => built.plan.name);
  for (const name of directories(base)) if (!planned.includes(name)) problems.push(name + ": plugin bez narzędzi rejestru");
  return [...problems, ...membershipProblems(base, located)];
}

/** Każde narzędzie rejestru należy do dokładnie jednego pluginu i nie deklaruje parametru zastrzeżonego. */
function membershipProblems(base: string, located: readonly LocatedTool[]): string[] {
  const holders = new Map<string, string[]>();
  for (const plugin of directories(base)) for (const name of directories(join(base, plugin, TOOLS_DIRECTORY))) holders.set(name, [...(holders.get(name) ?? []), plugin]);
  const problems: string[] = [];
  for (const { tool } of located) {
    const plugins = holders.get(tool.name) ?? [];
    if (plugins.length !== 1) problems.push(tool.name + ": narzędzie należy do " + plugins.length + " pluginów (" + (plugins.join(", ") || "brak") + "), wymagany dokładnie jeden");
    if (DEFINITION_PARAMETER in tool.inputSchema.properties) problems.push(tool.name + ": parametr " + DEFINITION_PARAMETER + " jest zastrzeżony dla prośby o definicję narzędzia");
  }
  return problems;
}

/** Zapis nazwy `PowerShell` z łącznikami (pole `name` skilla) jest dopuszczony tak jak sama nazwa. */
const HYPHENATED_NAME = /power-shell/g;

function wordProblems(subject: string, raw: string): string[] {
  const text = raw.replace(HYPHENATED_NAME, "powershell");
  const found = textProblems(subject, text).filter((problem) => !problem.endsWith("brak opisu"));
  return BANNED_WORD.test(text) ? [...found, subject + ": tekst zawiera zakazane słowo (silnik)"] : found;
}

/** Braki opisu krótkiego: niepusty, jedno–trzy zdania, bez słów zakazanych; długość sprawdza `shortLengthProblems`. */
function shortProblems(subject: string, short: string): string[] {
  const text = short.trim();
  if (text === "") return [subject + ": pusty opis krótki (pole short)"];
  const found = wordProblems(subject, text);
  if (text.includes(SKELETON_MARKER)) found.push(subject + ": opis krótki zawiera znacznik szkieletu");
  if (text.length < SHORT_MINIMUM) found.push(subject + ": opis krótki krótszy niż " + SHORT_MINIMUM + " znaków nie mówi, co narzędzie robi i kiedy go użyć");
  if (/\n/.test(text)) found.push(subject + ": opis krótki musi być jednym wierszem");
  const count = sentenceCount(text);
  if (count > 3 || !/[.!?]$/.test(text)) found.push(subject + ": opis krótki musi mieć jedno–trzy zdania zakończone kropką (jest " + count + ")");
  return found;
}

/**
 * Zwraca naruszenia długości opisu krótkiego wobec celu oraz twardego limitu.
 *
 * @param subject Oznaczenie podmiotu opisu używane w komunikacie.
 * @param short Opis krótki poddawany kontroli długości.
 * @returns Lista komunikatów naruszenia; pusta, gdy długość jest w granicach.
 */
function shortLengthProblems(subject: string, short: string): string[] {
  const length = short.trim().length;
  return length > SHORT_TARGET ? [subject + ": opis krótki ma " + length + " znaków, cel " + SHORT_TARGET + ", limit twardy " + SHORT_LIMIT] : [];
}

function toolFileProblems(built: BuiltTool, subject: string, names: ReadonlySet<string>): string[] {
  const stored = readJson(join(built.directory, TOOL_FILE)) as Record<string, unknown> | null;
  const found = shortProblems(subject, built.manifest.short);
  for (const key of Object.keys(stored ?? {})) if (!TOOL_KEYS.includes(key)) found.push(subject + ": pole " + key + " spoza standardu");
  if (built.manifest.related.length === 0) found.push(subject + ": puste pole related (narzędzia powiązane)");
  for (const name of built.manifest.related) if (!names.has(name) || name === built.manifest.name) found.push(subject + ": related wskazuje " + name + ", które nie jest innym narzędziem rejestru");
  return found;
}

function frontProblems(subject: string, skill: SkillDocument, built: BuiltTool, version: string): string[] {
  const { name, plugin } = built.manifest;
  const description = skill.front["description"] ?? "";
  const found: string[] = [];
  if (skill.front["name"] !== skillName(name)) found.push(subject + ": pole name nagłówka musi mieć wartość " + skillName(name));
  if (description === "" || description.length > DESCRIPTION_LIMIT) found.push(subject + ": pole description nagłówka puste albo dłuższe niż " + DESCRIPTION_LIMIT + " znaków");
  if ((description.match(/„[^”]+”/g) ?? []).length < 2) found.push(subject + ": pole description wymaga co najmniej dwóch fraz wyzwalających w cudzysłowach „…”");
  if (skill.front["license"] !== licenseReference(plugin)) found.push(subject + ": pole license musi mieć wartość „" + licenseReference(plugin) + "”");
  if (skill.metadata["tool"] !== name || skill.metadata["plugin"] !== plugin) found.push(subject + ": metadata.tool i metadata.plugin muszą wskazywać " + name + " i " + plugin);
  if (skill.metadata["version"] !== version) found.push(subject + ": metadata.version musi być wersją pluginu " + version);
  if (!skill.title.startsWith(name)) found.push(subject + ": tytuł pierwszego poziomu musi zaczynać się nazwą " + name);
  return found;
}

function sectionOrderProblems(subject: string, skill: SkillDocument): string[] {
  const found: string[] = [];
  let last = -1;
  for (const heading of SKILL_SECTIONS) {
    const index = skill.sections.findIndex((section) => section.heading === heading);
    const body = (skill.sections[index]?.body ?? "").replace(/<!--[\s\S]*?-->/g, "").trim();
    if (index < 0) found.push(subject + ": brak sekcji „" + heading + "”");
    else if (body === "") found.push(subject + ": pusta sekcja „" + heading + "”");
    else if (index < last) found.push(subject + ": sekcja „" + heading + "” poza wymaganą kolejnością");
    last = Math.max(last, index);
  }
  return found;
}

function codeBlocks(text: string): Array<{ language: string; body: string }> {
  return [...text.matchAll(/```([\w-]*)[^\n]*\n([\s\S]*?)\n```/g)].map((match) => ({ language: match[1] ?? "", body: match[2] ?? "" }));
}

/** Przykłady: co najmniej dwa wejścia `json` zgodne ze schematem narzędzia i co najmniej dwa bloki wyniku. */
function exampleProblems(subject: string, body: string, tool: ToolDefinition): string[] {
  const blocks = codeBlocks(body);
  const calls = blocks.filter((block) => block.language === "json");
  const found: string[] = [];
  if (calls.length < 2) found.push(subject + ": sekcja „Przykłady” wymaga co najmniej dwóch bloków json z wejściem wywołania (jest " + calls.length + ")");
  if (blocks.length - calls.length < 2) found.push(subject + ": sekcja „Przykłady” wymaga co najmniej dwóch bloków wyniku (jest " + (blocks.length - calls.length) + ")");
  calls.forEach((call, index) => {
    try {
      validateCall(tool, JSON.parse(call.body) as unknown, DEFAULTS.resultLimit);
    } catch (failure) {
      found.push(subject + ": przykład " + (index + 1) + " nie jest poprawnym wywołaniem: " + (failure instanceof Error ? failure.message : String(failure)));
    }
  });
  return found;
}

function sectionBody(skill: SkillDocument, heading: string): string {
  return skill.sections.find((section) => section.heading === heading)?.body ?? "";
}

function missingMentions(subject: string, body: string, names: readonly string[], kind: string, heading: string): string[] {
  return names.filter((name) => !body.includes("`" + name + "`")).map((name) => subject + ": sekcja „" + heading + "” nie opisuje " + kind + " `" + name + "`");
}

/** Wymagania treści sekcji: tabela wyboru, polecenia i parametry wymagane, zasady, kody błędów, narzędzia powiązane. */
function sectionContentProblems(subject: string, skill: SkillDocument, built: BuiltTool): string[] {
  const { tool } = built.item;
  const found: string[] = [];
  if (sectionBody(skill, "Kiedy używać, a kiedy innego narzędzia").split("\n").filter((line) => line.trim().startsWith("|")).length < 3) found.push(subject + ": sekcja „Kiedy używać, a kiedy innego narzędzia” wymaga tabeli");
  const parameters = sectionBody(skill, "Polecenia i parametry");
  found.push(...missingMentions(subject, parameters, Object.keys(tool.commands?.entries ?? {}), "polecenia", "Polecenia i parametry"));
  found.push(...missingMentions(subject, parameters, tool.inputSchema.required ?? [], "parametru wymaganego", "Polecenia i parametry"));
  found.push(...exampleProblems(subject, sectionBody(skill, "Przykłady"), tool));
  const rules = sectionBody(skill, "Zasady działania");
  if (!rules.includes("w tle") || !rules.includes("1000")) found.push(subject + ": sekcja „Zasady działania” musi opisać pracę w tle i limit 1000 znaków wyniku z plikiem pełnego wyniku");
  if (!/`(?:ERR )?[a-z][a-z0-9]*(?:_[a-z0-9]+)+[`:]/.test(sectionBody(skill, "Pułapki i typowe błędy"))) found.push(subject + ": sekcja „Pułapki i typowe błędy” wymaga co najmniej jednego kodu błędu w odwrotnych apostrofach");
  found.push(...missingMentions(subject, sectionBody(skill, "Narzędzia powiązane"), built.manifest.related, "narzędzia", "Narzędzia powiązane"));
  return found;
}

/** Braki skilla jednego narzędzia. */
function skillProblems(built: BuiltTool, subject: string, version: string): string[] {
  if (!built.skillExists) return [];
  if (built.skill.includes(SKELETON_MARKER)) return [subject + ": skill zawiera znacznik szkieletu " + SKELETON_MARKER];
  if (HOOK_NOTE.test(built.skill)) return [subject + ": plik zawiera dopisek hooka zapisu (komentarz HTML); usuń cały wiersz"];
  const skill = parseSkill(built.skill);
  const essential = essentialSkill(skill).length;
  const found = [...frontProblems(subject, skill, built, version), ...sectionOrderProblems(subject, skill), ...sectionContentProblems(subject, skill, built), ...wordProblems(subject, built.skill)];
  if (essential > DEFAULTS.definitionSkillLimit) found.push(subject + ": część zasadnicza (" + ESSENTIAL_SECTIONS.join(", ") + ") ma " + essential + " znaków, limit " + DEFAULTS.definitionSkillLimit);
  return found;
}

/** Tabela doboru jest wymagana w pluginie o co najmniej dwóch narzędziach; nazwy narzędzi w niej muszą istnieć w rejestrze. */
function guideProblems(subject: string, built: BuiltPlugin, names: ReadonlySet<string>): string[] {
  const selection = built.source.selection ?? [];
  const rules = built.source.rules ?? [];
  const found: string[] = [];
  if (built.tools.length > 1 && selection.length === 0) found.push(subject + ": brak tabeli doboru narzędzia (pole selection)");
  if (selection.some((row) => row.task.trim() === "" || row.tool.trim() === "")) found.push(subject + ": wiersz pola selection wymaga niepustych pól task i tool");
  if (rules.some((rule) => rule.trim() === "")) found.push(subject + ": pusta pozycja pola rules");
  const text = [...selection.flatMap((row) => [row.task, row.tool]), ...rules].join(" ");
  if (text !== "") found.push(...wordProblems(subject, text));
  if (selection.length === 0) return found;
  const listed = selection.map((row) => row.tool).join(" ");
  const known = (name: string): boolean => names.has(name) || /[<…]/.test(name);
  for (const name of listed.match(/[A-Z][A-Za-z0-9<>…]+/g) ?? []) if (!known(name)) found.push(subject + ": pole selection wskazuje " + name + ", którego nie ma w rejestrze");
  return found;
}

function contentProblems(builds: readonly BuiltPlugin[], names: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const built of builds) {
    const source = built.plan.name + "/" + PLUGIN_SOURCE_FILE;
    const stored = readJson(join(built.directory, PLUGIN_SOURCE_FILE)) as Record<string, unknown> | null;
    for (const key of Object.keys(stored ?? {})) if (!SOURCE_KEYS.includes(key)) problems.push(source + ": pole " + key + " spoza standardu");
    if (built.source.title.trim() === "") problems.push(source + ": pusty tytuł pluginu");
    if (built.source.description.trim() === "") problems.push(source + ": pusty opis pluginu");
    else problems.push(...wordProblems(source, built.source.title + " " + built.source.description));
    problems.push(...guideProblems(source, built, names));
    for (const tool of built.tools) {
      const base = built.plan.name + "/" + TOOLS_DIRECTORY + "/" + tool.manifest.name + "/";
      problems.push(...toolFileProblems(tool, base + TOOL_FILE, names), ...skillProblems(tool, base + SKILL_FILE, built.source.version));
    }
  }
  return problems;
}

function limitProblems(builds: readonly BuiltPlugin[]): string[] {
  return builds.flatMap((built) => built.tools.flatMap((tool) => shortLengthProblems(built.plan.name + "/" + TOOLS_DIRECTORY + "/" + tool.manifest.name + "/" + TOOL_FILE, tool.manifest.short)));
}

/** Kontrola pluginów: rozjazd z kodem (`structure`), przekroczony cel długości opisu krótkiego (`limits`) i braki treści pisanej ręcznie (`content`). */
function checkPlugins(root: string, located: readonly LocatedTool[]): PluginReport {
  const builds = buildAll(root, located);
  const names = new Set(located.map((item) => item.tool.name));
  return {
    structure: structureProblems(root, located, builds),
    limits: limitProblems(builds),
    content: contentProblems(builds, names),
    plugins: builds.map((built) => ({ name: built.plan.name, tools: built.tools.length })),
  };
}

export { PLUGIN_SEEDS, planPlugins, toolManifest, skillSkeleton, readmeVariables, pluginVariables, pluginReadme, buildAll, generatePlugins, checkPlugins, shortProblems, shortLengthProblems, licenseReference };
export type { PluginSource, PluginPlan, BuiltPlugin, BuiltTool, PluginReport };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
