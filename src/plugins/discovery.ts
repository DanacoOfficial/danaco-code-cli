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

interface DiscoverySources {
  pluginDirs: readonly string[];
  containerDirs: readonly string[];
}

interface DiscoveryOptions {
  pluginDirs?: readonly string[];
  configDirs?: readonly string[];
  cacheDir?: string;
  marketplaceDirs?: readonly string[];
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
  };
}

function candidateFor(dir: string, origin: PluginOrigin, fs: PluginFs): PluginCandidate | undefined {
  const resolved = resolve(expandHome(dir));
  if (!fs.isDirectory(resolved)) return undefined;
  const located = locateManifest(resolved, fs);
  if (!located.ok) return undefined;
  return { dir: resolved, origin, manifestPath: located.value };
}

function discoverCandidates(sources: DiscoverySources, fs: PluginFs): PluginCandidate[] {
  const out: PluginCandidate[] = [];
  const seen = new Set<string>();
  const add = (candidate: PluginCandidate | undefined): void => {
    if (candidate === undefined || seen.has(candidate.dir)) return;
    seen.add(candidate.dir);
    out.push(candidate);
  };
  for (const dir of sources.pluginDirs) add(candidateFor(dir, "dir", fs));
  for (const root of sources.containerDirs) {
    const resolvedRoot = resolve(expandHome(root));
    if (!fs.isDirectory(resolvedRoot)) continue;
    for (const entry of fs.listEntries(resolvedRoot)) add(candidateFor(join(resolvedRoot, entry), "container", fs));
  }
  return out;
}

export { expandHome, buildSources, discoverCandidates };
export type { DiscoverySources, DiscoveryOptions, PluginCandidate };
