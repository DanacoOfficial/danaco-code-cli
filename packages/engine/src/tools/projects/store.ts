// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/projects/store.ts
// Responsibility:   Magazyn projektów użytkownika na dysku: metadane (ikona, kolor, rutyny), dokumenty, kontekst projektu, pamięć projektu, skrzynka przesłanych treści i kosz.
// Dependencies:     moduł tool; biblioteka standardowa (node:fs, node:path, node:crypto).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { ToolError } from "../tool.ts";

const PROJECT_FILE = "project.json";
const CONTEXT_FILE = "context.md";
const DOCUMENTS = "documents";
const MEMORY = "memory";
const INBOX = "inbox";
const TRASH = ".trash";
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

/** Rutyna projektu: wyrażenie cron (5 pól) i polecenie dla modelu. */
interface ProjectRoutine {
  id: string;
  cron: string;
  prompt: string;
  enabled: boolean;
}

/** Metadane projektu. */
interface ProjectMeta {
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  routines: ProjectRoutine[];
  createdAt: number;
  updatedAt: number;
}

/** Wpis pamięci projektu. */
interface ProjectMemory {
  id: string;
  text: string;
  at: number;
}

/** Trafienie wyszukiwania. */
interface SearchHit {
  project: string;
  file: string;
  line: number;
  text: string;
}

/** Zamienia nazwę na identyfikator katalogu: małe litery ASCII, cyfry i łączniki. */
function slugOf(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/ł/g, "l")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

