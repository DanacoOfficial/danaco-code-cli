// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pamięci podręcznej rdzenia. Odpowiada za skrót treści (etag) i odpowiedź „bez zmian”,
// cache treści w pamięci i na dysku z walidatorem wpisu oraz migawki wyniku dla kursorów
// stronicowania `<id>.<offset>` z czasem życia i limitem liczby.

import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, utimesSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Clock } from "../../shared/index.ts";
import { ToolError } from "../tool.ts";
import { tempDir } from "./environment.ts";
import type { CoreRuntime } from "./environment.ts";
import { coreSettings } from "./settings.ts";
import type { EnvSource } from "../../config/index.ts";

// --- Etag i odpowiedź „bez zmian” ---
/** Długość etagu z ustawień, ograniczona do zakresu z ustawień (domyślnie 4–64). */
function etagLength(env: EnvSource): number {
  const settings = coreSettings(env);
  const length = Number.isInteger(settings.ETAG_LEN) ? settings.ETAG_LEN : 12;
  return Math.max(settings.ETAG_LEN_MIN, Math.min(settings.ETAG_LEN_MAX, length));
}

/** Serializuje strukturę deterministycznie: klucze obiektów posortowane, bez odstępów. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (typeof value === "object" && value !== null) {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + canonicalJson((value as Record<string, unknown>)[key]));
    return "{" + entries.join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

/** Skrót treści: napis (UTF-8), bajty albo struktura JSON serializowana deterministycznie. */
function etag(content: unknown, length: number | undefined, env: EnvSource): string {
  const hash = createHash("sha256");
  if (typeof content === "string") hash.update(content, "utf8");
  else if (content instanceof Uint8Array) hash.update(content);
  else hash.update(canonicalJson(content), "utf8");
  return hash.digest("hex").slice(0, length || etagLength(env));
}

/** Czy skrót podany przez wywołującego (po przycięciu) zgadza się ze skrótem bieżącej treści. */
function isUnchanged(unchangedSince: unknown, current: string): boolean {
  return typeof unchangedSince === "string" && unchangedSince.trim().length > 0 && unchangedSince.trim() === current;
}

/**
 * Walidator wpisu pliku: ścieżka, inode, mtime w nanosekundach i rozmiar; pusta lista bez pliku.
 */
function fileValidator(path: string): unknown[] {
  try {
    const info = statSync(path, { bigint: true });
    return [path, Number(info.ino), info.mtimeNs.toString(), Number(info.size)];
  } catch {
    return [];
  }
}

/** Katalog cache dyskowego: `DANACO_TOOLS_CORE_CACHE_DIR` albo `<tempDir>/danaco-tools/cache`. */
function cacheDir(env: EnvSource): string {
  return coreSettings(env).CACHE_DIR || join(tempDir(env), "danaco-tools", "cache");
}

/** Tworzy katalog prywatny 0700; zwraca, czy się udało. */
function privateDir(path: string): boolean {
  try {
    mkdirSync(path, { mode: 0o700, recursive: true });
    return true;
  } catch {
    return false;
  }
}

