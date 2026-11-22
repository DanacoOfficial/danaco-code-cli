// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/cache (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł utrzymuje dyskową pamięć podręczną odpowiedzi sieciowych,
//   zapisując dla każdego klucza metadane oraz treść, egzekwując prywatne prawa katalogu i
//   limit rozmiaru, a także wyprowadza klucz wpisu i czas jego ważności z nagłówków
//   Cache-Control.
// Zależności: moduły standardowe `node:crypto`, `node:fs` oraz `node:path`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, openSync, closeSync, writeSync, renameSync, unlinkSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Metadane wpisu pamięci podręcznej: chwila pobrania, czas ważności, status, przyczyna, adres, nagłówki odpowiedzi i znacznik wersji treści. */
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

/** Wykonuje działanie porządkowe i pomija jego błąd (zamknięcie deskryptora, usunięcie pliku). */
function quietly(action: () => void): void {
  try {
    action();
  } catch {
    return;
  }
}

/**
 * Zapisuje plik z uprawnieniami dostępu ograniczonymi do konta pliku: dane trafiają do pliku tymczasowego, który następnie otrzymuje docelową nazwę.
 *
 * @param path Docelowa ścieżka pliku.
 * @param data Bajty do zapisania.
 * @throws Błąd systemu plików, gdy zapis lub zmiana nazwy się nie powiedzie; plik tymczasowy jest wówczas usuwany.
 */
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
 * Pamięć podręczna na dysku: dla klucza plik `<klucz>.json` z metadanymi i `<klucz>.bin` z
 * treścią. Katalog musi należeć do bieżącego konta i nie być dowiązaniem; szersze prawa są
 * zacieśniane do 0700. Każdy błąd wejścia-wyjścia wyłącza pamięć albo jest pomijany: pamięć nie
 * zmienia wyniku.
 */
class DiskCache {
  readonly directory: string;
  readonly maxBytes: number;
  readonly pruneShare: number;
  usable: boolean;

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

  touch(key: string, meta: CacheMeta): void {
    if (!this.usable) return;
    try {
      writePrivate(this.#paths(key)[0], new TextEncoder().encode(JSON.stringify(meta)));
    } catch {
      return;
    }
  }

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

/**
 * Klucz wpisu: SHA-256 z metody, adresu znormalizowanego, zgody na adresy lokalne, nagłówka
 * Accept i znacznika list hostów Operatora (zmiana list unieważnia wpisy).
 */
function cacheKey(method: string, url: string, allowLocal: boolean, accept: string, policy = ""): string {
  return createHash("sha256").update(method + "\0" + url + "\0" + (allowLocal ? 1 : 0) + "\0" + accept + (policy ? "\0" + policy : "")).digest("hex").slice(0, 40);
}

/** Rozkłada nagłówek Cache-Control na mapę wartości przypisanych do dyrektyw (małe litery, bez cudzysłowów). */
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

/**
 * Czas ważności wpisu według Cache-Control odpowiedzi: `undefined`, gdy odpowiedź zabrania zapisu
 * (`no-store`), 0 dla `no-cache`, `max-age` skraca domyślny TTL.
 */
function cacheTtl(headers: Record<string, string>, fallback: number): number | undefined {
  const control = cacheControl(headers);
  if ("no-store" in control) return undefined;
  if ("no-cache" in control) return 0;
  const maxAge = control["max-age"];
  return maxAge !== undefined && /^\d+$/.test(maxAge) ? Math.min(fallback, Number(maxAge)) : fallback;
}

export { DiskCache, cacheKey, cacheControl, cacheTtl, writePrivate };
export type { CacheMeta };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
