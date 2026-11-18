// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł magazynu treściowo-adresowanego. Odpowiada za przechowywanie blobów pod hashem ich
// kanonicznej treści, deduplikację identycznych blobów, statystyki oszczędności oraz opcjonalne
// utrwalanie w pamięci albo w katalogu na dysku z zapisem atomowym.

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ContentHash, CoreConfig } from "./keys.ts";

// --- Kanoniczna serializacja i hash treści ---
/**
 * Wynik hashowania: hex hashu, użyty algorytm, kanoniczny tekst JSON i jego długość w bajtach.
 */
interface HashedBlob {
  readonly hash: string;
  readonly algorithm: ContentHash;
  readonly text: string;
  readonly bytes: number;
}

/**
 * Serializuje wartość do JSON z kluczami obiektów posortowanymi rekurencyjnie, tak aby ta sama
 * treść zapisana w innej kolejności kluczy dawała identyczny tekst. Tablice zachowują porządek,
 * `undefined` w obiektach jest pomijane jak w JSON.stringify.
 */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (typeof inner !== "object" || inner === null || Array.isArray(inner)) return inner;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(inner as Record<string, unknown>).sort()) sorted[key] = (inner as Record<string, unknown>)[key];
    return sorted;
  });
}

/**
 * Liczy hash kanonicznej treści. Algorytm `sha256` pochodzi z node:crypto; dla `blake3` brak
 * wbudowanej implementacji, więc wynik liczony jest sha256, a pole `algorithm` zachowuje żądaną
 * nazwę, by przełączenie na natywny blake3 nie zmieniało kształtu danych.
 */
function hashBlob(data: unknown, algorithm: ContentHash): HashedBlob {
  const text = canonicalJson(data);
  const hash = createHash("sha256").update(text, "utf8").digest("hex");
  return { hash, algorithm, text, bytes: Buffer.byteLength(text, "utf8") };
}

// --- Ujścia trwałe: pamięć i katalog na dysku ---
/**
 * Kontrakt trwałego ujścia blobów: zapis pod hashem, odczyt po hashu i wykaz zapisanych hashy.
 */
interface ContentSink {
  write(hash: string, text: string): Promise<void>;
  read(hash: string): Promise<string | undefined>;
  list(): Promise<readonly string[]>;
}

/**
 * Ujście w pamięci procesu; znika razem z procesem, służy testom i trybowi bez dysku.
 */
class MemoryContentSink implements ContentSink {
  readonly #blobs = new Map<string, string>();

  /**
   * Zapisuje tekst pod hashem; ponowny zapis tego samego hashu jest bezszkodliwy.
   */
  async write(hash: string, text: string): Promise<void> {
    this.#blobs.set(hash, text);
  }

  /**
   * Zwraca tekst bloba albo `undefined`, gdy hashu nie ma.
   */
  async read(hash: string): Promise<string | undefined> {
    return this.#blobs.get(hash);
  }

  /**
   * Wykaz hashy w kolejności zapisu.
   */
  async list(): Promise<readonly string[]> {
    return [...this.#blobs.keys()];
  }
}

/**
 * Ujście w katalogu na dysku: każdy blob to plik `<hash>.json`. Zapis jest atomowy — treść
 * trafia do pliku tymczasowego obok celu, a potem jest przenoszona przez `rename`, więc czytelnik
 * nigdy nie zobaczy pliku zapisanego w połowie. Katalog jest tworzony przy pierwszym użyciu.
 */
class DirectoryContentSink implements ContentSink {
  readonly #directory: string;
  #ready: Promise<void> | undefined;
  #counter = 0;

  /**
   * Tworzy ujście nad podanym katalogiem; katalog powstaje leniwie.
   */
  constructor(directory: string) {
    this.#directory = directory;
  }

  /**
   * Zapewnia istnienie katalogu, jednorazowo na życie obiektu.
   */
  async #ensure(): Promise<void> {
    this.#ready ??= mkdir(this.#directory, { recursive: true }).then(() => undefined);
    await this.#ready;
  }

