// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/nested.ts
// Responsibility:   Moduł nested.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory/nested — leniwe wczytywanie zagnieżdżonych plików instrukcji.
 *
 * Odpowiedzialność: moduł wyznacza ścieżki, których dotyka wywołanie narzędzia, i wczytuje
 * powiązane z nimi pliki instrukcji leniwie: reguły warunkowe zarządzane oraz użytkownika, pliki
 * instrukcji katalogów zagnieżdżonych pod katalogiem roboczym, a także reguły warunkowe łańcucha
 * katalogów. Moduł udostępnia również formatowanie przypomnienia systemowego z treścią tych plików
 * wraz z przycięciem do zadanego limitu.
 *
 * Zależności: moduł korzysta z funkcji i typów modułu `instructions` tego sektora, z typu
 * konfiguracji `MemoryConfig` modułu `keys` oraz z modułu `node:path`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { dirname, join, resolve } from "node:path";
import { collectRuleGroups, createLoadContext, directoryChain, isWithin, loadInstructionFile, nodeInstructionFs, projectFileCandidates, ruleMatches, rulesDirOf } from "./instructions.ts";
import type { InstructionFile, InstructionFs, InstructionSources, InstructionType, LoadContext } from "./instructions.ts";
import type { MemoryConfig } from "./keys.ts";

/**
 * Nazwy pól wejścia narzędzia, które mogą zawierać ścieżki plików.
 */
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
 * Wyznacza pliki instrukcji powiązane ze ścieżką `target` i wczytuje je w ustalonej kolejności:
 * reguły warunkowe zarządzane i użytkownika (glob liczony od `cwd`), pliki katalogów zagnieżdżonych,
 * a na końcu reguły warunkowe łańcucha katalogów do `cwd`. Pliki wymienione w `known` są pomijane
 * razem z ich importami.
 *
 * @param sources Źródła instrukcji, w tym katalog roboczy, korzeń projektu i katalogi konfiguracji.
 * @param config Konfiguracja sektora pamięci sterująca wczytywaniem i dopuszczonymi źródłami.
 * @param target Ścieżka, której dotknięcie wyzwala wczytanie plików zagnieżdżonych.
 * @param known Ścieżki już wczytane, pomijane w tym przebiegu.
 * @param fs Warstwa dostępu do systemu plików; domyślnie implementacja oparta na module `node:fs`.
 * @returns Lista wczytanych plików instrukcji w kolejności scalania.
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

/**
 * Buduje znacznik poprzedzający treść wczytanego pliku zagnieżdżonego.
 *
 * @param path Ścieżka wczytanego pliku.
 * @returns Wiersz znacznika zakończony znakiem nowego wiersza.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
