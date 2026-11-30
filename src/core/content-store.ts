// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: content-store (sektor core Danaco Code).
// Odpowiedzialność: moduł udostępnia magazyn treściowo-adresowany, w którym obrazy danych są
//   serializowane do kanonicznej postaci JSON i adresowane skrótem swojej treści. Magazyn
//   deduplikuje obrazy o identycznej treści oraz utrwala je opcjonalnie w pamięci albo w katalogu
//   systemu plików (katalog z prawami 0700, pliki z prawami 0600), udostępniając odczyt
//   asynchroniczny oraz synchroniczny.
// Zależności: procedura `createHash` z modułu `node:crypto`, operacje systemu plików z modułów
//   `node:fs` i `node:fs/promises`, procedura `join` z modułu `node:path`, procedura atomowego
//   zapisu `writeFileAtomicSync` z sektora współdzielonego oraz typy `ContentHash` i `CoreConfig`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomicSync } from "../shared/index.ts";
import type { ContentHash, CoreConfig } from "./keys.ts";

/**
 * Wynik obliczenia skrótu obrazu danych. Pole `hash` zawiera skrót treści, pole `algorithm`
 * zastosowany algorytm skrótu, pole `text` kanoniczną postać JSON danych, a pole `bytes` długość
 * tej postaci wyrażoną w bajtach kodowania UTF-8.
 */
interface HashedBlob {
  readonly hash: string;
  readonly algorithm: ContentHash;
  readonly text: string;
  readonly bytes: number;
}

/**
 * Serializuje wartość do kanonicznej postaci JSON z kluczami obiektów uporządkowanymi rosnąco,
 * co zapewnia identyczny zapis dla danych o tej samej treści.
 *
 * @param value Wartość do serializacji.
 * @returns Kanoniczna postać JSON wartości.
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
 * Oblicza skrót obrazu danych na podstawie jego kanonicznej postaci JSON.
 *
 * @param data Dane, dla których obliczany jest skrót.
 * @param algorithm Nazwa algorytmu skrótu zapisywana w wyniku.
 * @returns Struktura zawierająca skrót, algorytm, kanoniczną postać JSON oraz jej długość.
 */
function hashBlob(data: unknown, algorithm: ContentHash): HashedBlob {
  const text = canonicalJson(data);
  const hash = createHash("sha256").update(text, "utf8").digest("hex");
  return { hash, algorithm, text, bytes: Buffer.byteLength(text, "utf8") };
}

/**
 * Warstwa utrwalania magazynu treściowo-adresowanego.
 *
 * Metoda `write` utrwala obraz pod adresem wyznaczonym przez jego skrót. Metody `read` oraz
 * `readSync` odczytują obraz po skrócie odpowiednio asynchronicznie i synchronicznie, zwracając
 * wartość `undefined` dla nieistniejącego obrazu. Metody `list` oraz `listSync` zwracają skróty
 * wszystkich utrwalonych obrazów odpowiednio asynchronicznie i synchronicznie.
 */
interface ContentSink {
  write(hash: string, text: string): Promise<void>;
  read(hash: string): Promise<string | undefined>;
  list(): Promise<readonly string[]>;
  readSync(hash: string): string | undefined;
  listSync(): readonly string[];
}

/**
 * Wyodrębnia skróty obrazów z nazw plików katalogu magazynu, pomijając pliki ukryte oraz pliki o
 * innym rozszerzeniu niż `.json`.
 *
 * @param names Nazwy plików odczytane z katalogu magazynu.
 * @returns Skróty obrazów wyprowadzone z nazw plików z rozszerzeniem `.json`.
 */
function blobNames(names: readonly string[]): readonly string[] {
  return names.filter((name) => name.endsWith(".json") && !name.startsWith(".")).map((name) => name.slice(0, -".json".length));
}

/**
 * Rozpoznaje błąd systemu plików oznaczający brak pliku albo katalogu.
 *
 * @param failure Obiekt błędu przechwycony z operacji systemu plików.
 * @returns Wartość prawdziwa, gdy błąd ma kod `ENOENT`.
 */
function missing(failure: unknown): boolean {
  return (failure as NodeJS.ErrnoException).code === "ENOENT";
}

/**
 * Warstwa utrwalania magazynu treściowo-adresowanego przechowująca obrazy w pamięci. Metody
 * `write`, `read`, `list`, `readSync` oraz `listSync` operują na wspólnej mapie obrazów, bez
 * dostępu do systemu plików.
 */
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

/**
 * Warstwa utrwalania magazynu treściowo-adresowanego zapisująca obrazy w plikach katalogu.
 *
 * Zapis jest atomowy i synchroniczny, dzięki czemu obraz jest trwały nawet przy zakończeniu
 * procesu bez wywołania metody opróżniania. Katalog otrzymuje prawa dostępu 0700, a pliki prawa
 * 0600. Odczyt asynchroniczny tworzy brakujący katalog; odczyt synchroniczny go nie tworzy i dla
 * brakującego katalogu albo pliku zwraca brak treści.
 */
class DirectoryContentSink implements ContentSink {
  readonly #directory: string;
  #ready: Promise<void> | undefined;

