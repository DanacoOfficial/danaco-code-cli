// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzia modelu podsystemu pluginów Code CLI.
// Odpowiedzialność: moduł buduje zestaw narzędzi modelu obsługujących pluginy: wykaz załadowanych
// pluginów, przeszukiwanie źródeł marketplace, sugerowanie pluginów do zadania, instalację oraz
// publikację. Instalacja i publikacja wymagają portów wstrzykiwanych przez warstwę integracyjną; bez
// nich narzędzie zwraca plan działania zamiast efektu.
// Zależności: moduł korzysta z typu Result modułu shared, z typów narzędzia modułu tools, z funkcji
// widoku modułu view, z funkcji isSemver modułu manifest oraz z typów modułów loader i marketplace.

import type { Result } from "../shared/index.ts";
import type { ToolDefinition, ToolResult } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import { isSemver } from "./manifest.ts";
import type { LoadedPlugin, PluginRegistry } from "./loader.ts";
import type { MarketplaceEntry, MarketplaceRegistry, ResolvedEntry } from "./marketplace.ts";

/** Opis zainstalowanego pluginu zwracany przez port instalacji. */
interface InstalledPluginInfo {
  name: string;
  path: string;
}

/** Opis opublikowanego wydania zwracany przez port publikacji. */
interface PublishInfo {
  name: string;
  version: string;
  tag: string;
}

/** Zależności narzędzi: rejestr pluginów, rejestr marketplace oraz opcjonalne porty działań. */
interface PluginToolsDeps {
  registry: () => PluginRegistry;
  marketplaces: MarketplaceRegistry;
  install?: (entry: MarketplaceEntry, marketplace: string) => Promise<Result<InstalledPluginInfo, string>>;
  publish?: (plugin: LoadedPlugin) => Promise<Result<PublishInfo, string>>;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optStr(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function done(text: string, data?: unknown): ToolResult {
  return { view: viewModel(markdown(text)), text, ...(data !== undefined ? { data } : {}) };
}

function fail(text: string): ToolResult {
  return { view: viewModel(markdown(text)), text, isError: true };
}

function entryLine(item: ResolvedEntry): string {
  const version = item.entry.version !== undefined ? `@${item.entry.version}` : "";
  return `- ${item.entry.name}${version} (${item.marketplace}): ${item.entry.description ?? ""}`.trimEnd();
}

function entryData(item: ResolvedEntry): Record<string, unknown> {
  return { name: item.entry.name, marketplace: item.marketplace, source: item.entry.source, version: item.entry.version ?? null };
}

function pluginSummary(plugin: LoadedPlugin): Record<string, unknown> {
  return { name: plugin.name, version: plugin.version ?? null, source: plugin.source, dir: plugin.dir };
}

function listTool(deps: PluginToolsDeps): ToolDefinition {
  return {
    name: "ListPlugins",
    description: "Lists the plugins currently loaded, with version, source and directory.",
    inputSchema: { type: "object", properties: {} },
    sideEffects: "read",
    async run() {
      const plugins = deps.registry().list();
      const lines = plugins.map((plugin) => `- ${plugin.name}${plugin.version !== undefined ? `@${plugin.version}` : ""} (${plugin.source})`);
      return done(plugins.length === 0 ? "No plugins loaded." : lines.join("\n"), { plugins: plugins.map(pluginSummary) });
    },
  };
}

function searchTool(deps: PluginToolsDeps): ToolDefinition {
  return {
    name: "SearchPlugins",
    description: "Searches known marketplaces for plugins matching a query over name and description.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Search text; empty lists everything." } } },
    sideEffects: "read",
    async run(input) {
      const results = deps.marketplaces.search(str(input["query"]));
      return done(results.length === 0 ? "No matching plugins." : results.map(entryLine).join("\n"), { results: results.map(entryData) });
    },
  };
}

function suggestTool(deps: PluginToolsDeps): ToolDefinition {
  return {
    name: "SuggestPluginInstall",
    description: "Suggests up to five plugins from known marketplaces that fit the described task.",
    inputSchema: { type: "object", properties: { task: { type: "string", description: "Task the user wants help with." } }, required: ["task"] },
    sideEffects: "read",
    async run(input) {
      const results = deps.marketplaces.search(str(input["task"])).slice(0, 5);
      const text = results.length === 0 ? "No plugin suggestions for this task." : results.map(entryLine).join("\n");
      return done(text, { suggestions: results.map(entryData) });
    },
  };
}

function installTool(deps: PluginToolsDeps): ToolDefinition {
  return {
    name: "InstallPlugin",
    description: "Installs a plugin from a known marketplace; without an installer port it returns the install plan.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Plugin name to install." },
        marketplace: { type: "string", description: "Marketplace id to disambiguate a shared name." },
      },
      required: ["name"],
    },
    sideEffects: "network",
    async run(input) {
      const name = str(input["name"]);
      if (name === "") return fail("InstallPlugin requires 'name'.");
      const found = deps.marketplaces.find(name, optStr(input["marketplace"]));
      if (found === undefined) return fail(`No marketplace entry for plugin '${name}'.`);
      if (deps.install === undefined)
        return done(`Would install ${found.entry.name} from ${found.marketplace} (source: ${found.entry.source}).`, { planned: true, ...entryData(found) });
      const installed = await deps.install(found.entry, found.marketplace);
      if (!installed.ok) return fail(`Install failed: ${installed.error}`);
      return done(`Installed ${installed.value.name} at ${installed.value.path}.`, installed.value);
    },
  };
}

function publishTool(deps: PluginToolsDeps): ToolDefinition {
  return {
    name: "PublishPlugin",
    description: "Publishes a loaded plugin as a tagged release; requires a valid semver version in its manifest.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "Loaded plugin name to publish." } }, required: ["name"] },
    sideEffects: "network",
    async run(input) {
      const name = str(input["name"]);
      if (name === "") return fail("PublishPlugin requires 'name'.");
      const plugin = deps.registry().byName(name);
      if (plugin === undefined) return fail(`Plugin '${name}' is not loaded.`);
      if (plugin.version === undefined || !isSemver(plugin.version)) return fail(`Plugin '${name}' needs a valid semver version to publish.`);
      if (deps.publish === undefined) return done(`Would publish ${plugin.name}@${plugin.version}.`, { planned: true, name: plugin.name, version: plugin.version });
      const published = await deps.publish(plugin);
      if (!published.ok) return fail(`Publish failed: ${published.error}`);
      return done(`Published ${published.value.name}@${published.value.version} (${published.value.tag}).`, published.value);
    },
  };
}

/** Buduje komplet narzędzi modelu podsystemu pluginów. */
function pluginModelTools(deps: PluginToolsDeps): ToolDefinition[] {
  return [listTool(deps), searchTool(deps), suggestTool(deps), installTool(deps), publishTool(deps)];
}

export { pluginModelTools };
export type { PluginToolsDeps, InstalledPluginInfo, PublishInfo };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
