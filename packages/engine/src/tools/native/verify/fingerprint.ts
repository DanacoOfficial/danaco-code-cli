// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/fingerprint.ts
// Responsibility:   Moduł fingerprint.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — odcisk stanu kodu projektu.
 *
 * Moduł wyznacza odcisk stanu kodu w katalogu projektu, niezależny od rewizji i indeksu systemu
 * kontroli wersji: w repozytorium korzysta z indeksu i wykazu zmian, a poza repozytorium czyta
 * pliki z pominięciem katalogów zależności i artefaktów budowy. Odcisk zapisuje wykaz plików,
 * pozwala wyznaczyć różnicę między dwoma odciskami oraz udostępnia pamięć podręczną odcisków
 * jednego wywołania.
 *
 * Zależności: moduły skrótów kryptograficznych, systemu plików i ścieżek środowiska wykonawczego,
 * warstwa rdzenia narzędzi oraz moduł wspólny programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ToolContext } from "../core/index.ts";
import { AREA, fullOutput, readJson, readPolicy } from "./common.ts";

const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", "target", ".cache", "coverage", ".pytest_cache"]);
const WALK_MAX_FILES = 50_000;
const GIT_TIMEOUT_MS = 60_000;

/** Typ dotyczy: odcisk stanu kodu: skrót wykazu `ścieżka → skrót treści` niezależny od rewizji i indeksu git. */
interface Fingerprint {
  id: string;
  mode: "git" | "files";
  /** Katalog projektu, względem którego liczony jest zakres. */
  dir: string;
  root: string;
  scope: string[];
  files: number;
  /** Plik wykazu w katalogu sesji albo `null`, gdy wykaz przekracza limit Operatora. */
  manifest: string | null;
}

/** Typ dotyczy: spis plików zakresu: katalog główny, ścieżki zakresu oraz skróty treści plików. */
interface Manifest {
  root: string;
  scope: string[];
  files: Record<string, string>;
}

/** Różnica odcisków stanu projektu: znacznik, czy różnica jest znana, oraz lista zmienionych plików. */
interface FingerprintDelta {
  known: boolean;
  changed: string[];
}

/** Skrót treści zgodny ze skrótem obiektu blob w git (SHA-1), więc rewizja nie zmienia odcisku. */
function blobHash(data: Uint8Array): string {
  return createHash("sha1").update("blob " + String(data.length) + "\0").update(data).digest("hex");
}

function fileHash(path: string): string | null {
  try {
    if (!statSync(path).isFile()) return null;
    return blobHash(readFileSync(path));
  } catch {
    return null;
  }
}

function insideSession(context: ToolContext, path: string): boolean {
  return path === context.session.dir || path.startsWith(context.session.dir + sep);
}

/** Odczytuje wykaz `git ls-files -s -z` na mapę ścieżka pliku na skrót obiektu treści. */
function parseIndex(text: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of text.split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const hash = entry.slice(0, tab).split(" ")[1];
    if (hash !== undefined) files.set(entry.slice(tab + 1), hash);
  }
  return files;
}

/** Funkcja dotyczy: ścieżki wskazane przez `git status --porcelain -z`, razem ze ścieżkami źródłowymi przeniesień. */
function parseStatus(text: string): string[] {
  const paths: string[] = [];
  const entries = text.split("\0");
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] ?? "";
    if (entry.length < 4) continue;
    paths.push(entry.slice(3));
    if (/[RC]/.test(entry.slice(0, 2))) {
      const source = entries[index + 1];
      if (source !== undefined && source !== "") paths.push(source);
      index += 1;
    }
  }
  return paths;
}

