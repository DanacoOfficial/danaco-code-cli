// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzia modelu podsystemu pluginów Code CLI.
// Odpowiedzialność: moduł buduje zestaw narzędzi modelu obsługujących pluginy: wykaz załadowanych
// pluginów, przeszukiwanie źródeł marketplace, sugerowanie pluginów do zadania, instalację oraz
// publikację. Instalacja i publikacja wymagają portów wstrzykiwanych przez warstwę integracyjną; bez
// nich narzędzie zwraca plan działania zamiast efektu.
// Gdy marketplace nie jest skonfigurowany, narzędzia przeszukiwania, sugestii i instalacji zwracają
// czytelny komunikat o konfiguracji jako wynik poprawny, a nie błąd.
// Zależności: moduł korzysta z typu Result modułu shared, z typów narzędzia modułu tools, z funkcji
// widoku modułu view, z funkcji isSemver i parsePluginRef modułów manifest i marketplace oraz z typów
// modułów loader, marketplace i marketplace-source.

import type { Result } from "../shared/index.ts";
import type { ToolDefinition, ToolResult } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import { isSemver } from "./manifest.ts";
import type { LoadedPlugin, PluginRegistry } from "./loader.ts";
import { parsePluginRef } from "./marketplace.ts";
import type { MarketplaceEntry, MarketplaceRegistry, ResolvedEntry } from "./marketplace.ts";
import type { MarketplaceStatus } from "./marketplace-source.ts";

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

/**
 * Zależności narzędzi: rejestr pluginów, rejestr marketplace, opcjonalny stan konfiguracji marketplace
 * oraz opcjonalne porty działań. Brak stanu oznacza, że marketplace jest traktowany jako skonfigurowany.
 */