/** Czy dwa walidatory są równe (porównanie po serializacji). */
function sameValidator(left: unknown[], right: unknown[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

// --- Cache treści w pamięci i na dysku ---
/** Opcje cache treści; brak `directory` oznacza katalog z ustawień, pusty napis wyłącza dysk. */
interface ContentCacheOptions {
  memoryBytes?: number;
  directory?: string;
  diskBytes?: number;
  runtime: CoreRuntime;
}

/**
 * LRU w pamięci (limit bajtów liczony długością wartości) z warstwą dyskową (plik na klucz,
 * 0600, czyszczenie najstarszych ponad limit). Wpis ma walidator; inny walidator unieważnia wpis.
 */
class ContentCache {
  readonly #memoryBytes: number;
  readonly #directory: string | undefined;
  readonly #diskBytes: number;
  readonly #clock: Clock;
  readonly #items = new Map<string, { validator: unknown[]; value: string }>();
  #size = 0;

  /** Ustala limity pamięci i dysku oraz katalog z opcji albo z ustawień kontekstu. */
  constructor(options: ContentCacheOptions) {
    const { env } = options.runtime;
    this.#clock = options.runtime.clock;
    const settings = coreSettings(env);
    this.#memoryBytes = options.memoryBytes ?? settings.CACHE_MEMORY_BYTES;
    this.#directory = options.directory === undefined ? cacheDir(env) : options.directory;
    this.#diskBytes = options.diskBytes ?? settings.CACHE_MAX_MB * 1024 * 1024;
  }

  /** Ścieżka pliku wpisu na dysku albo `undefined`, gdy dysk jest wyłączony. */
  #diskPath(key: string): string | undefined {
    if (!this.#directory) return undefined;
    return join(this.#directory, createHash("sha256").update(key, "utf8").digest("hex").slice(0, 40) + ".json");
  }

  /**
   * Wartość wpisu albo `undefined` (brak, inny walidator); trafienie z dysku trafia też do pamięci.
   */
  get(key: string, validator: unknown[] = []): string | undefined {
    const item = this.#items.get(key);
    if (item !== undefined) {
      if (sameValidator(item.validator, validator)) {
        this.#items.delete(key);
        this.#items.set(key, item);
        return item.value;
      }
      this.#drop(key);
    }
    const path = this.#diskPath(key);
    if (path === undefined) return undefined;
    let record: { key?: unknown; validator?: unknown; value?: unknown };
    try {
      record = JSON.parse(readFileSync(path, "utf8")) as typeof record;
    } catch {
      return undefined;
    }
    if (record.key !== key || !Array.isArray(record.validator) || !sameValidator(record.validator, validator) || typeof record.value !== "string") return undefined;
    try {
      const now = new Date(this.#clock.now());
      utimesSync(path, now, now);
    } catch {
      return record.value;
    }
    this.#remember(key, record.validator, record.value);
    return record.value;
  }

  /** Zapisuje wpis w pamięci i na dysku (plik tymczasowy i `rename`); błąd dysku jest pomijany. */
  put(key: string, value: string, validator: unknown[] = []): void {
    this.#remember(key, validator, value);
    const path = this.#diskPath(key);
    if (path === undefined || !privateDir(dirname(path))) return;
    const temp = path + "." + randomBytes(3).toString("hex") + ".tmp";
    try {
      const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
      try {
        writeSync(fd, JSON.stringify({ key, validator, value }));
      } finally {
        closeSync(fd);
      }
      renameSync(temp, path);
      this.#pruneDisk(dirname(path));
    } catch {
      try {
        unlinkSync(temp);
      } catch {
        return;
      }
    }
  }

  /** Wstawia wpis do pamięci na koniec kolejki i usuwa najstarsze ponad limit bajtów. */
  #remember(key: string, validator: unknown[], value: string): void {
    if (this.#items.has(key)) this.#drop(key);
    this.#items.set(key, { validator, value });
    this.#size += value.length;
    while (this.#size > this.#memoryBytes && this.#items.size > 0) this.#drop(this.#items.keys().next().value as string);
  }

  /** Usuwa wpis z pamięci i pomniejsza licznik bajtów. */
  #drop(key: string): void {
    const item = this.#items.get(key);
    if (item === undefined) return;
    this.#items.delete(key);
    this.#size -= item.value.length;
  }

  /** Usuwa z dysku najstarsze pliki `.json`, aż suma rozmiarów zmieści się w limicie. */
  #pruneDisk(directory: string): void {
    let files: { mtime: number; size: number; path: string }[];
    try {
      files = readdirSync(directory)
        .filter((name) => name.endsWith(".json"))
        .map((name) => join(directory, name))
        .map((path) => {
          const info = statSync(path);
          return { mtime: info.mtimeMs, size: info.size, path };
        });
    } catch {
      return;
    }
    let total = files.reduce((sum, file) => sum + file.size, 0);
    for (const file of files.sort((left, right) => left.mtime - right.mtime)) {
      if (total <= this.#diskBytes) break;
      try {
        unlinkSync(file.path);
        total -= file.size;
      } catch {
        continue;
      }
    }
  }

  /** Czyści pamięć; dysk pozostaje. */
  clear(): void {
    this.#items.clear();
    this.#size = 0;
  }

  /** Liczba wpisów w pamięci. */
  get size(): number {
    return this.#items.size;
  }
}

// --- Migawki wyniku i kursory stronicowania ---
/**
 * Kursor wygasł, nie istnieje albo należy do innej sesji; wywołujący powtarza zapytanie bez
 * kursora.
 */
class CursorExpired extends ToolError {
  /** Tworzy błąd kursora z komunikatem dla modelu. */
  constructor(message = "The cursor has expired or does not exist; repeat the query without the cursor field.") {
    super("cursor_expired", message);
    this.name = "CursorExpired";
  }
}

/**
 * Rozkłada kursor `<id>.<offset>` na identyfikator migawki i pozycję; zła postać rzuca
 * `CursorExpired`.
 */
function splitCursor(cursor: unknown): [string, number] {
  const match = typeof cursor === "string" ? /^([A-Za-z0-9_-]{4,32})\.(\d{1,9})$/.exec(cursor) : null;
  if (match === null) throw new CursorExpired("The cursor is malformed; repeat the query without the cursor field.");
  return [match[1] ?? "", Number.parseInt(match[2] ?? "0", 10)];
}

/** Zapisana migawka: pozycje, opis, sesja i czas utworzenia w sekundach. */
interface SnapshotRecord {
  items: unknown[];
  meta: Record<string, unknown>;
  session: string;
  created: number;
}

/**
 * Opcje magazynu migawek; brak `directory` oznacza `<cacheDir>/cursors`, pusty napis wyłącza dysk.
 */
interface SnapshotStoreOptions {
  ttlS?: number;
  maxSnapshots?: number;
  directory?: string;
  runtime: CoreRuntime;
}

/**
 * Migawki wyniku dla kursorów bez ponownego przeszukiwania: TTL i limit liczby na proces, plik na
 * dysku 0600 do odczytu po ponownym uruchomieniu; czas pochodzi z zegara kontekstu.
 */
class SnapshotStore {
  readonly #ttlS: number;
  readonly #maxSnapshots: number;
  readonly #idBytes: number;
  readonly #directory: string | undefined;
  readonly #runtime: CoreRuntime;
  readonly #items = new Map<string, SnapshotRecord>();

  /** Ustala TTL, limit liczby migawek i katalog z opcji albo z ustawień kontekstu. */
  constructor(options: SnapshotStoreOptions) {
    this.#runtime = options.runtime;
    const settings = coreSettings(this.#runtime.env);
    this.#ttlS = options.ttlS ?? settings.CURSOR_TTL_S;
    this.#maxSnapshots = options.maxSnapshots ?? settings.CURSOR_MAX;
    this.#idBytes = settings.CURSOR_ID_BYTES;
    this.#directory = options.directory === undefined ? join(cacheDir(this.#runtime.env), "cursors") : options.directory;
  }

  /** Czas zegara w sekundach. */
  #now(): number {
    return this.#runtime.clock.now() / 1000;
  }

  /** Ścieżka pliku migawki albo `undefined`, gdy dysk jest wyłączony. */
  #path(snapshot: string): string | undefined {
    return this.#directory ? join(this.#directory, snapshot + ".json") : undefined;
  }

  /** Zapisuje migawkę i zwraca kursor pierwszej strony `<id>.0`. */
  put(items: unknown[], meta: Record<string, unknown> = {}, session = ""): string {
    const snapshot = randomBytes(this.#idBytes).toString("base64url");
    const record: SnapshotRecord = { items: [...items], meta: { ...meta }, session, created: this.#now() };
    this.#expire();
    this.#items.set(snapshot, record);
    while (this.#items.size > this.#maxSnapshots) {
      const oldest = this.#items.keys().next().value as string;
      this.#items.delete(oldest);
      this.#removeFile(oldest);
    }
    this.#pruneDirectory();
    const path = this.#path(snapshot);
    if (path !== undefined && privateDir(dirname(path))) {
      try {
        const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
        try {
          writeSync(fd, JSON.stringify(record));
        } finally {
          closeSync(fd);
        }
      } catch {
        return snapshot + ".0";
      }
    }
    return snapshot + ".0";
  }

  /** Migawka kursora albo `CursorExpired` (brak, wygasła, inna sesja, zła postać). */
  get(cursor: unknown, session = ""): SnapshotRecord {
    const [snapshot] = splitCursor(cursor);
    this.#expire();
    let record = this.#items.get(snapshot);
    if (record === undefined) {
      const path = this.#path(snapshot);
      try {
        if (path === undefined) throw new Error("no snapshot directory");
        record = JSON.parse(readFileSync(path, "utf8")) as SnapshotRecord;
      } catch {
        record = undefined;
      }
      if (record !== undefined && this.#now() - (record.created ?? 0) > this.#ttlS) record = undefined;
    }
    if (record === undefined || (record.session && session && record.session !== session)) throw new CursorExpired();
    return record;
  }

  /**
   * Strona migawki od pozycji z kursora: pozycje, kursor następnej strony albo `null`, liczba
   * pozycji.
   */
  page(cursor: unknown, size: number, session = ""): [unknown[], string | null, number] {
    const record = this.get(cursor, session);
    const [snapshot, start] = splitCursor(cursor);
    const end = start + Math.max(1, size);
    return [record.items.slice(start, end), end < record.items.length ? snapshot + "." + end : null, record.items.length];
  }

  /** Usuwa z pamięci i dysku migawki starsze niż TTL. */
  #expire(): void {
    const now = this.#now();
    for (const [key, record] of [...this.#items]) {
      if (now - record.created > this.#ttlS) {
        this.#items.delete(key);
        this.#removeFile(key);
      }
    }
  }

  /** Usuwa plik migawki; brak pliku jest pomijany. */
  #removeFile(snapshot: string): void {
    const path = this.#path(snapshot);
    if (path === undefined) return;
    try {
      unlinkSync(path);
    } catch {
      return;
    }
  }

  /** Usuwa z katalogu pliki migawek starsze niż TTL (także po innych procesach). */
  #pruneDirectory(): void {
    if (!this.#directory) return;
    try {
      for (const name of readdirSync(this.#directory)) {
        if (!name.endsWith(".json")) continue;
        const path = join(this.#directory, name);
        if (this.#now() - statSync(path).mtimeMs / 1000 > this.#ttlS) unlinkSync(path);
      }
    } catch {
      return;
    }
  }

  /** Liczba migawek w pamięci. */
  get size(): number {
    return this.#items.size;
  }
}

export { etagLength, etag, isUnchanged, fileValidator, cacheDir, ContentCache, CursorExpired, splitCursor, SnapshotStore };
export type { ContentCacheOptions, SnapshotStoreOptions, SnapshotRecord };
