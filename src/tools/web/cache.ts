// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pamięć podręczna odpowiedzi HTTP na dysku (pliki 0600 w katalogu 0700): klucz wpisu,
// Cache-Control, czas ważności i przycinanie do limitu rozmiaru.

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, openSync, closeSync, writeSync, renameSync, unlinkSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Metadane wpisu zapisywane obok treści jako JSON. */
interface CacheMeta {
  fetched_at: number;
  ttl: number;
  status: number;
  reason: string;
  url: string;
  headers: Record<string, string>;
  raw_headers: Array<[string, string]>;
  etag: string;
  last_modified: string;
  truncated: boolean;
  limit: number;
  version: string;
  size?: number;
}

/** Wykonuje działanie porządkowe i pomija jego błąd. */
function quietly(action: () => void): void {
  try {
    action();
  } catch {
    return;
  }
}

function writePrivate(path: string, data: Uint8Array): void {
  const temp = path + "." + randomBytes(3).toString("hex") + ".tmp";
  const fd = openSync(temp, "wx", 0o600);
  try {
    writeSync(fd, data);
    closeSync(fd);
    renameSync(temp, path);
  } catch (failure) {
    quietly(() => closeSync(fd));
    quietly(() => unlinkSync(temp));
    throw failure;
  }
}

/**
 * Pamięć podręczna na dysku: `<klucz>.json` z metadanymi i `<klucz>.bin` z treścią. Katalog musi
 * należeć do bieżącego konta i nie być dowiązaniem. Błąd wejścia-wyjścia wyłącza pamięć albo jest
 * pomijany, więc pamięć nie zmienia wyniku.
 */
class DiskCache {
  readonly directory: string;
  readonly maxBytes: number;
  readonly pruneShare: number;
  usable: boolean;

  /** Tworzy katalog 0700 albo zacieśnia jego prawa i ustala użyteczność pamięci. */
  constructor(directory: string, maxBytes: number, pruneShare: number) {
    this.directory = directory;
    this.maxBytes = maxBytes;
    this.pruneShare = pruneShare;
    this.usable = directory.length > 0;
    if (!this.usable) return;
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const info = lstatSync(directory);
      const euid = process.geteuid?.();
      this.usable = info.isDirectory() && !info.isSymbolicLink() && (euid === undefined || info.uid === euid);
      if (this.usable && (info.mode & 0o077) !== 0) chmodSync(directory, 0o700);
    } catch {
      this.usable = false;
    }
  }

  #paths(key: string): [string, string] {
    const base = join(this.directory, key);
    return [base + ".json", base + ".bin"];
  }

  /** Zwraca wpis albo `undefined` dla braku, uszkodzenia lub niezgodnego rozmiaru. */
  get(key: string): [CacheMeta, Uint8Array] | undefined {
    if (!this.usable) return undefined;
    const [metaPath, bodyPath] = this.#paths(key);
    try {
      const meta = JSON.parse(readFileSync(metaPath, "utf-8")) as unknown;
      const body = readFileSync(bodyPath);
      if (typeof meta !== "object" || meta === null || (meta as CacheMeta).size !== body.length) return undefined;
      return [meta as CacheMeta, new Uint8Array(body)];
    } catch {
      return undefined;
    }
  }

  put(key: string, meta: CacheMeta, body: Uint8Array): void {
    if (!this.usable) return;
    const [metaPath, bodyPath] = this.#paths(key);
    try {
      writePrivate(bodyPath, body);
      writePrivate(metaPath, new TextEncoder().encode(JSON.stringify({ ...meta, size: body.length })));
      this.prune();
    } catch {
      return;
    }
  }

  /** Nadpisuje same metadane wpisu (odświeżenie po odpowiedzi 304). */
  touch(key: string, meta: CacheMeta): void {
    if (!this.usable) return;
    try {
      writePrivate(this.#paths(key)[0], new TextEncoder().encode(JSON.stringify(meta)));
    } catch {
      return;
    }
  }

  /** Usuwa najstarsze pliki ponad limit rozmiaru, do udziału `pruneShare` limitu. */
  prune(): void {
    try {
      const entries: Array<{ mtime: number; size: number; path: string }> = [];
      let total = 0;
      for (const name of readdirSync(this.directory)) {
        const path = join(this.directory, name);
        const info = statSync(path);
        total += info.size;
        entries.push({ mtime: info.mtimeMs, size: info.size, path });
      }
      if (total <= this.maxBytes) return;
      entries.sort((a, b) => a.mtime - b.mtime);
      for (const entry of entries) {
        unlinkSync(entry.path);
        total -= entry.size;
        if (total <= this.maxBytes * this.pruneShare) break;
      }
    } catch {
      return;
    }
  }
}

/** Klucz wpisu: SHA-256 z metody, adresu, zgody na adresy lokalne i nagłówka Accept. */
function cacheKey(method: string, url: string, allowLocal: boolean, accept: string): string {
  return createHash("sha256").update(method + "\0" + url + "\0" + (allowLocal ? 1 : 0) + "\0" + accept).digest("hex").slice(0, 40);
}

/** Rozkłada Cache-Control na mapę dyrektywa → wartość (małe litery, bez cudzysłowów). */
function cacheControl(headers: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of (headers["cache-control"] ?? "").toLowerCase().split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    const name = eq === -1 ? trimmed : trimmed.slice(0, eq);
    const value = eq === -1 ? "" : trimmed.slice(eq + 1).replace(/^["\s]+|["\s]+$/g, "");
    result[name] = value;
  }
  return result;
}

/** Czas ważności według Cache-Control: `undefined` dla `no-store`, 0 dla `no-cache`, `max-age` skraca domyślny TTL. */
function cacheTtl(headers: Record<string, string>, fallback: number): number | undefined {
  const control = cacheControl(headers);
  if ("no-store" in control) return undefined;
  if ("no-cache" in control) return 0;
  const maxAge = control["max-age"];
  return maxAge !== undefined && /^\d+$/.test(maxAge) ? Math.min(fallback, Number(maxAge)) : fallback;
}

export { DiskCache, cacheKey, cacheControl, cacheTtl, writePrivate };
export type { CacheMeta };
