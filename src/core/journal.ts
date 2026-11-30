// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: journal (sektor core Danaco Code).
// Odpowiedzialność: moduł udostępnia dziennik zdarzeń sesji tylko do dopisywania, z warstwą
//   utrwalania w pamięci albo w pliku w formacie JSONL, oraz z możliwością ponownego wczytania
//   zapisanych zdarzeń. Wiersz urwany przez przerwanie procesu w trakcie zapisu jest pomijany przy
//   odczycie i domykany przy pierwszym zapisie kolejnego procesu.
// Zależności: operacje systemu plików ze standardowego modułu `node:fs/promises`, procedura
//   `dirname` z modułu `node:path`, typ `EnvelopedEvent` oraz typ `JournalBackend` konfiguracji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { appendFile, chmod, mkdir, open, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { EnvelopedEvent } from "./event.ts";
import type { JournalBackend } from "./keys.ts";

/**
 * Warstwa utrwalania dziennika. Metoda `append` dopisuje pojedynczy wiersz, a metoda `readAll`
 * zwraca wszystkie wcześniej zapisane wiersze.
 */
interface JournalSink {
  append(line: string): Promise<void>;
  readAll(): Promise<string[]>;
}

/** Warstwa utrwalania dziennika przechowująca wiersze w pamięci, przeznaczona do testów oraz sesji ulotnych. */
class MemorySink implements JournalSink {
  readonly #lines: string[] = [];
  async append(line: string): Promise<void> {
    this.#lines.push(line);
  }
  async readAll(): Promise<string[]> {
    return [...this.#lines];
  }
}

/** Prawa dostępu pliku dziennika ograniczające odczyt i zapis do konta pliku. */
const FILE_MODE = 0o600;
/** Kod bajtowy znaku końca wiersza wykorzystywany przy wykrywaniu wiersza urwanego. */
const NEWLINE = 0x0a;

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
 * Przygotowuje katalog nadrzędny oraz prawa dostępu pliku dziennika. Istniejący plik, także
 * zapisany przez wcześniejszą wersję produktu, otrzymuje prawa dostępu 0600; brak pliku nie jest
 * traktowany jako błąd.
 *
 * @param path Ścieżka pliku dziennika.
 * @returns Obietnica rozwiązywana po przygotowaniu katalogu oraz praw dostępu.
 */
async function prepare(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await chmod(path, FILE_MODE).catch((failure: unknown) => {
    if (!missing(failure)) throw failure;
  });
}

/**
 * Rozstrzyga, czy plik kończy się wierszem urwanym, czyli niezakończonym znakiem końca wiersza,
 * co wskazuje na przerwanie procesu w trakcie zapisu.
 *
 * @param path Ścieżka pliku dziennika.
 * @returns Obietnica prawdziwa, gdy ostatni bajt pliku nie jest znakiem końca wiersza; fałszywa,
 *   gdy plik nie istnieje albo jest pusty.
 */
async function endsInsideLine(path: string): Promise<boolean> {
  const handle = await open(path, "r").catch((failure: unknown) => {
    if (missing(failure)) return undefined;
    throw failure;
  });
  if (handle === undefined) return false;
  try {
    const { size } = await handle.stat();
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    await handle.read(last, 0, 1, size - 1);
    return last[0] !== NEWLINE;
  } finally {
    await handle.close();
  }
}

/**
 * Warstwa utrwalania dziennika zapisująca wiersze w pliku w formacie JSONL. Dostęp do dysku
 * następuje dopiero przy pierwszej operacji, a pierwszy zapis procesu domyka wiersz urwany przez
 * proces poprzedni, aby zdarzenia nie skleiły się w jednym wierszu.
 */
class JsonlFileSink implements JournalSink {
  readonly #path: string;
  #ready: Promise<void> | undefined;
  #checked = false;
  /**
   * Tworzy warstwę utrwalania związaną ze wskazanym plikiem. Dostęp do dysku jest odroczony do
   * pierwszej operacji dopisania albo odczytu.
   *
   * @param path Ścieżka pliku dziennika.
   */
  constructor(path: string) {
    this.#path = path;
  }
  async #ensure(): Promise<void> {
    this.#ready ??= prepare(this.#path);
    await this.#ready;
  }
  /**
   * Dopisuje pojedynczy wiersz do pliku dziennika. Pierwszy zapis procesu domyka wiersz urwany
   * przez proces poprzedni, poprzedzając nowy wiersz znakiem końca wiersza.
   *
   * @param line Tekst wiersza do dopisania, bez końcowego znaku końca wiersza.
   * @returns Obietnica rozwiązywana po utrwaleniu wiersza.
   */
  async append(line: string): Promise<void> {
    await this.#ensure();
    const lead = !this.#checked && (await endsInsideLine(this.#path)) ? "\n" : "";
    this.#checked = true;
    await appendFile(this.#path, lead + line + "\n", { encoding: "utf8", mode: FILE_MODE });
  }
  async readAll(): Promise<string[]> {
    await this.#ensure();
    try {
      const text = await readFile(this.#path, "utf8");
      return text.split("\n").filter((line) => line.length > 0);
    } catch (failure) {
      if (missing(failure)) return [];
      throw failure;
    }
  }
}

/**
 * Parsuje pojedynczy wiersz dziennika na zdarzenie.
 *
 * @param line Tekst wiersza w postaci JSON.
 * @returns Zdarzenie, gdy wiersz jest poprawnym obiektem z liczbowym numerem sekwencji; wartość
 *   `undefined` dla wiersza niepoprawnego.
 */
function parseEvent(line: string): EnvelopedEvent | undefined {
  try {
    const event = JSON.parse(line) as EnvelopedEvent | null;
    return typeof event?.seq === "number" ? event : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Dziennik zdarzeń tylko do dopisywania. Utrzymuje zdarzenia w pamięci, utrwala je sekwencyjnie
 * przez wskazaną warstwę oraz wymusza ściśle rosnący numer sekwencji.
 */
class AppendOnlyJournal {
  readonly #sink: JournalSink;
  readonly #events: EnvelopedEvent[] = [];
  #lastSeq = 0;
  #pending: Promise<void> = Promise.resolve();

  /**
   * Tworzy dziennik korzystający ze wskazanej warstwy utrwalania.
   *
   * @param sink Warstwa utrwalania; domyślnie warstwa w pamięci.
   */
  constructor(sink: JournalSink = new MemorySink()) {
    this.#sink = sink;
  }

  /** Zwraca numer sekwencji ostatniego dopisanego zdarzenia. */
  get lastSeq(): number {
    return this.#lastSeq;
  }

  /** Zwraca liczbę zdarzeń przechowywanych w pamięci dziennika. */
  get size(): number {
    return this.#events.length;
  }

  /**
   * Dopisuje zdarzenie do dziennika i zleca jego utrwalenie w warstwie utrwalania.
   *
   * @param event Zdarzenie do dopisania; jego numer sekwencji musi przewyższać numer ostatni.
   * @throws Error, gdy numer sekwencji zdarzenia nie jest większy od numeru ostatniego zdarzenia.
   */
  append(event: EnvelopedEvent): void {
    if (event.seq <= this.#lastSeq) throw new Error(`Journal seq must increase: ${event.seq} <= ${this.#lastSeq}`);
    this.#events.push(event);
    this.#lastSeq = event.seq;
    const line = JSON.stringify(event);
    this.#pending = this.#pending.then(() => this.#sink.append(line));
  }

  /**
   * Zwraca obietnicę rozwiązywaną po utrwaleniu wszystkich dotychczas zleconych zapisów.
   *
   * @returns Obietnica kończąca się po zakończeniu utrwalania oczekujących zapisów.
   */
  flush(): Promise<void> {
    return this.#pending;
  }

  /**
   * Zwraca zdarzenia o numerze sekwencji w zadanym przedziale domkniętym.
   *
   * @param fromSeq Dolna granica numeru sekwencji włącznie.
   * @param toSeq Górna granica numeru sekwencji włącznie; domyślnie brak górnego ograniczenia.
   * @returns Zdarzenia spełniające warunek przedziału w kolejności dopisania.
   */
  replay(fromSeq = 1, toSeq = Number.MAX_SAFE_INTEGER): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.seq >= fromSeq && event.seq <= toSeq);
  }

  /**
   * Wyszukuje zdarzenie o dokładnym numerze sekwencji.
   *
   * @param seq Numer sekwencji poszukiwanego zdarzenia.
   * @returns Zdarzenie o zgodnym numerze sekwencji albo wartość `undefined`, gdy nie istnieje.
   */
  at(seq: number): EnvelopedEvent | undefined {
    return this.#events.find((event) => event.seq === seq);
  }

  /**
   * Wczytuje zdarzenia z warstwy utrwalania do pamięci dziennika. Wiersze niepoprawne oraz
   * zdarzenia o numerze sekwencji niewiększym od numeru ostatniego są pomijane.
   *
   * @returns Obietnica zwracająca liczbę wczytanych zdarzeń.
   */
  async load(): Promise<number> {
    const lines = await this.#sink.readAll();
    let loaded = 0;
    for (const line of lines) {
      const event = parseEvent(line);
      if (event === undefined || event.seq <= this.#lastSeq) continue;
      this.#events.push(event);
      this.#lastSeq = event.seq;
      loaded++;
    }
    return loaded;
  }
}

/**
 * Tworzy dziennik dobrany do wskazanej warstwy utrwalania.
 *
 * @param backend Rodzaj warstwy utrwalania; wartość `jsonl` wybiera zapis do pliku.
 * @param path Ścieżka pliku dziennika wymagana dla warstwy plikowej.
 * @returns Dziennik plikowy dla warstwy `jsonl` z niepustą ścieżką, w przeciwnym razie dziennik
 *   działający w pamięci.
 */
function openJournal(backend: JournalBackend, path: string): AppendOnlyJournal {
  if (backend === "jsonl" && path !== "") return new AppendOnlyJournal(new JsonlFileSink(path));
  return new AppendOnlyJournal(new MemorySink());
}

export { AppendOnlyJournal, MemorySink, JsonlFileSink, openJournal };
export type { JournalSink };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
