// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Magazyn treściowo-adresowany: bloby w kanonicznym JSON adresowane skrótem treści, z deduplikacją
// oraz opcjonalnym zapisem w pamięci albo w katalogu (katalog 0700, pliki 0600) i odczytem
// asynchronicznym albo synchronicznym.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomicSync } from "../shared/index.ts";
import type { ContentHash, CoreConfig } from "./keys.ts";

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

interface ContentSink {
  write(hash: string, text: string): Promise<void>;
  read(hash: string): Promise<string | undefined>;
  list(): Promise<readonly string[]>;
  readSync(hash: string): string | undefined;
  listSync(): readonly string[];
}

function blobNames(names: readonly string[]): readonly string[] {
  return names.filter((name) => name.endsWith(".json") && !name.startsWith(".")).map((name) => name.slice(0, -".json".length));
}

function missing(failure: unknown): boolean {
  return (failure as NodeJS.ErrnoException).code === "ENOENT";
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
    return this.listSync();
  }

  readSync(hash: string): string | undefined {
    return this.#blobs.get(hash);
  }

  listSync(): readonly string[] {
    return [...this.#blobs.keys()];
  }
}

class DirectoryContentSink implements ContentSink {
  readonly #directory: string;
  #ready: Promise<void> | undefined;

  constructor(directory: string) {
    this.#directory = directory;
  }

  async #ensure(): Promise<void> {
    this.#ready ??= mkdir(this.#directory, { recursive: true, mode: 0o700 }).then(() => undefined);
    await this.#ready;
  }

  /** Zapis synchroniczny kończy plik w kolejce `put`, więc wyjście procesu bez `flush` go nie traci. */
  async write(hash: string, text: string): Promise<void> {
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
    writeFileAtomicSync(join(this.#directory, `${hash}.json`), text, { mode: 0o600 });
  }

  async read(hash: string): Promise<string | undefined> {
    await this.#ensure();
    try {
      return await readFile(join(this.#directory, `${hash}.json`), "utf8");
    } catch (failure) {
      if (missing(failure)) return undefined;
      throw failure;
    }
  }

  async list(): Promise<readonly string[]> {
    await this.#ensure();
    return blobNames(await readdir(this.#directory));
  }

  /** Odczyt synchroniczny nie tworzy katalogu; brak katalogu albo pliku daje brak treści. */
  readSync(hash: string): string | undefined {
    try {
      return readFileSync(join(this.#directory, `${hash}.json`), "utf8");
    } catch (failure) {
      if (missing(failure)) return undefined;
      throw failure;
    }
  }

  listSync(): readonly string[] {
    try {
      return blobNames(readdirSync(this.#directory));
    } catch (failure) {
      if (missing(failure)) return [];
      throw failure;
    }
  }
}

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

  hashes(): readonly string[] {
    return [...this.#blobs.keys()];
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
      if (this.#adopt(hash, await this.#sink.read(hash))) loaded++;
    }
    return loaded;
  }

  /** Wariant `load` dla miejsc, które nie mogą czekać, jak otwarcie sesji przed pierwszą turą. */
  loadSync(): number {
    if (!this.#sink) return 0;
    let loaded = 0;
    for (const hash of this.#sink.listSync()) {
      if (this.#blobs.has(hash)) continue;
      if (this.#adopt(hash, this.#sink.readSync(hash))) loaded++;
    }
    return loaded;
  }

  #adopt(hash: string, text: string | undefined): boolean {
    if (text === undefined) return false;
    this.#blobs.set(hash, { data: JSON.parse(text) as unknown, bytes: Buffer.byteLength(text, "utf8") });
    return true;
  }
}

function openContentStore(config: CoreConfig): ContentStore {
  const sink = config.contentStorePath === "" ? new MemoryContentSink() : new DirectoryContentSink(config.contentStorePath);
  return new ContentStore(config.contentHash, sink);
}

export { canonicalJson, hashBlob, MemoryContentSink, DirectoryContentSink, ContentStore, openContentStore };
export type { HashedBlob, ContentSink, PutResult };
