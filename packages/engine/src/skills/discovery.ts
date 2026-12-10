// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/skills/discovery.ts
// Responsibility:   moduł wyznacza katalogi umiejętności w kolejności pierwszeństwa — katalog projektu, katalog użytkownika, katalogi z listy DIRS oraz katalogi dostarczane przez pluginy — rozwijając przedrostek katalogu domowego i usuwając powtórzenia, przy czym katalog projektu ma pierwszeństwo.
// Dependencies:     moduł katalogu domowego i ścieżek środowiska wykonawczego, moduł konfiguracji oraz grupa konfiguracji umiejętności.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { materialiseEmbedded } from "../core/bundled-files.ts";
import { fileURLToPath } from "node:url";
import { readGroup } from "@danaco-code-cli/config/index.ts";
import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { SKILLS } from "./keys.ts";

/**
 * Typ dotyczy: źródło katalogów umiejętności dostarczanych przez pluginy. Metoda
 * `skillDirectories` zwraca bezwzględne ścieżki katalogów umiejętności
 * udostępnianych przez zainstalowane pluginy.
 */
interface PluginSkillSource {
  skillDirectories(): readonly string[];
}

/**
 * Typ dotyczy: parametry odkrywania katalogów umiejętności. Pole `cwd` wskazuje katalog
 * roboczy projektu, `projectDirName` nazwę katalogu umiejętności w projekcie,
 * `userDir` katalog umiejętności użytkownika, `extraDirs` dodatkowe katalogi z
 * konfiguracji, `home` opcjonalny katalog domowy używany przy rozwijaniu
 * przedrostka, a `pluginSource` opcjonalne źródło katalogów z pluginów.
 */
interface DiscoveryOptions {
  cwd: string;
  projectDirName: string;
  userDir: string;
  extraDirs: readonly string[];
  home?: string;
  pluginSource?: PluginSkillSource;
}

/**
 * Rozwija przedrostek katalogu domowego w ścieżce. Samodzielny znak tyldy
 * zastępuje katalogiem domowym, a przedrostek złożony z tyldy i ukośnika
 * łączy z katalogiem domowym; pozostałe ścieżki pozostają bez zmian.
 *
 * @param path Ścieżka, w której rozwijany jest przedrostek katalogu domowego.
 * @param home Bezwzględna ścieżka katalogu domowego.
 * @returns Ścieżka z rozwiniętym przedrostkiem katalogu domowego.
 */
function expandHome(path: string, home: string): string {
  if (path === "~") return home;
  if (path.startsWith("~/")) return join(home, path.slice(2));
  return path;
}

function dedupe(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const path of paths) {
    if (seen.has(path)) continue;
    seen.add(path);
    result.push(path);
  }
  return result;
}

/**
 * Wyznacza katalogi umiejętności w kolejności pierwszeństwa. Lista powstaje z
 * katalogu projektu, katalogu użytkownika, katalogów dodatkowych oraz katalogów
 * dostarczanych przez pluginy; przedrostek katalogu domowego zostaje rozwinięty,
 * a powtórzenia usunięte z zachowaniem pierwszego wystąpienia.
 *
 * @param options Parametry odkrywania katalogów umiejętności.
 * @returns Lista bezwzględnych ścieżek katalogów w kolejności pierwszeństwa.
 */
function discoverSkillDirectories(options: DiscoveryOptions): string[] {
  const home = options.home ?? homedir();
  const ordered: string[] = [join(options.cwd, options.projectDirName), expandHome(options.userDir, home)];
  for (const dir of options.extraDirs) ordered.push(expandHome(dir, home));
  if (options.pluginSource !== undefined) for (const dir of options.pluginSource.skillDirectories()) ordered.push(dir);
  return dedupe(ordered);
}

/**
 * Funkcja buduje parametry odkrywania z grupy konfiguracji umiejętności i wyznacza
 * katalogi. Źródło katalogów z pluginów jest opcjonalne i zostaje uwzględnione
 * tylko wtedy, gdy zostało przekazane.
 *
 * @param cwd Katalog roboczy projektu.
 * @param env Źródło zmiennych konfiguracji, z którego odczytywana jest grupa ustawień umiejętności.
 * @param pluginSource Opcjonalne źródło katalogów umiejętności z pluginów.
 * @returns Lista bezwzględnych ścieżek katalogów w kolejności pierwszeństwa.
 */
function skillDirectoriesFromEnv(cwd: string, env: EnvSource, pluginSource?: PluginSkillSource): string[] {
  const values = readGroup(SKILLS, env);
  return discoverSkillDirectories({
    cwd,
    projectDirName: values.PROJECT_DIR_NAME,
    userDir: values.USER_DIR !== "" ? values.USER_DIR : join(resolvePlatformPaths({ env }).configHome, "skills"),
    extraDirs: values.DIRS,
    ...(pluginSource !== undefined ? { pluginSource } : {}),
  });
}

/** Katalog umiejętności wbudowanych w produkt (`skills/builtin`); ma najniższe pierwszeństwo, więc umiejętność projektu albo użytkownika o tej samej nazwie go zastępuje. */
function bundledSkillsDirectory(): string {
  const directory = dirname(fileURLToPath(import.meta.url));
  return directory.startsWith("/$bunfs") ? materialiseEmbedded("skills/builtin") : join(directory, "builtin");
}

export { bundledSkillsDirectory, discoverSkillDirectories, skillDirectoriesFromEnv, expandHome };
export type { DiscoveryOptions, PluginSkillSource };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
