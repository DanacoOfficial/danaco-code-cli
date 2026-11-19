// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Sortowanie wpisów wyszukiwania plików oraz widoki factored, tree, group i sizes (agregacja
// rozmiarów według katalogów z wierszem sumy).

import { dirname, extname, relative } from "node:path";
import type { GlobEntry } from "./glob.ts";

/**
 * Sortuje wpisy: mtime malejąco (domyślnie), nazwa rosnąco, rozmiar malejąco; `order` nadpisuje.
 */
function sortEntries(entries: GlobEntry[], key: string, order: string): GlobEntry[] {
  const direction = (order !== "" ? order : key === "name" ? "asc" : "desc") === "desc" ? -1 : 1;
  const compare = (a: GlobEntry, b: GlobEntry): number => {
    if (key === "name") return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
    const primary = key === "size" ? a.size - b.size : a.mtime - b.mtime;
    return primary !== 0 ? primary : a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  };
  return [...entries].sort((a, b) => direction * compare(a, b));
}

/** Wspólny prefiks katalogu i ścieżki względne (styl `factored`). */
function factorPaths(paths: string[]): [string, string[]] {
  if (paths.length === 0) return ["", []];
  let prefix = paths.length > 1 ? paths.map((p) => p.split("/")).reduce((common, parts) => {
    let index = 0;
    while (index < common.length && index < parts.length && common[index] === parts[index]) index++;
    return common.slice(0, index);
  }).join("/") : dirname(paths[0]!);
  prefix = prefix.replace(/\/+$/, "");
  return [prefix, paths.map((p) => relative(prefix !== "" ? prefix : "/", p))];
}

/** Drzewo z wcięciami i licznikami plików w katalogach. */
function treeLines(paths: string[], root: string, withCounts = true): string[] {
  const counts = new Map<string, number>();
  // Mapy bez prototypu: człon ścieżki typu __proto__/constructor jest zwykłym kluczem i nie
  // modyfikuje prototypu (ochrona przed prototype pollution).
  const structure: Record<string, unknown> = Object.create(null);
  for (const path of paths) {
    const parts = relative(root, path).split("/");
    let node = structure;
    parts.forEach((part, index) => {
      node = (node[part] ??= Object.create(null)) as Record<string, unknown>;
      const key = parts.slice(0, index + 1).join("/");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
  }
  const lines: string[] = [];
  const walk = (node: Record<string, unknown>, prefix: string, depth: number): void => {
    const names = Object.keys(node).sort((a, b) => {
      const dirA = Object.keys(node[a] as object).length > 0 ? 0 : 1;
      const dirB = Object.keys(node[b] as object).length > 0 ? 0 : 1;
      return dirA - dirB || (a < b ? -1 : a > b ? 1 : 0);
    });
    for (const name of names) {
      const key = prefix !== "" ? prefix + "/" + name : name;
      const child = node[name] as Record<string, unknown>;
      const isDir = Object.keys(child).length > 0;
      let label = name + (isDir ? "/" : "");
      if (isDir && withCounts) label += "\t" + counts.get(key);
      lines.push("  ".repeat(depth) + label);
      if (isDir) walk(child, key, depth + 1);
    }
  };
  walk(structure, "", 0);
  return lines;
}

/** Liczniki plików wg katalogu (do `depth` członów) albo rozszerzenia, malejąco. */
function groupCounts(paths: string[], root: string, mode: string, depth = 1): [string, number][] {
  const counter = new Map<string, number>();
  for (const path of paths) {
    const rel = relative(root, path);
    const key = mode === "ext" ? extname(rel).toLowerCase() || "(none)" : rel.split("/").slice(0, -1).slice(0, Math.max(depth, 1)).join("/") || ".";
    counter.set(key, (counter.get(key) ?? 0) + 1);
  }
  return [...counter.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** Rozmiar czytelny: bajty albo kB, MB, GB, TB (podstawa 1024) z jednym miejscem po przecinku. */
function globSizeText(size: number): string {
  if (size < 1024) return size + " B";
  let value = size;
  for (const unit of ["kB", "MB", "GB", "TB"]) {
    value /= 1024;
    if (value < 1024 || unit === "TB") return value.toFixed(1) + " " + unit;
  }
  return size + " B";
}

/** Wiersz widoku sizes: klucz katalogu, suma rozmiarów i liczba plików. */
interface SizeRow {
  key: string;
  size: number;
  files: number;
}

/** Agregacja plików wg katalogów do `depth` członów; pliki w korzeniu tworzą wiersz `.`. */
function globSizeGroups(entries: GlobEntry[], root: string, depth = 1): [SizeRow[], number, number] {
  const totals = new Map<string, [number, number]>();
  let totalSize = 0;
  for (const entry of entries) {
    const parts = relative(root, entry.path).split("/").slice(0, -1);
    const keys: string[] = [];
    for (let level = 1; level <= Math.min(parts.length, Math.max(depth, 1)); level++) keys.push(parts.slice(0, level).join("/"));
    for (const key of keys.length > 0 ? keys : ["."]) {
      const cell = totals.get(key) ?? [0, 0];
      cell[0] += entry.size;
      cell[1] += 1;
      totals.set(key, cell);
    }
    totalSize += entry.size;
  }
  const rows = [...totals.entries()].map(([key, [size, files]]): SizeRow => ({ key, size, files }));
  rows.sort((a, b) => b.size - a.size || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return [rows, totalSize, entries.length];
}

/** Wiersz sumy widoku sizes. */
function globSizeTotalLine(totalSize: number, totalFiles: number): string {
  return "total: " + globSizeText(totalSize) + " in " + totalFiles + " files";
}

export { factorPaths, globSizeGroups, globSizeText, globSizeTotalLine, groupCounts, sortEntries, treeLines };
export type { SizeRow };
