// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pliki instrukcji zagnieżdżone, wczytywane leniwie przy dotknięciu ścieżki przez narzędzie
// (załącznik `nested_memory` pierwowzoru).

import { dirname, join, resolve } from "node:path";
import { collectRuleGroups, createLoadContext, directoryChain, isWithin, loadInstructionFile, nodeInstructionFs, projectFileCandidates, ruleMatches, rulesDirOf } from "./instructions.ts";
import type { InstructionFile, InstructionFs, InstructionSources, InstructionType, LoadContext } from "./instructions.ts";
import type { MemoryConfig } from "./keys.ts";

const PATH_FIELDS: readonly string[] = ["file_path", "path", "paths"];
const READ_TOOL = "Read";

/** Ścieżki względne liczone są od `cwd`. */
function toolPaths(input: Record<string, unknown>, cwd: string): readonly string[] {
  const found = new Set<string>();
  for (const field of PATH_FIELDS) {
    const value = input[field];
    const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
    for (const item of items) if (typeof item === "string" && item.trim() !== "") found.add(resolve(cwd, item));
  }
  return [...found];
}

/** Katalogi pod `cwd` aż do katalogu pliku włącznie, od najwyższego. */
function nestedDirectories(target: string, cwd: string): readonly string[] {
  const dirs: string[] = [];
  for (let dir = dirname(target); dir !== cwd && dir !== dirname(dir) && isWithin(dir, cwd); dir = dirname(dir)) dirs.unshift(dir);
  return dirs;
}

async function rulesFor(ctx: LoadContext, rulesDir: string, type: InstructionType, base: string, target: string, unconditional: boolean): Promise<InstructionFile[]> {
  const groups = await collectRuleGroups(ctx, rulesDir, type);
  const plain = unconditional ? groups.filter(([rule]) => rule?.globs === undefined) : [];
  return [...plain, ...groups.filter(([rule]) => ruleMatches(rule, base, target))].flat();
}

async function nestedDirectory(ctx: LoadContext, dir: string, target: string): Promise<InstructionFile[]> {
  const loaded: InstructionFile[] = [];
  if (ctx.config.allowProjectFiles) for (const candidate of projectFileCandidates(dir, ctx.config)) loaded.push(...(await loadInstructionFile(ctx, candidate, "Project", 0)));
  if (ctx.config.allowLocalFiles) loaded.push(...(await loadInstructionFile(ctx, join(dir, ctx.config.localInstructionsFile), "Local", 0)));
  if (ctx.config.allowProjectFiles) loaded.push(...(await rulesFor(ctx, rulesDirOf(dir, ctx.config), "Project", dir, target, true)));
  return loaded;
}

/**
 * Kolejność pierwowzoru: reguły warunkowe zarządzane i użytkownika (glob od `cwd`), katalogi
 * zagnieżdżone, reguły warunkowe łańcucha do `cwd`. Pliki `known` są pomijane razem z importami.
 */
async function nestedInstructions(sources: InstructionSources, config: MemoryConfig, target: string, known: Iterable<string>, fs: InstructionFs = nodeInstructionFs): Promise<InstructionFile[]> {
  if (!config.instructionsEnabled || target === sources.cwd || !isWithin(target, sources.cwd)) return [];
  const ctx = createLoadContext(sources, config, fs, known);
  const loaded: InstructionFile[] = [];
  if (sources.managedDir !== undefined) loaded.push(...(await rulesFor(ctx, rulesDirOf(sources.managedDir, config), "Managed", sources.cwd, target, false)));
  if (config.allowUserFiles && sources.userConfigDir !== undefined) loaded.push(...(await rulesFor(ctx, join(sources.userConfigDir, config.rulesDirName), "User", sources.cwd, target, false)));
  for (const dir of nestedDirectories(target, sources.cwd)) loaded.push(...(await nestedDirectory(ctx, dir, target)));
  if (config.allowProjectFiles) for (const dir of directoryChain(sources.cwd, sources.projectRoot, () => false)) loaded.push(...(await rulesFor(ctx, rulesDirOf(dir, config), "Project", dir, target, false)));
  return loaded;
}

function nestedMarker(path: string): string {
  return `Contents of ${path}:\n`;
}

function cutContent(content: string, path: string, limit: number): string {
  const end = content.lastIndexOf("\n", limit);
  const head = content.slice(0, end > 0 ? end : limit);
  const line = end > 0 ? head.split("\n").length + 1 : 1;
  return `${head}\n\n> Only the start of this file is shown. For the rest, call ${READ_TOOL} on ${path} with offset=${line} and a limit.`;
}

/** Plik inny niż zarządzany jest cięty do limitu po ostatnim końcu wiersza. */
function nestedReminder(file: InstructionFile, limitChars: number): { text: string; cut: boolean } {
  const content = file.content.trim();
  const cut = file.type !== "Managed" && content.length > limitChars;
  const shown = cut ? cutContent(content, file.path, limitChars) : content;
  return { text: `<system-reminder>\n${nestedMarker(file.path)}\n${shown}\n</system-reminder>`, cut };
}

export { PATH_FIELDS, toolPaths, nestedDirectories, nestedInstructions, nestedMarker, nestedReminder };