  /**
   * Tworzy warstwę utrwalania związaną ze wskazanym katalogiem.
   *
   * @param directory Ścieżka katalogu przechowującego pliki obrazów.
   */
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

/**
 * Wynik umieszczenia obrazu w magazynie. Pole `hash` zawiera skrót obrazu, pole `bytes` jego
 * długość w bajtach, a pole `deduplicated` informuje, czy obraz o tej treści już istniał.
 */
interface PutResult {
  readonly hash: string;
  readonly bytes: number;
  readonly deduplicated: boolean;
}

/**
 * Magazyn treściowo-adresowany łączący indeks w pamięci z opcjonalną warstwą utrwalania.
 *
 * Magazyn adresuje obrazy skrótem ich kanonicznej postaci JSON, deduplikuje obrazy o identycznej
 * treści oraz zbiera statystyki liczby umieszczeń i deduplikacji. Gdy warstwa utrwalania jest
 * obecna, zapisy są kolejkowane i mogą zostać domknięte metodą `flush`.
 */
class ContentStore {
  readonly algorithm: ContentHash;
  readonly #sink: ContentSink | undefined;
  readonly #blobs = new Map<string, { data: unknown; bytes: number }>();
  #puts = 0;
  #deduplicated = 0;
  #pending: Promise<void> = Promise.resolve();

  /**
   * Tworzy magazyn treściowo-adresowany.
   *
   * @param algorithm Nazwa algorytmu skrótu zapisywana w wynikach obliczeń.
   * @param sink Opcjonalna warstwa utrwalania; jej brak oznacza magazyn wyłącznie w pamięci.
   */
  constructor(algorithm: ContentHash, sink?: ContentSink) {
    this.algorithm = algorithm;
    this.#sink = sink;
  }

  /** Zwraca liczbę odrębnych obrazów przechowywanych w indeksie magazynu. */
  get size(): number {
    return this.#blobs.size;
  }

  /** Zwraca sumaryczną długość wszystkich przechowywanych obrazów wyrażoną w bajtach. */
  get totalBytes(): number {
    let sum = 0;
    for (const blob of this.#blobs.values()) sum += blob.bytes;
    return sum;
  }

  /** Zwraca udział umieszczeń zdeduplikowanych w całkowitej liczbie umieszczeń; zero przy braku umieszczeń. */
  get dedupRatio(): number {
    return this.#puts === 0 ? 0 : this.#deduplicated / this.#puts;
  }

  /**
   * Umieszcza obraz danych w magazynie, deduplikując obrazy o identycznej treści.
   *
   * Nowy obraz jest zapisywany w indeksie w pamięci, a przy obecnej warstwie utrwalania jego zapis
   * jest kolejkowany, co stanowi efekt uboczny. Obraz już obecny zwiększa wyłącznie licznik
   * deduplikacji.
   *
   * @param data Dane do umieszczenia w magazynie.
   * @returns Wynik zawierający skrót, długość oraz informację o deduplikacji.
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
   * Odczytuje obraz danych po jego skrócie.
   *
   * @param hash Skrót poszukiwanego obrazu.
   * @returns Dane obrazu albo wartość `undefined`, gdy obraz nie występuje w indeksie.
   */
  get(hash: string): unknown {
    return this.#blobs.get(hash)?.data;
  }

  /**
   * Sprawdza obecność obrazu w indeksie magazynu.
   *
   * @param hash Skrót sprawdzanego obrazu.
   * @returns Wartość prawdziwa, gdy obraz o podanym skrócie istnieje w indeksie.
   */
  has(hash: string): boolean {
    return this.#blobs.has(hash);
  }

  /**
   * Zwraca skróty wszystkich obrazów obecnych w indeksie magazynu.
   *
   * @returns Lista skrótów przechowywanych obrazów.
   */
  hashes(): readonly string[] {
    return [...this.#blobs.keys()];
  }

  /**
   * Usuwa obraz z indeksu w pamięci bez naruszania warstwy utrwalania.
   *
   * @param hash Skrót obrazu do usunięcia z indeksu.
   * @returns Wartość prawdziwa, gdy obraz istniał i został usunięty.
   */
  forget(hash: string): boolean {
    return this.#blobs.delete(hash);
  }

  /**
   * Zwraca obietnicę rozwiązywaną po utrwaleniu wszystkich dotychczas zakolejkowanych zapisów.
   *
   * @returns Obietnica kończąca się po zakończeniu utrwalania oczekujących zapisów.
   */
  flush(): Promise<void> {
    return this.#pending;
  }

  /**
   * Wczytuje obrazy z warstwy utrwalania do indeksu w pamięci, pomijając obrazy już obecne.
   *
   * @returns Obietnica zwracająca liczbę wczytanych obrazów; zero przy braku warstwy utrwalania.
   */
  async load(): Promise<number> {
    if (!this.#sink) return 0;
    let loaded = 0;
    for (const hash of await this.#sink.list()) {
      if (this.#blobs.has(hash)) continue;
      if (this.#adopt(hash, await this.#sink.read(hash))) loaded++;
    }
    return loaded;
  }

  /**
   * Synchroniczny wariant metody `load` przeznaczony dla miejsc, które nie mogą czekać na operację
   * asynchroniczną, na przykład otwarcia sesji przed pierwszą turą.
   *
   * @returns Liczba wczytanych obrazów; zero przy braku warstwy utrwalania.
   */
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

/**
 * Tworzy magazyn treściowo-adresowany dobrany do konfiguracji rdzenia.
 *
 * @param config Konfiguracja rdzenia; pole `contentStorePath` wybiera warstwę utrwalania, a pole
 *   `contentHash` algorytm skrótu. Pusta ścieżka wybiera magazyn w pamięci.
 * @returns Magazyn treściowo-adresowany z dobraną warstwą utrwalania.
 */
function openContentStore(config: CoreConfig): ContentStore {
  const sink = config.contentStorePath === "" ? new MemoryContentSink() : new DirectoryContentSink(config.contentStorePath);
  return new ContentStore(config.contentHash, sink);
}

export { canonicalJson, hashBlob, MemoryContentSink, DirectoryContentSink, ContentStore, openContentStore };
export type { HashedBlob, ContentSink, PutResult };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