async function gitFiles(context: ToolContext, dir: string, scope: readonly string[]): Promise<{ root: string; files: Map<string, string> } | null> {
  const run = (argv: string[]) => context.spawn({ argv, cwd: dir, timeoutMs: GIT_TIMEOUT_MS, env: { LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" } });
  let outcomes;
  try {
    outcomes = await Promise.all([
      run(["git", "rev-parse", "--show-toplevel"]),
      run(["git", "ls-files", "-s", "-z", "--full-name", "--", ...scope]),
      run(["git", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...scope]),
    ]);
  } catch {
    return null;
  }
  const [top, index, status] = outcomes;
  if (top.exitCode !== 0 || index.exitCode !== 0 || status.exitCode !== 0) return null;
  const root = top.stdout.trim();
  const files = parseIndex(fullOutput(index));
  for (const path of parseStatus(fullOutput(status))) {
    const hash = fileHash(join(root, path));
    if (hash === null) files.delete(path);
    else files.set(path, hash);
  }
  for (const path of [...files.keys()]) if (insideSession(context, join(root, path))) files.delete(path);
  return { root, files };
}

function walk(context: ToolContext, root: string, start: string, files: Map<string, string>): void {
  const pending = [start];
  while (pending.length > 0 && files.size < WALK_MAX_FILES) {
    const current = pending.pop() as string;
    if (insideSession(context, current)) continue;
    let stat;
    try {
      stat = statSync(current);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(current).sort().reverse()) if (!SKIPPED_DIRECTORIES.has(name)) pending.push(join(current, name));
    } else {
      const hash = fileHash(current);
      if (hash !== null) files.set(relative(root, current).split(sep).join("/"), hash);
    }
  }
}

function digest(files: Map<string, string>): string {
  const hash = createHash("sha256");
  for (const path of [...files.keys()].sort()) hash.update(path + "\0" + String(files.get(path)) + "\n");
  return hash.digest("hex").slice(0, 16);
}

function manifestPath(context: ToolContext, id: string): string {
  return context.session.path(AREA, "fingerprints", id + ".json");
}

/**
 * Wyznacza odcisk kodu w katalogu projektu, opcjonalnie zawężony do ścieżek. W repozytorium git
 * korzysta z indeksu i wykazu zmian (dwa procesy), poza nim czyta pliki z pominięciem katalogów zależności.
 */
async function codeFingerprint(context: ToolContext, dir: string, paths: readonly string[] = []): Promise<Fingerprint> {
  const scope = paths.length === 0 ? ["."] : paths.map((path) => relative(dir, context.guard.check("read", isAbsolute(path) ? path : resolve(dir, path), dir)) || ".");
  const git = await gitFiles(context, dir, scope);
  let root = dir;
  let files = new Map<string, string>();
  if (git !== null) ({ root, files } = git);
  else for (const item of scope) walk(context, dir, resolve(dir, item), files);
  const id = digest(files);
  const stored = files.size <= readPolicy(context.env).manifestMaxFiles;
  if (stored && !existsSync(manifestPath(context, id))) {
    const manifest: Manifest = { root, scope: [...scope], files: Object.fromEntries(files) };
    context.session.write(AREA + "/fingerprints/" + id + ".json", JSON.stringify(manifest));
  }
  return { id, mode: git === null ? "files" : "git", dir, root, scope: [...scope], files: files.size, manifest: stored ? manifestPath(context, id) : null };
}

/** Pliki różniące dwa odciski; `known` jest fałszem, gdy brakuje wykazu któregoś z nich. */
function fingerprintDelta(context: ToolContext, beforeId: string, afterId: string): FingerprintDelta {
  if (beforeId === afterId) return { known: true, changed: [] };
  const before = readJson<Manifest>(manifestPath(context, beforeId));
  const after = readJson<Manifest>(manifestPath(context, afterId));
  if (before === null || after === null) return { known: false, changed: [] };
  const changed: string[] = [];
  for (const path of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) if (before.files[path] !== after.files[path]) changed.push(path);
  return { known: true, changed: changed.sort() };
}

/** Uporządkowany wykaz plików objętych odciskiem albo wartość null, gdy wykaz odcisku nie został zapisany. */
function manifestFiles(context: ToolContext, fingerprint: Fingerprint): string[] | null {
  const manifest = readJson<Manifest>(manifestPath(context, fingerprint.id));
  return manifest === null ? null : Object.keys(manifest.files).sort();
}

/** Pamięć odcisków jednego wywołania: ten sam zakres liczony jest raz. */
class FingerprintCache {
  readonly #context: ToolContext;
  readonly #known = new Map<string, Promise<Fingerprint>>();

  constructor(context: ToolContext) {
    this.#context = context;
  }

  get(dir: string, paths: readonly string[] = []): Promise<Fingerprint> {
    const key = dir + "\0" + paths.join("\0");
    let pending = this.#known.get(key);
    if (pending === undefined) {
      pending = codeFingerprint(this.#context, dir, paths);
      this.#known.set(key, pending);
    }
    return pending;
  }
}

export { blobHash, codeFingerprint, fingerprintDelta, manifestFiles, parseIndex, parseStatus, FingerprintCache };
export type { Fingerprint, FingerprintDelta, Manifest };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
