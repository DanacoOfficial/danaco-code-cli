// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { copyFileSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { ToolError } from "../core/index.ts";
import { shortHash } from "./output.ts";

interface FileEntry {
  path: string;
  bytes: number;
  /** Znacznik treści: rozmiar i skrót. */
  mark: string;
}

/** Pliki zwykłe katalogu rekurencyjnie, bez dowiązań; limit liczby obejmuje wyłącznie pliki przyjęte przez `accept`. */
function walkFiles(root: string, limit: number, accept: (path: string) => boolean = () => true): string[] {
  const found: string[] = [];
  const pending = [""];
  while (pending.length > 0) {
    const relative = pending.pop() ?? "";
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const path = relative === "" ? entry.name : relative + "/" + entry.name;
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() && accept(path)) found.push(path);
    }
    if (found.length > limit) throw new ToolError("too_many_files", "Katalog " + root + " ma ponad " + limit + " plików.", "Zawęź zakres polami include i exclude.");
  }
  return found.sort();
}

function describeFile(root: string, path: string): FileEntry {
  const content = readFileSync(join(root, path));
  return { path, bytes: content.byteLength, mark: content.byteLength + ":" + shortHash(content) };
}

function matchesAny(patterns: readonly string[], path: string): boolean {
  return patterns.some((pattern) => new Bun.Glob(pattern).match(path));
}

/** Wzorce glob katalogu `.git` i pliku `.gitignore` katalogu głównego; negacje i komentarze są pomijane. */
function gitignorePatterns(root: string): string[] {
  const patterns = [".git/**", "**/.git/**"];
  let text: string;
  try {
    text = readFileSync(join(root, ".gitignore"), "utf8");
  } catch {
    return patterns;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/\/$/, "");
    if (line === "" || line.startsWith("#") || line.startsWith("!")) continue;
    const anchored = line.startsWith("/") ? line.slice(1) : "**/" + line;
    patterns.push(anchored, anchored + "/**");
    if (!line.startsWith("/")) patterns.push(line, line + "/**");
  }
  return patterns;
}

interface Selection {
  include: readonly string[];
  exclude: readonly string[];
}

function selectFiles(paths: readonly string[], selection: Selection): string[] {
  return paths.filter((path) => (selection.include.length === 0 || matchesAny(selection.include, path)) && !matchesAny(selection.exclude, path));
}

function placeFile(source: string, target: string): void {
  mkdirSync(dirname(target), { recursive: true });
  try {
    linkSync(source, target);
  } catch {
    copyFileSync(source, target);
  }
}

function moveFile(source: string, target: string): void {
  mkdirSync(dirname(target), { recursive: true });
  try {
    renameSync(source, target);
  } catch {
    copyFileSync(source, target);
  }
}

function fileExists(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export { walkFiles, describeFile, matchesAny, gitignorePatterns, selectFiles, placeFile, moveFile, fileExists };
export type { FileEntry, Selection };