/** Sprawdza wyrażenie cron: pięć pól z cyframi, `*`, `/`, `-` i `,`. */
function validCron(expression: string): boolean {
  const fields = expression.trim().split(/\s+/);
  return fields.length === 5 && fields.every((field) => /^(\*|\d+(-\d+)?)(\/\d+)?(,(\*|\d+(-\d+)?)(\/\d+)?)*$/.test(field));
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + "." + randomBytes(4).toString("hex") + ".tmp";
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

/** Magazyn projektów pod wskazanym katalogiem głównym. */
class ProjectStore {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  #dir(slug: string): string {
    if (!SLUG.test(slug)) throw new ToolError("invalid_argument", "Project id must match [a-z0-9][a-z0-9-]{0,62}: " + slug + ".");
    return join(this.root, slug);
  }

  /** Rozwiązuje projekt po identyfikatorze albo nazwie. */
  resolve(project: string): string {
    const direct = SLUG.test(project) && existsSync(join(this.root, project, PROJECT_FILE)) ? project : undefined;
    if (direct !== undefined) return direct;
    const wanted = project.trim().toLowerCase();
    const found = this.list().find((meta) => meta.name.toLowerCase() === wanted || meta.slug === slugOf(project));
    if (found === undefined) throw new ToolError("not_found", "No project " + project + ".", "List the projects with Projects action list.");
    return found.slug;
  }

  list(): ProjectMeta[] {
    if (!existsSync(this.root)) return [];
    return readdirSync(this.root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== TRASH && existsSync(join(this.root, entry.name, PROJECT_FILE)))
      .map((entry) => this.meta(entry.name))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  meta(slug: string): ProjectMeta {
    const path = join(this.#dir(slug), PROJECT_FILE);
    if (!existsSync(path)) throw new ToolError("not_found", "No project " + slug + ".");
    return JSON.parse(readFileSync(path, "utf8")) as ProjectMeta;
  }

  saveMeta(meta: ProjectMeta): void {
    writeAtomic(join(this.#dir(meta.slug), PROJECT_FILE), JSON.stringify(meta, null, 2) + "\n");
  }

  create(name: string, fields: { description: string; icon: string; color: string }, now: number): ProjectMeta {
    const slug = slugOf(name);
    if (slug === "") throw new ToolError("invalid_argument", "Project name must contain letters or digits.");
    if (existsSync(join(this.#dir(slug), PROJECT_FILE))) throw new ToolError("exists", "Project " + slug + " already exists.");
    const meta: ProjectMeta = { slug, name, ...fields, routines: [], createdAt: now, updatedAt: now };
    for (const part of [DOCUMENTS, MEMORY, INBOX]) mkdirSync(join(this.#dir(slug), part), { recursive: true });
    this.saveMeta(meta);
    return meta;
  }

  /** Przenosi projekt do kosza katalogu głównego; zwraca ścieżkę w koszu. */
  trash(slug: string, now: number): string {
    const source = this.#dir(slug);
    if (!existsSync(source)) throw new ToolError("not_found", "No project " + slug + ".");
    const target = join(this.root, TRASH, slug + "-" + String(now));
    mkdirSync(dirname(target), { recursive: true });
    renameSync(source, target);
    return target;
  }

  /** Ścieżka dokumentu w katalogu dokumentów projektu; wyjście poza katalog jest błędem. */
  documentPath(slug: string, path: string): string {
    const base = join(this.#dir(slug), DOCUMENTS);
    const target = resolve(base, path);
    const inside = relative(base, target);
    if (path.trim() === "" || inside === "" || inside.startsWith("..") || inside.split(sep).includes("..")) throw new ToolError("invalid_argument", "Document path must stay inside the project documents: " + path + ".");
    return target;
  }

  readDocument(slug: string, path: string): string {
    const target = this.documentPath(slug, path);
    if (!existsSync(target) || !statSync(target).isFile()) throw new ToolError("not_found", "No document " + path + " in project " + slug + ".");
    if (statSync(target).size > MAX_DOCUMENT_BYTES) throw new ToolError("too_large", "Document exceeds " + String(MAX_DOCUMENT_BYTES) + " bytes.");
    return readFileSync(target, "utf8");
  }

  writeDocument(slug: string, path: string, content: string): string {
    if (Buffer.byteLength(content) > MAX_DOCUMENT_BYTES) throw new ToolError("too_large", "Document exceeds " + String(MAX_DOCUMENT_BYTES) + " bytes.");
    const target = this.documentPath(slug, path);
    writeAtomic(target, content);
    return target;
  }

  deleteDocument(slug: string, path: string): void {
    const target = this.documentPath(slug, path);
    if (!existsSync(target)) throw new ToolError("not_found", "No document " + path + " in project " + slug + ".");
    rmSync(target, { force: true });
  }

  documents(slug: string): string[] {
    const base = join(this.#dir(slug), DOCUMENTS);
    if (!existsSync(base)) return [];
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) files.push(relative(base, full).split(sep).join("/"));
      }
    };
    walk(base);
    return files.sort();
  }

  context(slug: string): string {
    const path = join(this.#dir(slug), CONTEXT_FILE);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  }

  setContext(slug: string, text: string): string {
    const path = join(this.#dir(slug), CONTEXT_FILE);
    writeAtomic(path, text);
    return path;
  }

  memories(slug: string): ProjectMemory[] {
    const dir = join(this.#dir(slug), MEMORY);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as ProjectMemory)
      .sort((left, right) => left.at - right.at);
  }

  addMemory(slug: string, text: string, now: number): ProjectMemory {
    const entry: ProjectMemory = { id: "mem-" + String(now) + "-" + randomBytes(3).toString("hex"), text, at: now };
    writeAtomic(join(this.#dir(slug), MEMORY, entry.id + ".json"), JSON.stringify(entry) + "\n");
    return entry;
  }

  deleteMemory(slug: string, id: string): void {
    if (!/^mem-[0-9a-f-]+$/.test(id)) throw new ToolError("invalid_argument", "Unknown memory id " + id + ".");
    const path = join(this.#dir(slug), MEMORY, id + ".json");
    if (!existsSync(path)) throw new ToolError("not_found", "No memory entry " + id + " in project " + slug + ".");
    rmSync(path);
  }

  /** Zapisuje przesłaną treść w skrzynce projektu; zwraca ścieżkę pliku. */
  deliver(slug: string, title: string, content: string, now: number): string {
    const name = new Date(now).toISOString().replace(/[:.]/g, "-") + "-" + (slugOf(title) || "item") + ".md";
    const path = join(this.#dir(slug), INBOX, name);
    writeAtomic(path, "# " + title + "\n\n" + content + (content.endsWith("\n") ? "" : "\n"));
    return path;
  }

  inbox(slug: string): string[] {
    const dir = join(this.#dir(slug), INBOX);
    return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".md")).sort() : [];
  }

  /** Wyszukuje słowa (wszystkie, bez rozróżniania wielkości liter) w dokumentach, kontekście, skrzynce i pamięci. */
  search(query: string, only?: string, limit = 50): SearchHit[] {
    const words = query.toLowerCase().split(/\s+/).filter((word) => word !== "");
    if (words.length === 0) throw new ToolError("invalid_argument", "query is required.");
    const hits: SearchHit[] = [];
    const scan = (project: string, file: string, text: string): void => {
      text.split("\n").forEach((line, index) => {
        const lower = line.toLowerCase();
        if (hits.length < limit && words.every((word) => lower.includes(word))) hits.push({ project, file, line: index + 1, text: line.trim().slice(0, 300) });
      });
    };
    for (const meta of only === undefined ? this.list() : [this.meta(only)]) {
      scan(meta.slug, CONTEXT_FILE, this.context(meta.slug));
      for (const file of this.documents(meta.slug)) {
        const path = this.documentPath(meta.slug, file);
        if (statSync(path).size <= MAX_DOCUMENT_BYTES) scan(meta.slug, DOCUMENTS + "/" + file, readFileSync(path, "utf8"));
      }
      for (const file of this.inbox(meta.slug)) scan(meta.slug, INBOX + "/" + file, readFileSync(join(this.#dir(meta.slug), INBOX, file), "utf8"));
      for (const memory of this.memories(meta.slug)) scan(meta.slug, MEMORY + "/" + memory.id, memory.text);
      if (hits.length >= limit) break;
    }
    return hits;
  }
}

export { MAX_DOCUMENT_BYTES, ProjectStore, slugOf, validCron };
export type { ProjectMemory, ProjectMeta, ProjectRoutine, SearchHit };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
