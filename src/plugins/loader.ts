// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: ładowanie pluginów podsystemu Code CLI.
// Odpowiedzialność: moduł odkrywa kandydatów na pluginy, czyta i waliduje ich manifesty, rozstrzyga
// włączenie oraz inwentaryzuje komponenty, czyli katalogi skilli, opisy hooków, pliki komend i agentów
// oraz serwery MCP. Plugin wadliwy jest bezpiecznie pomijany i trafia do wykazu błędów, więc awaria
// jednego pluginu nie przerywa ładowania pozostałych. Moduł udostępnia także operację przeładowania,
// której wpięcie w bieżącej sesji należy do warstwy integracyjnej.
// Zależności: moduł korzysta z modułów manifest, discovery, enable, plugin-hooks oraz plugin-mcp, a
// także z funkcji środowiska wykonawczego do pracy ze ścieżkami.

import { join } from "node:path";
import { componentLayout, nodePluginFs, readManifest } from "./manifest.ts";
import type { PluginFs, PluginLayout, PluginManifest } from "./manifest.ts";
import { discoverCandidates } from "./discovery.ts";
import type { DiscoverySources, PluginCandidate } from "./discovery.ts";
import { decideEnable } from "./enable.ts";
import type { PluginOrigin } from "./enable.ts";
import { parseHooksFile } from "./plugin-hooks.ts";
import type { PluginHookSpec } from "./plugin-hooks.ts";
import { collectPluginMcpServers, readPluginServers } from "./plugin-mcp.ts";
import type { CollectedMcp, PluginMcpInput, PluginMcpServer } from "./plugin-mcp.ts";

/** Zinwentaryzowane komponenty pluginu gotowe do rejestracji przez integratora. */
interface PluginComponents {
  skillDirs: string[];
  hookSpecs: PluginHookSpec[];
  commandFiles: string[];
  agentFiles: string[];
  mcpServers: Record<string, PluginMcpServer>;
  componentErrors: Record<string, string>;
}

/** Załadowany plugin: tożsamość, manifest, pochodzenie i komponenty. */
interface LoadedPlugin {
  name: string;
  dir: string;
  manifestPath: string;
  manifest: PluginManifest;
  origin: PluginOrigin;
  source: string;
  version?: string;
  enableReason: string;
  components: PluginComponents;
}

/** Rejestr załadowanych pluginów z wykazem błędów i pluginów pominiętych. */
interface PluginRegistry {
  plugins: LoadedPlugin[];
  failures: Record<string, string>;
  disabled: Record<string, string>;
  byName(name: string): LoadedPlugin | undefined;
  list(): LoadedPlugin[];
}

/** Opcje ładowania: źródła, lista włączeń, katalog projektu i opcjonalny port dysku. */
interface LoadOptions {
  sources: DiscoverySources;
  enabled?: readonly string[];
  projectDir?: string;
  fs?: PluginFs;
}

/** Uchwyt z bieżącym rejestrem i operacją przeładowania. */
interface PluginHost {
  registry(): PluginRegistry;
  reload(): PluginRegistry;
}

/** Widok pluginu dla wiersza init protokołu usługi. */
interface InitPluginView {
  name: string;
  path: string;
  source?: string;
  version?: string;
}

type CandidateOutcome =
  | { kind: "failure"; message: string }
  | { kind: "disabled"; name: string; reason: string }
  | { kind: "loaded"; plugin: LoadedPlugin };

function listMarkdown(dir: string, fs: PluginFs): string[] {
  if (!fs.isDirectory(dir)) return [];
  return fs.listEntries(dir).filter((name) => name.endsWith(".md")).map((name) => join(dir, name));
}

function listSkillDirs(dir: string, fs: PluginFs): string[] {
  if (!fs.isDirectory(dir)) return [];
  const out: string[] = [];
  for (const name of fs.listEntries(dir)) {
    const sub = join(dir, name);
    if (fs.isDirectory(sub) && fs.isFile(join(sub, "SKILL.md"))) out.push(sub);
  }
  return out;
}

