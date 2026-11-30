// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: odkrywanie katalogów pluginów podsystemu Code CLI.
// Odpowiedzialność: moduł odnajduje katalogi pluginów w dwóch rodzajach źródeł: katalogach wskazanych
// wprost przez wejście wiersza poleceń oraz zmienną konfiguracji katalogów pluginów, a także w
// kontenerach wielu pluginów, czyli katalogu pamięci podręcznej instalacji i lokalnych katalogach
// marketplace. Kandydatem jest katalog, w którym udaje się zlokalizować manifest pluginu.
// Zależności: moduł korzysta z funkcji locateManifest i typu PluginFs modułu manifest, z typu
// PluginOrigin modułu enable oraz z funkcji środowiska wykonawczego do pracy ze ścieżkami.

import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { locateManifest } from "./manifest.ts";
import type { PluginFs } from "./manifest.ts";
import type { PluginOrigin } from "./enable.ts";

/** Kontener pluginów narzędzi wbudowanych. */
const BUILTIN_PLUGINS_DIRECTORY = join(import.meta.dir, "..", "tools", "native", "plugins");

/** Znormalizowany zestaw źródeł odkrywania: katalogi wskazane wprost, kontenery oraz kontenery wbudowane. */
interface DiscoverySources {
  pluginDirs: readonly string[];
  containerDirs: readonly string[];
  builtinDirs?: readonly string[];
}

/** Opcje odkrywania przed normalizacją do postaci źródeł; każde pole jest opcjonalne. */
interface DiscoveryOptions {
  pluginDirs?: readonly string[];
  configDirs?: readonly string[];
  cacheDir?: string;
  marketplaceDirs?: readonly string[];
  builtinDirs?: readonly string[];
}

/** Kandydat na plugin: bezwzględny katalog, jego pochodzenie oraz ścieżka odnalezionego manifestu. */
interface PluginCandidate {
  dir: string;
  origin: PluginOrigin;
  manifestPath: string;
}

/**
 * Rozwija przedrostek katalogu domowego w ścieżce: samodzielny znak tyldy oraz tyldę z ukośnikiem
 * zastępuje bezwzględną ścieżką katalogu domowego, a pozostałe ścieżki zwraca bez zmiany.
 *
 * @param path Ścieżka, w której rozwijany jest przedrostek katalogu domowego.
 * @returns Ścieżka z rozwiniętym przedrostkiem katalogu domowego.
 */
function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

/**
 * Normalizuje opcje odkrywania do zestawu źródeł: łączy katalogi wskazane wprost z katalogami
 * konfiguracji, składa kontenery z katalogu pamięci podręcznej i katalogów marketplace oraz ustala
 * kontenery wbudowane, przyjmując katalog domyślny w razie braku wskazania.
 *
 * @param options Opcje odkrywania z opcjonalnymi listami katalogów.
 * @returns Znormalizowany zestaw źródeł odkrywania.
 */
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

/**
 * Odkrywa kandydatów na pluginy we wszystkich źródłach, pomijając powtórzenia tego samego katalogu.
 * Kolejność przetwarzania obejmuje najpierw kontenery wbudowane, następnie katalogi wskazane wprost,
 * a na końcu pozostałe kontenery.
 *
 * @param sources Znormalizowany zestaw źródeł odkrywania.
 * @param fs Port dostępu do dysku używany do sprawdzania katalogów i lokalizowania manifestów.
 * @returns Lista unikalnych kandydatów na pluginy.
 */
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
