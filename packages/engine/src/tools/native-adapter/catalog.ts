// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native-adapter/catalog.ts
// Responsibility:   Wykaz startowy narzędzi natywnych dla konfiguracji systemowej sesji, definicje narzędzi wysyłane modelowi bez opisów i schematów oraz pomiar rozmiaru wykazu wobec pełnych definicji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { DEFINITION_PARAMETER } from "../native/core/index.ts";
import type { DeferredTool } from "../meta/index.ts";
import type { JsonSchemaObject } from "../tool.ts";
import { prototypeSchema } from "./prototype-fields.ts";
import { offeredNativeTools, operatorCommands } from "./tools.ts";

interface StartTool {
  name: string;
  short: string;
  /** Polecenia zastrzeżone dla Operatora; wywołanie modelu kończy się `ERR operator_required`. */
  operatorCommands: string[];
}

interface StartPlugin {
  name: string;
  title: string;
  tools: StartTool[];
}

/** To wykaz startowy sesji: narzędzia oferowane modelowi według pluginu, z gotową treścią dla kontekstu. */
interface StartCatalog {
  plugins: StartPlugin[];
  tools: number;
  /** To plugin każdego narzędzia wykazu. */
  pluginOf: ReadonlyMap<string, string>;
  text: string;
  chars: number;
}

/** To rozmiary w znakach: wykaz startowy wobec pełnych definicji narzędzi oferowanych modelowi. */
interface StartMeasure {
  tools: number;
  plugins: number;
  catalogChars: number;
  wireChars: number;
  startChars: number;
  shortWireChars: number;
  fullWireChars: number;
  skillChars: number;
  fullChars: number;
  ratio: number;
}

interface WireShape {
  name: string;
  description?: string;
  input_schema: object;
}

const INTRO =
  "Wykaz podaje nazwę i opis krótki każdego narzędzia; parametrów tu nie ma. Narzędzie wywołuj po nazwie z wykazu. " +
  "Schemat wejścia i skill narzędzia przychodzą zdarzeniem definicji przy pierwszym wywołaniu w sesji: wywołanie z poprawnymi argumentami wykonuje się od razu, " +
  "a błędne jest odrzucane ze schematem i wykazem błędów. Samą definicję bez wykonania zwraca wywołanie narzędzia z jedynym polem {\"" +
  DEFINITION_PARAMETER +
  "\": true}. Każde wywołanie wraca od razu z identyfikatorem work-N, a wynik przychodzi zdarzeniem doręczenia.";

function toolLine(tool: StartTool): string {
  const reserved = tool.operatorCommands.length === 0 ? "" : " Polecenia wyłącznie dla Operatora: " + tool.operatorCommands.join(", ") + ".";
  return "- " + tool.name + ": " + tool.short + reserved;
}

function catalogText(plugins: readonly StartPlugin[], tools: number): string {
  const blocks = plugins.map((plugin) => "[" + plugin.name + "] " + plugin.title + "\n" + plugin.tools.map(toolLine).join("\n"));
  return "Narzędzia wbudowane: " + tools + " w " + plugins.length + " pluginach. " + INTRO + "\n\n" + blocks.join("\n\n");
}

/** Kolejność stała: pluginy i narzędzia według nazw, więc treść jest identyczna między żądaniami. */
function startCatalog(env: EnvSource, loaded?: ReadonlySet<string>): StartCatalog {
  const { catalog, tools } = offeredNativeTools(env, loaded);
  const titles = new Map(catalog.catalog().plugins.map((plugin) => [plugin.name, plugin.title]));
  const groups = new Map<string, StartTool[]>();
  const pluginOf = new Map<string, string>();
  for (const tool of tools) {
    const plugin = catalog.plugin(tool.name);
    pluginOf.set(tool.name, plugin);
    groups.set(plugin, [...(groups.get(plugin) ?? []), { name: tool.name, short: catalog.short(tool), operatorCommands: operatorCommands(tool) }]);
  }
  const plugins = [...groups.keys()].sort().map((name) => ({
    name,
    title: titles.get(name) ?? name,
    tools: (groups.get(name) ?? []).sort((left, right) => (left.name < right.name ? -1 : 1)),
  }));
  const text = catalogText(plugins, tools.length);
  return { plugins, tools: tools.length, pluginOf, text, chars: text.length };
}

/** Wykaz wchodzi zaraz po stałej treści systemowej, przed treścią zależną od katalogu i projektu. */
function withStartCatalog(system: string, catalog: StartCatalog): string {
  return catalog.tools === 0 ? system : system + "\n\n" + catalog.text;
}

function pointer(plugin: string): string {
  return "Wykaz narzędzi wbudowanych, plugin " + plugin + ".";
}

/** Definicje dla modelu: narzędzie z wykazu niesie odesłanie i schemat bez pól, pozostałe przechodzą bez zmian. */
function catalogWire<T extends WireShape>(tools: readonly T[], catalog: StartCatalog): T[] {
  return tools.map((tool) => {
    const plugin = catalog.pluginOf.get(tool.name);
    return plugin === undefined ? tool : ({ ...tool, description: pointer(plugin), input_schema: { type: "object" } } as T);
  });
}

function wireLength(tools: readonly WireShape[]): number {
  return tools.reduce((sum, tool) => sum + JSON.stringify(tool).length, 0);
}

/** Pomiar na narzędziach oferowanych modelowi; `wire` to ich definicje z rejestru Code CLI. */
function measureStart(env: EnvSource, wire: readonly WireShape[]): StartMeasure {
  const start = startCatalog(env);
  const { catalog, tools } = offeredNativeTools(env);
  const native = wire.filter((tool) => start.pluginOf.has(tool.name));
  let fullWireChars = 0;
  let skillChars = 0;
  for (const tool of tools) {
    const loaded = catalog.load(tool.name);
    fullWireChars += JSON.stringify({ name: tool.name, description: tool.description, input_schema: loaded.schema.input_schema }).length;
    skillChars += loaded.skill?.length ?? 0;
  }
  const wireChars = wireLength(catalogWire(native, start));
  const startChars = start.chars + wireChars;
  const fullChars = fullWireChars + skillChars;
  return {
    tools: start.tools,
    plugins: start.plugins.length,
    catalogChars: start.chars,
    wireChars,
    startChars,
    shortWireChars: wireLength(native),
    fullWireChars,
    skillChars,
    fullChars,
    ratio: fullChars === 0 ? 0 : Math.round((startChars / fullChars) * 10_000) / 10_000,
  };
}

/** To narzędzia wykazu startowego dla ToolSearch: pełny opis i schemat wejścia ze zdarzenia definicji, z polami udostępnianymi modelowi. */
function deferredTools(env: EnvSource, loaded?: ReadonlySet<string>): DeferredTool[] {
  const { catalog, tools } = offeredNativeTools(env, loaded);
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: prototypeSchema(tool.name, catalog.load(tool.name).schema.input_schema as JsonSchemaObject),
  }));
}

export { catalogWire, deferredTools, measureStart, startCatalog, withStartCatalog };
export type { StartCatalog, StartMeasure, StartPlugin, StartTool };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
