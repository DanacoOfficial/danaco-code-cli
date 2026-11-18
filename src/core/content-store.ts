// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł magazynu treściowo-adresowanego.

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ContentHash, CoreConfig } from "./keys.ts";

// --- Kanoniczna serializacja i hash treści ---
interface HashedBlob {
  readonly hash: string;
  readonly algorithm: ContentHash;
  readonly text: string;
  readonly bytes: number;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (typeof inner !== "object" || inner === null || Array.isArray(inner)) return inner;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(inner as Record<string, unknown>).sort()) sorted[key] = (inner as Record<string, unknown>)[key];
    return sorted;
  });
}

function hashBlob(data: unknown, algorithm: ContentHash): HashedBlob {
  const text = canonicalJson(data);
  const hash = createHash("sha256").update(text, "utf8").digest("hex");
  return { hash, algorithm, text, bytes: Buffer.byteLength(text, "utf8") };
}

// --- Ujścia trwałe: pamięć i katalog na dysku ---
interface ContentSink {
  write(hash: string, text: string): Promise<void>;
  read(hash: string): Promise<string | undefined>;
  list(): Promise<readonly string[]>;
}

class MemoryContentSink implements ContentSink {
  readonly #blobs = new Map<string, string>();

  async write(hash: string, text: string): Promise<void> {
    this.#blobs.set(hash, text);
  }

  async read(hash: string): Promise<string | undefined> {
    return this.#blobs.get(hash);
  }

  async list(): Promise<readonly string[]> {
    return [...this.#blobs.keys()];
  }
}

class DirectoryContentSink implements ContentSink {
  readonly #directory: string;
  #ready: Promise<void> | undefined;
  #counter = 0;

  constructor(directory: string) {
    this.#directory = directory;
  }

  async #ensure(): Promise<void> {
    this.#ready ??= mkdir(this.#directory, { recursive: true }).then(() => undefined);
    await this.#ready;
  }

  async write(hash: string, text: string): Promise<void> {
    await this.#ensure();
    const target = join(this.#directory, `${hash}.json`);
    const temporary = join(this.#directory, `.${hash}.${process.pid}.${this.#counter++}.tmp`);
    await writeFile(temporary, text, "utf8");
    await rename(temporary, target);
  }

  async read(hash: string): Promise<string | undefined> {
    await this.#ensure();
    try {
      return await readFile(join(this.#directory, `${hash}.json`), "utf8");
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw failure;
    }
  }

  async list(): Promise<readonly string[]> {
    await this.#ensure();
    const names = await readdir(this.#directory);
    return names.filter((name) => name.endsWith(".json") && !name.startsWith(".")).map((name) => name.slice(0, -".json".length));
  }
}

// --- Magazyn blobów z deduplikacją ---
interface PutResult {
  readonly hash: string;
  readonly bytes: number;
  readonly deduplicated: boolean;
}

class ContentStore {
  readonly algorithm: ContentHash;
  readonly #sink: ContentSink | undefined;
  readonly #blobs = new Map<string, { data: unknown; bytes: number }>();
  #puts = 0;
  #deduplicated = 0;
  #pending: Promise<void> = Promise.resolve();

  constructor(algorithm: ContentHash, sink?: ContentSink) {
    this.algorithm = algorithm;
    this.#sink = sink;
  }

  get size(): number {
    return this.#blobs.size;
  }

  get totalBytes(): number {
    let sum = 0;
    for (const blob of this.#blobs.values()) sum += blob.bytes;
    return sum;
  }

  get dedupRatio(): number {
    return this.#puts === 0 ? 0 : this.#deduplicated / this.#puts;
  }

  put(data: unknown): PutResult {
    const hashed = hashBlob(data, this.algorithm);
    this.#puts++;
    if (this.#blobs.has(hashed.hash)) {
      this.#deduplicated++;
      return { hash: hashed.hash, bytes: hashed.bytes, deduplicated: true };
    }
    this.#blobs.set(hashed.hash, { data: JSON.parse(hashed.text) as unknown, bytes: hashed.bytes });
    if (this.#sink) {
      const sink = this.#sink;
      this.#pending = this.#pending.then(() => sink.write(hashed.hash, hashed.text));
    }
    return { hash: hashed.hash, bytes: hashed.bytes, deduplicated: false };
  }

  get(hash: string): unknown {
    return this.#blobs.get(hash)?.data;
  }

  has(hash: string): boolean {
    return this.#blobs.has(hash);
  }

  forget(hash: string): boolean {
    return this.#blobs.delete(hash);
  }

  flush(): Promise<void> {
    return this.#pending;
  }

  async load(): Promise<number> {
    if (!this.#sink) return 0;
    let loaded = 0;
    for (const hash of await this.#sink.list()) {
      if (this.#blobs.has(hash)) continue;
      const text = await this.#sink.read(hash);
      if (text === undefined) continue;
      this.#blobs.set(hash, { data: JSON.parse(text) as unknown, bytes: Buffer.byteLength(text, "utf8") });
      loaded++;
    }
    return loaded;
  }
}

// --- Otwarcie magazynu według konfiguracji ---
function openContentStore(config: CoreConfig): ContentStore {
  const sink = config.contentStorePath === "" ? new MemoryContentSink() : new DirectoryContentSink(config.contentStorePath);
  return new ContentStore(config.contentHash, sink);
}

export { canonicalJson, hashBlob, MemoryContentSink, DirectoryContentSink, ContentStore, openContentStore };
export type { HashedBlob, ContentSink, PutResult };
