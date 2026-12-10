// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/artifacts/store.ts
// Responsibility:   Magazyn artefaktów na dysku: metadane i wersje treści, baza dokumentów z wersjonowaniem i zapytaniami, wątki komentarzy oraz kontekst widżetów.
// Dependencies:     moduł tool; biblioteka standardowa (node:fs, node:path, node:crypto).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ToolError } from "../tool.ts";

const META_FILE = "artifact.json";
const COMMENTS_FILE = "comments.json";
const WIDGETS_FILE = "widgets.json";
const MAX_CONTENT_BYTES = 5 * 1024 * 1024;
const MAX_DOC_BYTES = 1024 * 1024;
const MAX_BATCH = 100;
const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 50;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/** Rodzaje treści artefaktu według rozszerzenia pliku. */
const ARTIFACT_TYPES: Readonly<Record<string, string>> = {
  html: "text/html",
  md: "text/markdown",
  svg: "image/svg+xml",
  json: "application/json",
  csv: "text/csv",
  txt: "text/plain",
  mmd: "text/vnd.mermaid",
};

/** Poziom dostępu wywołania do bazy artefaktu. */
type AccessLevel = "view" | "interact" | "admin";

interface ArtifactMeta {
  id: string;
  url: string;
  title: string;
  description: string;
  icon: string;
  favicon: string;
  type: string;
  version: number;
  pinned: boolean;
  watched: boolean;
  contract: string;
  capabilities: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

interface DbDocument {
  id: string;
  collection: string;
  version: number;
  data: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

interface DbWrite {
  op: "set" | "update" | "delete";
  collection: string;
  doc_id: string;
  data?: Record<string, unknown>;
  version?: number;
}

type Where = [string, string, unknown];
interface DbQuery {
  where?: unknown[][];
  order_by?: { field: string; direction?: "asc" | "desc" };
  limit?: number;
  cursor?: string;
}

interface CommentMessage {
  id: string;
  seq: number;
  author: string;
  text: string;
  at: number;
}

interface CommentThread {
  id: string;
  anchor: string;
  status: "open" | "resolved";
  messages: CommentMessage[];
}

interface CommentsState {
  seq: number;
  threads: CommentThread[];
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + "." + randomBytes(4).toString("hex") + ".tmp";
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function checkName(value: string, label: string): string {
  if (!NAME.test(value)) throw new ToolError("invalid_argument", label + " must match [A-Za-z0-9][A-Za-z0-9_.-]{0,63}: " + value + ".");
  return value;
}

/** Wartość pola po ścieżce kropkowej. */
function fieldOf(data: unknown, path: string): unknown {
  let current: unknown = data;
  for (const part of path.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function compare(left: unknown, right: unknown): number {
  if (typeof left === "number" && typeof right === "number") return left - right;
  return String(left).localeCompare(String(right));
}

function condition(doc: DbDocument, clause: unknown[]): boolean {
  const [field, op, expected] = clause as [string, string, unknown];
  if (typeof field !== "string" || typeof op !== "string") throw new ToolError("invalid_argument", "where clauses are [field, op, value].");
  const value = field === "id" ? doc.id : fieldOf(doc.data, field);
  switch (op) {
    case "==":
      return JSON.stringify(value) === JSON.stringify(expected);
    case "!=":
      return JSON.stringify(value) !== JSON.stringify(expected);
    case "<":
      return value !== undefined && compare(value, expected) < 0;
    case "<=":
      return value !== undefined && compare(value, expected) <= 0;
    case ">":
      return value !== undefined && compare(value, expected) > 0;
    case ">=":
      return value !== undefined && compare(value, expected) >= 0;
    case "in":
      return Array.isArray(expected) && expected.some((item) => JSON.stringify(item) === JSON.stringify(value));
    case "contains":
      return Array.isArray(value) ? value.some((item) => JSON.stringify(item) === JSON.stringify(expected)) : typeof value === "string" && typeof expected === "string" && value.includes(expected);
    case "exists":
      return (value !== undefined) === (expected !== false);
    default:
      throw new ToolError("invalid_argument", "Unknown where operator " + op + "; use ==, !=, <, <=, >, >=, in, contains or exists.");
  }
}

/** Magazyn artefaktów pod katalogiem głównym. */
class ArtifactStore {
  readonly root: string;
  readonly #now: () => number;

  constructor(root: string, now: () => number = Date.now) {
    this.root = root;
    this.#now = now;
  }

  #dir(id: string): string {
    return join(this.root, checkName(id, "Artifact id"));
  }

  /** Katalog danych artefaktu (treść, baza, zasoby). */
  dirOf(id: string): string {
    return this.#dir(id);
  }

  list(): ArtifactMeta[] {
    if (!existsSync(this.root)) return [];
    return readdirSync(this.root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(this.root, entry.name, META_FILE)))
      .map((entry) => readJson<ArtifactMeta>(join(this.root, entry.name, META_FILE), undefined as never))
      .sort((left, right) => Number(right.pinned) - Number(left.pinned) || right.updatedAt - left.updatedAt);
  }

  /** Rozwiązuje adres `artifact://<id>`, identyfikator albo tytuł. */
  resolve(ref: string): ArtifactMeta {
    const text = ref.trim();
    const id = text.startsWith("artifact://") ? text.slice("artifact://".length) : text;
    const all = this.list();
    const found = all.find((meta) => meta.id === id) ?? all.find((meta) => meta.title.toLowerCase() === text.toLowerCase());
    if (found === undefined) throw new ToolError("not_found", "No artifact " + ref + ".", "List the artifacts with Artifact action list.");
    return found;
  }

  #save(meta: ArtifactMeta): void {
    writeAtomic(join(this.#dir(meta.id), META_FILE), JSON.stringify(meta, null, 2) + "\n");
  }

  #contentPath(meta: ArtifactMeta, version = meta.version): string {
    return join(this.#dir(meta.id), "content", "v" + String(version) + "." + meta.type);
  }

  /** Publikuje nowy artefakt albo nową wersję istniejącego; `force` pozwala dodać wersję do artefaktu o tym samym tytule. */
  publish(input: { title: string; description: string; icon: string; favicon: string; type: string; text: string; ref?: string; force?: boolean; pin?: boolean; contract?: string; capabilities?: Record<string, unknown> }): { meta: ArtifactMeta; created: boolean } {
    if (!(input.type in ARTIFACT_TYPES)) throw new ToolError("invalid_argument", "Unsupported artifact type " + input.type + "; supported: " + Object.keys(ARTIFACT_TYPES).join(", ") + ".");
    if (Buffer.byteLength(input.text) > MAX_CONTENT_BYTES) throw new ToolError("too_large", "Artifact content exceeds " + String(MAX_CONTENT_BYTES) + " bytes.");
    const now = this.#now();
    const same = input.ref === undefined ? this.list().find((meta) => meta.title.toLowerCase() === input.title.toLowerCase()) : this.resolve(input.ref);
    if (same !== undefined && input.ref === undefined && input.force !== true) throw new ToolError("exists", "An artifact titled " + input.title + " already exists (" + same.url + ").", "Pass url to publish a new version, or force=true.");
    const meta: ArtifactMeta = same === undefined
      ? { id: "art-" + randomBytes(4).toString("hex"), url: "", title: input.title, description: input.description, icon: input.icon, favicon: input.favicon, type: input.type, version: 0, pinned: input.pin === true, watched: false, contract: input.contract ?? "latest", capabilities: input.capabilities ?? {}, createdAt: now, updatedAt: now }
      : { ...same, ...(input.title === "" ? {} : { title: input.title }), ...(input.description === "" ? {} : { description: input.description }), ...(input.icon === "" ? {} : { icon: input.icon }), ...(input.favicon === "" ? {} : { favicon: input.favicon }), type: input.type, ...(input.pin === undefined ? {} : { pinned: input.pin }), ...(input.contract === undefined ? {} : { contract: input.contract }), ...(input.capabilities === undefined ? {} : { capabilities: input.capabilities }), updatedAt: now };
    meta.url = "artifact://" + meta.id;
    meta.version += 1;
    writeAtomic(this.#contentPath(meta), input.text);
    this.#save(meta);
    return { meta, created: same === undefined };
  }

  content(ref: string, version?: number): { meta: ArtifactMeta; text: string } {
    const meta = this.resolve(ref);
    const path = this.#contentPath(meta, version);
    if (!existsSync(path)) throw new ToolError("not_found", "Artifact " + meta.id + " has no version " + String(version ?? meta.version) + ".");
    return { meta, text: readFileSync(path, "utf8") };
  }

  /** Stosuje zamiany tekstu (każdy `old_str` dokładnie raz) i zapisuje nową wersję. */
  edit(ref: string, edits: ReadonlyArray<{ old_str: string; new_str: string }>): ArtifactMeta {
    const { meta, text } = this.content(ref);
    let next = text;
    edits.forEach((edit, index) => {
      if (edit.old_str === "") throw new ToolError("invalid_argument", "edits[" + String(index) + "].old_str must not be empty.");
      const parts = next.split(edit.old_str);
      if (parts.length === 1) throw new ToolError("not_found", "edits[" + String(index) + "].old_str was not found in the artifact.");
      if (parts.length > 2) throw new ToolError("ambiguous", "edits[" + String(index) + "].old_str occurs " + String(parts.length - 1) + " times; make it unique.");
      next = parts.join(edit.new_str);
    });
    return this.publish({ title: "", description: "", icon: "", favicon: "", type: meta.type, text: next, ref: meta.id }).meta;
  }

  update(ref: string, change: Partial<Pick<ArtifactMeta, "pinned" | "watched">>): ArtifactMeta {
    const meta = { ...this.resolve(ref), ...change, updatedAt: this.#now() };
    this.#save(meta);
    return meta;
  }

  // ---- baza dokumentów

  #docPath(id: string, collection: string, docId: string): string {
    return join(this.#dir(id), "db", checkName(collection, "collection"), checkName(docId, "doc_id") + ".json");
  }

  getDoc(id: string, collection: string, docId: string): DbDocument | undefined {
    return readJson<DbDocument | undefined>(this.#docPath(id, collection, docId), undefined);
  }

  collections(id: string): string[] {
    const dir = join(this.#dir(id), "db");
    return existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort() : [];
  }

  docs(id: string, collection: string): DbDocument[] {
    const dir = join(this.#dir(id), "db", checkName(collection, "collection"));
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => readJson<DbDocument>(join(dir, name), undefined as never))
      .sort((left, right) => left.id.localeCompare(right.id));
  }

  /** Zapytanie: filtr `where` (koniunkcja), sortowanie, limit i kursor (przesunięcie). */
  query(id: string, collection: string, query: DbQuery = {}): { docs: DbDocument[]; next_cursor?: string } {
    let docs = this.docs(id, collection).filter((doc) => (query.where ?? []).every((clause) => condition(doc, clause)));
    if (query.order_by !== undefined) {
      const { field, direction } = query.order_by;
      const sign = direction === "desc" ? -1 : 1;
      docs = [...docs].sort((left, right) => sign * compare(field === "id" ? left.id : fieldOf(left.data, field), field === "id" ? right.id : fieldOf(right.data, field)));
    }
    const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(query.limit ?? DEFAULT_LIMIT)));
    const offset = query.cursor === undefined ? 0 : Number(/^o:(\d+)$/.exec(query.cursor)?.[1] ?? Number.NaN);
    if (!Number.isInteger(offset)) throw new ToolError("invalid_argument", "cursor is not valid: " + String(query.cursor) + ".");
    const page = docs.slice(offset, offset + limit);
    return { docs: page, ...(offset + limit < docs.length ? { next_cursor: "o:" + String(offset + limit) } : {}) };
  }

  /** Stosuje zapisy atomowo: wszystkie sprawdzenia przed pierwszym zapisem. */
  write(id: string, writes: readonly DbWrite[], level: AccessLevel): DbDocument[] {
    if (writes.length === 0) throw new ToolError("invalid_argument", "writes must not be empty.");
    if (writes.length > MAX_BATCH) throw new ToolError("invalid_argument", "A batch accepts at most " + String(MAX_BATCH) + " writes.");
    if (level === "view") throw new ToolError("forbidden", "as_level view cannot write.");
    const now = this.#now();
    const planned = new Map<string, DbDocument | null>();
    for (const write of writes) {
      if (level !== "admin" && write.collection.startsWith("_")) throw new ToolError("forbidden", "Collection " + write.collection + " needs as_level admin.");
      const key = write.collection + "/" + write.doc_id;
      const current = planned.has(key) ? planned.get(key) ?? undefined : this.getDoc(id, write.collection, write.doc_id);
      if (write.version !== undefined && (current?.version ?? 0) !== write.version) throw new ToolError("version_mismatch", "Document " + key + " is at version " + String(current?.version ?? 0) + ", not " + String(write.version) + ".", "Read the document again and apply the change to the current data.");
      if (write.op === "delete") {
        if (current === undefined) throw new ToolError("not_found", "Document " + key + " does not exist.");
        planned.set(key, null);
        continue;
      }
      if (write.data === undefined || typeof write.data !== "object" || Array.isArray(write.data)) throw new ToolError("invalid_argument", "Write " + key + " needs data (an object).");
      if (write.op === "update" && current === undefined) throw new ToolError("not_found", "Document " + key + " does not exist; use set to create it.");
      const data = write.op === "set" ? { ...write.data } : { ...(current?.data ?? {}), ...write.data };
      for (const [field, value] of Object.entries(data)) if (value === null && write.op === "update") delete data[field];
      if (Buffer.byteLength(JSON.stringify(data)) > MAX_DOC_BYTES) throw new ToolError("too_large", "Document " + key + " exceeds " + String(MAX_DOC_BYTES) + " bytes.");
      planned.set(key, { id: write.doc_id, collection: write.collection, version: (current?.version ?? 0) + 1, data, createdAt: current?.createdAt ?? now, updatedAt: now });
    }
    const result: DbDocument[] = [];
    for (const [key, doc] of planned) {
      const [collection, docId] = key.split("/") as [string, string];
      if (doc === null) rmSync(this.#docPath(id, collection, docId), { force: true });
      else {
        writeAtomic(this.#docPath(id, collection, docId), JSON.stringify(doc) + "\n");
        result.push(doc);
      }
    }
    return result;
  }

  // ---- komentarze

  comments(id: string): CommentsState {
    return readJson<CommentsState>(join(this.#dir(id), COMMENTS_FILE), { seq: 0, threads: [] });
  }

  #saveComments(id: string, state: CommentsState): void {
    writeAtomic(join(this.#dir(id), COMMENTS_FILE), JSON.stringify(state, null, 2) + "\n");
  }

  /** Dodaje komentarz: do wątku `threadId` albo jako nowy wątek. Wywołuje go host (widz) i narzędzie (agent). */
  addComment(id: string, input: { author: string; text: string; threadId?: string; anchor?: string }): { thread: CommentThread; message: CommentMessage; watched: boolean } {
    const state = this.comments(id);
    const text = input.text.trim();
    if (text === "") throw new ToolError("invalid_argument", "text is required.");
    const message: CommentMessage = { id: "c-" + String(state.seq + 1), seq: state.seq + 1, author: input.author, text, at: this.#now() };
    state.seq += 1;
    let thread = input.threadId === undefined ? undefined : state.threads.find((item) => item.id === input.threadId);
    if (input.threadId !== undefined && thread === undefined) throw new ToolError("not_found", "No thread " + input.threadId + ".");
    if (thread === undefined) {
      thread = { id: "th-" + String(state.threads.length + 1), anchor: input.anchor ?? "", status: "open", messages: [] };
      state.threads.push(thread);
    }
    thread.messages.push(message);
    if (thread.status === "resolved" && input.author !== "agent") thread.status = "open";
    this.#saveComments(id, state);
    return { thread, message, watched: this.resolve(id).watched };
  }

  resolveThread(id: string, threadId: string): CommentThread {
    const state = this.comments(id);
    const thread = state.threads.find((item) => item.id === threadId);
    if (thread === undefined) throw new ToolError("not_found", "No thread " + threadId + ".");
    thread.status = "resolved";
    this.#saveComments(id, state);
    return thread;
  }

  // ---- kontekst widżetów

  setWidgetContext(widget: string, context: Record<string, unknown>): void {
    const path = join(this.root, WIDGETS_FILE);
    const all = readJson<Record<string, { at: number; context: Record<string, unknown> }>>(path, {});
    all[widget] = { at: this.#now(), context };
    writeAtomic(path, JSON.stringify(all, null, 2) + "\n");
  }

  widgetContext(widget?: string): { widget: string; at: number; context: Record<string, unknown> } | undefined {
    const all = readJson<Record<string, { at: number; context: Record<string, unknown> }>>(join(this.root, WIDGETS_FILE), {});
    const entries = Object.entries(all);
    const picked = widget === undefined ? entries.sort((left, right) => right[1].at - left[1].at)[0] : entries.find(([name]) => name === widget);
    return picked === undefined ? undefined : { widget: picked[0], ...picked[1] };
  }
}

export { ARTIFACT_TYPES, ArtifactStore, MAX_CONTENT_BYTES, checkName };
export type { AccessLevel, ArtifactMeta, CommentMessage, CommentThread, DbDocument, DbQuery, DbWrite, Where };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