function readHookSpecs(dir: string, fs: PluginFs, errors: Record<string, string>): PluginHookSpec[] {
  if (!fs.isDirectory(dir)) return [];
  const specs: PluginHookSpec[] = [];
  for (const name of fs.listEntries(dir)) {
    if (!name.endsWith(".json")) continue;
    const raw = fs.readFile(join(dir, name));
    if (!raw.ok) {
      errors[`hooks/${name}`] = raw.error;
      continue;
    }
    const parsed = parseHooksFile(raw.value);
    if (!parsed.ok) {
      errors[`hooks/${name}`] = parsed.error;
      continue;
    }
    for (const spec of parsed.value.specs) specs.push(spec);
  }
  return specs;
}

function buildComponents(manifest: PluginManifest, layout: PluginLayout, fs: PluginFs): PluginComponents {
  const componentErrors: Record<string, string> = {};
  return {
    skillDirs: listSkillDirs(layout.skills, fs),
    hookSpecs: readHookSpecs(layout.hooks, fs, componentErrors),
    commandFiles: listMarkdown(layout.commands, fs),
    agentFiles: listMarkdown(layout.agents, fs),
    mcpServers: readPluginServers(manifest, layout, fs),
    componentErrors,
  };
}

function loadCandidate(candidate: PluginCandidate, enabled: readonly string[], fs: PluginFs): CandidateOutcome {
  const read = readManifest(candidate.dir, fs);
  if (!read.ok) return { kind: "failure", message: `${read.error.code}: ${read.error.message}` };
  const manifest = read.value.manifest;
  const decision = decideEnable({ name: manifest.name, origin: candidate.origin, enabled });
  if (!decision.enabled) return { kind: "disabled", name: manifest.name, reason: decision.reason };
  const layout = componentLayout(manifest, candidate.dir);
  const plugin: LoadedPlugin = {
    name: manifest.name,
    dir: candidate.dir,
    manifestPath: read.value.manifestPath,
    manifest,
    origin: candidate.origin,
    source: candidate.origin,
    ...(manifest.version !== undefined ? { version: manifest.version } : {}),
    enableReason: decision.reason,
    components: buildComponents(manifest, layout, fs),
  };
  return { kind: "loaded", plugin };
}

/** Odkrywa i ładuje wszystkie włączone pluginy w jeden rejestr. */
function loadPlugins(options: LoadOptions): PluginRegistry {
  const fs = options.fs ?? nodePluginFs();
  const enabled = options.enabled ?? [];
  const plugins: LoadedPlugin[] = [];
  const failures: Record<string, string> = {};
  const disabled: Record<string, string> = {};
  const index = new Map<string, LoadedPlugin>();
  for (const candidate of discoverCandidates(options.sources, fs)) {
    const outcome = loadCandidate(candidate, enabled, fs);
    if (outcome.kind === "failure") failures[candidate.dir] = outcome.message;
    else if (outcome.kind === "disabled") disabled[outcome.name] = outcome.reason;
    else if (index.has(outcome.plugin.name)) failures[candidate.dir] = `duplicate plugin name '${outcome.plugin.name}'`;
    else {
      index.set(outcome.plugin.name, outcome.plugin);
      plugins.push(outcome.plugin);
    }
  }
  return { plugins, failures, disabled, byName: (name) => index.get(name), list: () => [...plugins] };
}

/** Tworzy uchwyt pluginów z operacją przeładowania na tych samych opcjach. */
function createPluginHost(options: LoadOptions): PluginHost {
  let current = loadPlugins(options);
  return {
    registry: () => current,
    reload: () => {
      current = loadPlugins(options);
      return current;
    },
  };
}

/** Scala serwery MCP wszystkich pluginów rejestru, podstawiając tokeny względem katalogu projektu. */
function registryMcp(registry: PluginRegistry, projectDir: string): CollectedMcp {
  const inputs: PluginMcpInput[] = registry.plugins.map((plugin) => ({
    name: plugin.name,
    dir: plugin.dir,
    servers: plugin.components.mcpServers,
  }));
  return collectPluginMcpServers(inputs, projectDir);
}

/** Odwzorowuje plugin na wiersz init protokołu usługi. */
function toInitPlugin(plugin: LoadedPlugin): InitPluginView {
  return {
    name: plugin.name,
    path: plugin.dir,
    source: plugin.source,
    ...(plugin.version !== undefined ? { version: plugin.version } : {}),
  };
}

export { loadPlugins, createPluginHost, registryMcp, toInitPlugin };
export type { PluginComponents, LoadedPlugin, PluginRegistry, LoadOptions, PluginHost, InitPluginView };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
