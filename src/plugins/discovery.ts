// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Odkrywa katalogi pluginów z dwóch rodzajów źródeł: katalogów wskazanych wprost (wejście
// `--plugin-dir` i lista `DANACO_PLUGINS_DIRS`) oraz kontenerów wielu pluginów (katalog instalacji,
// lokalne katalogi marketplace). Kandydatem jest katalog, w którym udaje się zlokalizować manifest.

import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { locateManifest } from "./manifest.ts";
import type { PluginFs } from "./manifest.ts";
import type { PluginOrigin } from "./enable.ts";

/** Kontener pluginów narzędzi wbudowanych. */
const BUILTIN_PLUGINS_DIRECTORY = join(import.meta.dir, "..", "tools", "native", "plugins");

interface DiscoverySources {
  pluginDirs: readonly string[];
  containerDirs: readonly string[];
  builtinDirs?: readonly string[];
}

interface DiscoveryOptions {
  pluginDirs?: readonly string[];
  configDirs?: readonly string[];
  cacheDir?: string;
  marketplaceDirs?: readonly string[];
  builtinDirs?: readonly string[];
}

interface PluginCandidate {
  dir: string;
  origin: PluginOrigin;
  manifestPath: string;
}

function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

function buildSources(options: DiscoveryOptions): DiscoverySources {
  return {
    pluginDirs: [...(options.pluginDirs ?? []), ...(options.configDirs ?? [])],
    containerDirs: [...(options.cacheDir !== undefined ? [options.cacheDir] : []), ...(options.marketplaceDirs ?? [])],
    builtinDirs: [...(options.builtinDirs ?? [BUILTIN_PLUGINS_DIRECTORY])],
  };
}

function candidateFor(dir: string, origin: PluginOrigin, fs: PluginFs): PluginCandidate | undefined {
  const resolved = resolve(expandHome(dir));
  if (!fs.isDirectory(resolved)) return undefined;
  const located = locateManifest(resolved, fs);
  if (!located.ok) return undefined;
  return { dir: resolved, origin, manifestPath: located.value };
}

function containerCandidates(root: string, origin: PluginOrigin, fs: PluginFs): (PluginCandidate | undefined)[] {
  const resolvedRoot = resolve(expandHome(root));
  if (!fs.isDirectory(resolvedRoot)) return [];
  return fs.listEntries(resolvedRoot).map((entry) => candidateFor(join(resolvedRoot, entry), origin, fs));
}

function discoverCandidates(sources: DiscoverySources, fs: PluginFs): PluginCandidate[] {
  const out: PluginCandidate[] = [];
  const seen = new Set<string>();
  const add = (candidate: PluginCandidate | undefined): void => {
    if (candidate === undefined || seen.has(candidate.dir)) return;
    seen.add(candidate.dir);
    out.push(candidate);
  };
  for (const root of sources.builtinDirs ?? []) for (const candidate of containerCandidates(root, "builtin", fs)) add(candidate);
  for (const dir of sources.pluginDirs) add(candidateFor(dir, "dir", fs));
  for (const root of sources.containerDirs) for (const candidate of containerCandidates(root, "container", fs)) add(candidate);
  return out;
}

export { BUILTIN_PLUGINS_DIRECTORY, expandHome, buildSources, discoverCandidates };
export type { DiscoverySources, DiscoveryOptions, PluginCandidate };