interface PluginToolsDeps {
  registry: () => PluginRegistry;
  marketplaces: MarketplaceRegistry;
  status?: () => MarketplaceStatus;
  install?: (entry: MarketplaceEntry, marketplace: string) => Promise<Result<InstalledPluginInfo, string>>;
  publish?: (plugin: LoadedPlugin) => Promise<Result<PublishInfo, string>>;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optStr(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function keywordsOf(input: Record<string, unknown>, legacyKey: string): string[] {
  const out: string[] = [];
  const raw = input["keywords"];
  if (Array.isArray(raw)) for (const item of raw) if (typeof item === "string" && item.trim() !== "") out.push(item.trim());
  const legacy = str(input[legacyKey]);
  if (legacy !== "") out.push(legacy);
  return out;
}

function unconfiguredMessage(deps: PluginToolsDeps): string | undefined {
  const status = deps.status?.();
  return status !== undefined && !status.configured ? status.message : undefined;
}

function searchAny(deps: PluginToolsDeps, keywords: readonly string[]): ResolvedEntry[] {
  if (keywords.length === 0) return deps.marketplaces.search("");
  const seen = new Set<string>();
  const out: ResolvedEntry[] = [];
  for (const keyword of keywords)
    for (const item of deps.marketplaces.search(keyword)) {
      const id = `${item.entry.name}@${item.marketplace}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(item);
    }
  return out;
}

function resultView(item: ResolvedEntry): Record<string, unknown> {
  return {
    id: `${item.entry.name}@${item.marketplace}`,
    name: item.entry.name,
    display_name: null,
    description: item.entry.description ?? null,
    enabled: null,
    presents_as: null,
    installation_preference: null,
  };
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
    description: "Lists the plugins currently loaded, with version, source and directory; optional keywords filter by name and description.",
    inputSchema: {
      type: "object",
      properties: { keywords: { type: "array", items: { type: "string" }, description: "Keep only plugins whose name or description contains any keyword." } },
    },
    sideEffects: "read",
    async run(input) {
      const keywords = keywordsOf(input, "").map((keyword) => keyword.toLowerCase());
      const plugins = deps
        .registry()
        .list()
        .filter((plugin) => {
          if (keywords.length === 0) return true;
          const haystack = `${plugin.name} ${plugin.manifest.description ?? ""}`.toLowerCase();
          return keywords.some((keyword) => haystack.includes(keyword));
        });
      const lines = plugins.map((plugin) => `- ${plugin.name}${plugin.version !== undefined ? `@${plugin.version}` : ""} (${plugin.source})`);
      const results = plugins.map((plugin) => ({
        id: `${plugin.name}@${plugin.source}`,
        name: plugin.name,
        display_name: plugin.manifest.displayName ?? null,
        description: plugin.manifest.description ?? null,
        enabled: true,
        presents_as: null,
        installation_preference: null,
      }));
      return done(plugins.length === 0 ? "No plugins loaded." : lines.join("\n"), { plugins: plugins.map(pluginSummary), results });
    },
  };
}

function searchTool(deps: PluginToolsDeps): ToolDefinition {
  return {
    name: "SearchPlugins",
    description: "Searches known marketplaces for plugins matching keywords over name and description.",
    inputSchema: {
      type: "object",
      properties: {
        keywords: { type: "array", items: { type: "string" }, description: "Search keywords; a plugin matching any keyword is returned." },
        query: { type: "string", description: "Single search text; empty lists everything." },
      },
    },
    sideEffects: "read",
    async run(input) {
      const missing = unconfiguredMessage(deps);
      if (missing !== undefined) return done(missing, { configured: false, results: [] });
      const results = searchAny(deps, keywordsOf(input, "query"));
      return done(results.length === 0 ? "No matching plugins." : results.map(entryLine).join("\n"), {
        results: results.map((item) => ({ ...resultView(item), ...entryData(item) })),
      });
    },
  };
}

function suggestTool(deps: PluginToolsDeps): ToolDefinition {
  return {
    name: "SuggestPluginInstall",
    description:
      "Suggests up to five plugins from known marketplaces: either those the caller names in 'plugins' (verified against the marketplaces) or those matching the described task.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "Task the user wants help with." },
        contextLabel: { type: "string", description: "Short label of the situation that prompted the suggestion." },
        plugins: {
          type: "array",
          description: "Candidate plugins identified as name or name@marketplace.",
          items: {
            type: "object",
            properties: { pluginId: { type: "string" }, pluginName: { type: "string" }, description: { type: "string" } },
            required: ["pluginId"],
          },
        },
        trigger: { type: "string", enum: ["user_asked", "proactive"] },
      },
    },
    sideEffects: "read",
    async run(input) {
      const missing = unconfiguredMessage(deps);
      if (missing !== undefined) return done(missing, { configured: false, suggestions: [] });
      const named = Array.isArray(input["plugins"]) ? input["plugins"] : [];
      let results: ResolvedEntry[];
      if (named.length > 0) {
        results = [];
        for (const candidate of named) {
          const id = typeof candidate === "object" && candidate !== null ? str((candidate as Record<string, unknown>)["pluginId"]) : "";
          if (id === "") continue;
          const ref = parsePluginRef(id);
          const found = deps.marketplaces.find(ref.name, ref.marketplace);
          if (found !== undefined && !results.some((item) => item.entry.name === found.entry.name && item.marketplace === found.marketplace))
            results.push(found);
        }
      } else {
        results = deps.marketplaces.search(str(input["task"]));
      }
      results = results.slice(0, 5);
      const text = results.length === 0 ? "No plugin suggestions for this task." : results.map(entryLine).join("\n");
      return done(text, { suggestions: results.map(entryData), results: results.map(resultView) });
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
      const missing = unconfiguredMessage(deps);
      if (missing !== undefined) return done(missing, { configured: false, installed: false });
      const ref = parsePluginRef(name);
      const found = deps.marketplaces.find(ref.name, optStr(input["marketplace"]) ?? ref.marketplace);
      if (found === undefined) return fail(`No marketplace entry for plugin '${name}'.`);
      if (deps.install === undefined)
        return done(`Would install ${found.entry.name} from ${found.marketplace} (source: ${found.entry.source}).`, { planned: true, ...entryData(found) });
      const installed = await deps.install(found.entry, found.marketplace);
      if (!installed.ok) return fail(`Install failed: ${installed.error}`);
      return done(
        `Installed ${installed.value.name} at ${installed.value.path}. Add '${installed.value.name}@${found.marketplace}' to DANACO_PLUGINS_ENABLED and reload plugins to activate it.`,
        installed.value,
      );
    },
  };
}

function publishTool(deps: PluginToolsDeps): ToolDefinition {
  return {
    name: "PublishPlugin",
    description: "Publishes a loaded plugin as a tagged release; requires a valid semver version in its manifest.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Loaded plugin name to publish." },
        path: { type: "string", description: "Directory of a loaded plugin to publish; alternative to 'name'." },
      },
    },
    sideEffects: "network",
    async run(input) {
      const name = str(input["name"]);
      const path = str(input["path"]);
      if (name === "" && path === "") return fail("PublishPlugin requires 'name' or 'path'.");
      const plugin = name !== "" ? deps.registry().byName(name) : deps.registry().list().find((item) => item.dir === path);
      if (plugin === undefined) return fail(`Plugin '${name !== "" ? name : path}' is not loaded.`);
      if (plugin.version === undefined || !isSemver(plugin.version)) return fail(`Plugin '${plugin.name}' needs a valid semver version to publish.`);
      if (deps.publish === undefined) return done(`Would publish ${plugin.name}@${plugin.version}.`, { planned: true, name: plugin.name, version: plugin.version });
      const published = await deps.publish(plugin);
      if (!published.ok) return fail(`Publish failed: ${published.error}`);
      return done(`Published ${published.value.name}@${published.value.version} (${published.value.tag}).`, { ...published.value, state: "published" });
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
