// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Odkrywanie katalogów umiejętności w kolejności: projekt, użytkownik, lista DIRS, pluginy (projekt wygrywa).

import { homedir } from "node:os";
import { join } from "node:path";
import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { SKILLS } from "./keys.ts";

interface PluginSkillSource {
  skillDirectories(): readonly string[];
}

interface DiscoveryOptions {
  cwd: string;
  projectDirName: string;
  userDir: string;
  extraDirs: readonly string[];
  home?: string;
  pluginSource?: PluginSkillSource;
}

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

/** Zwraca katalogi w kolejności pierwszeństwa, z rozwinięciem ~ i usunięciem powtórzeń. */
function discoverSkillDirectories(options: DiscoveryOptions): string[] {
  const home = options.home ?? homedir();
  const ordered: string[] = [join(options.cwd, options.projectDirName), expandHome(options.userDir, home)];
  for (const dir of options.extraDirs) ordered.push(expandHome(dir, home));
  if (options.pluginSource !== undefined) for (const dir of options.pluginSource.skillDirectories()) ordered.push(dir);
  return dedupe(ordered);
}

/** Buduje opcje z grupy SKILLS i odkrywa katalogi; źródło pluginów jest opcjonalne. */
function skillDirectoriesFromEnv(cwd: string, env: EnvSource, pluginSource?: PluginSkillSource): string[] {
  const values = readGroup(SKILLS, env);
  return discoverSkillDirectories({
    cwd,
    projectDirName: values.PROJECT_DIR_NAME,
    userDir: values.USER_DIR,
    extraDirs: values.DIRS,
    ...(pluginSource !== undefined ? { pluginSource } : {}),
  });
}

export { discoverSkillDirectories, skillDirectoriesFromEnv, expandHome };
export type { DiscoveryOptions, PluginSkillSource };