  /**
   * Zapisuje blob atomowo (plik tymczasowy + rename). Istniejący plik zostaje nadpisany tą samą
   * treścią, co jest bezpieczne, bo hash jednoznacznie wyznacza treść.
   */
  async write(hash: string, text: string): Promise<void> {
    await this.#ensure();
    const target = join(this.#directory, `${hash}.json`);
    const temporary = join(this.#directory, `.${hash}.${process.pid}.${this.#counter++}.tmp`);
    await writeFile(temporary, text, "utf8");
    await rename(temporary, target);
  }

  /**
   * Czyta blob z pliku; brak pliku daje `undefined`, inne błędy są propagowane.
   */
  async read(hash: string): Promise<string | undefined> {
    await this.#ensure();
    try {
      return await readFile(join(this.#directory, `${hash}.json`), "utf8");
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw failure;
    }
  }

  /**
   * Wykaz hashy z nazw plików `*.json`; pliki tymczasowe są pomijane.
   */
  async list(): Promise<readonly string[]> {
    await this.#ensure();
    const names = await readdir(this.#directory);
    return names.filter((name) => name.endsWith(".json") && !name.startsWith(".")).map((name) => name.slice(0, -".json".length));
  }
}

// --- Magazyn blobów z deduplikacją ---
/**
 * Wynik włożenia bloba: jego hash, rozmiar kanonicznej treści oraz informacja, czy blob już był.
 */
interface PutResult {
  readonly hash: string;
  readonly bytes: number;
  readonly deduplicated: boolean;
}

/**
 * Magazyn treściowo-adresowany. Trzyma bloby w pamięci pod hashem, liczy deduplikację i
 * opcjonalnie utrwala każdy nowy blob w ujściu. Zapisy do ujścia są kolejkowane; `flush` czeka na
 * ich zakończenie, `load` wczytuje bloby z ujścia do pamięci.
 */
class ContentStore {
  readonly algorithm: ContentHash;
  readonly #sink: ContentSink | undefined;
  readonly #blobs = new Map<string, { data: unknown; bytes: number }>();
  #puts = 0;
  #deduplicated = 0;
  #pending: Promise<void> = Promise.resolve();

  /**
   * Tworzy magazyn dla algorytmu hashu i opcjonalnego ujścia trwałego.
   */
  constructor(algorithm: ContentHash, sink?: ContentSink) {
    this.algorithm = algorithm;
    this.#sink = sink;
  }

  /**
   * Liczba różnych blobów w pamięci.
   */
  get size(): number {
    return this.#blobs.size;
  }

  /**
   * Suma bajtów kanonicznej treści wszystkich różnych blobów.
   */
  get totalBytes(): number {
    let sum = 0;
    for (const blob of this.#blobs.values()) sum += blob.bytes;
    return sum;
  }

  /**
   * Udział włożeń, które trafiły w istniejący blob; 0 gdy nic nie włożono.
   */
  get dedupRatio(): number {
    return this.#puts === 0 ? 0 : this.#deduplicated / this.#puts;
  }

  /**
   * Wkłada blob: liczy hash, a gdy hash jest znany, tylko odnotowuje deduplikację. Nowy blob jest
   * kolejkowany do ujścia.
   */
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

  /**
   * Zwraca blob po hashu albo `undefined`.
   */
  get(hash: string): unknown {
    return this.#blobs.get(hash)?.data;
  }

  /**
   * Czy blob o tym hashu jest w pamięci.
   */
  has(hash: string): boolean {
    return this.#blobs.has(hash);
  }

  /**
   * Usuwa blob z pamięci (ujście trwałe nie jest czyszczone); zwraca, czy coś usunięto.
   */
  forget(hash: string): boolean {
    return this.#blobs.delete(hash);
  }

  /**
   * Czeka na zakończenie kolejki zapisów do ujścia.
   */
  flush(): Promise<void> {
    return this.#pending;
  }

  /**
   * Wczytuje bloby z ujścia do pamięci, pomijając już znane; zwraca liczbę wczytanych. Bez ujścia
   * nic nie robi.
   */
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
/**
 * Buduje magazyn z konfiguracji sektora: ujście katalogowe pod `contentStorePath`, a gdy ścieżka
 * jest pusta — ujście w pamięci.
 */
function openContentStore(config: CoreConfig): ContentStore {
  const sink = config.contentStorePath === "" ? new MemoryContentSink() : new DirectoryContentSink(config.contentStorePath);
  return new ContentStore(config.contentHash, sink);
}

export { canonicalJson, hashBlob, MemoryContentSink, DirectoryContentSink, ContentStore, openContentStore };
export type { HashedBlob, ContentSink, PutResult };
