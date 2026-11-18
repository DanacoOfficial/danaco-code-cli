// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł dziennika zdarzeń. Odpowiada za trwały zapis zdarzeń tylko przez dopisywanie (pamięć albo
// plik JSONL), odtwarzanie od numeru sekwencji i wczytywanie dziennika z dysku.
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { EnvelopedEvent } from "./event.ts";
import type { JournalBackend } from "./keys.ts";

// --- Ujścia dziennika: pamięć i plik JSONL ---
/**
 * Ujście dziennika: dopisuje jedną linię i odczytuje wszystkie zapisane linie.
 */
interface JournalSink {
  /**
   * Dopisuje jedną linię.
   */
  append(line: string): Promise<void>;
  /**
   * Zwraca wszystkie zapisane linie.
   */
  readAll(): Promise<string[]>;
}

/**
 * Ujście w pamięci procesu; po restarcie zawartość przepada. Używane w testach i trybie `memory`.
 */
class MemorySink implements JournalSink {
  readonly #lines: string[] = [];
  /**
   * Dopisuje linię do bufora.
   */
  async append(line: string): Promise<void> {
    this.#lines.push(line);
  }
  /**
   * Zwraca kopię wszystkich linii w kolejności dopisania.
   */
  async readAll(): Promise<string[]> {
    return [...this.#lines];
  }
}

/**
 * Ujście plikowe JSONL: jedna linia na zdarzenie, katalog tworzony przy pierwszym dostępie. Brak
 * pliku przy odczycie oznacza pusty dziennik, inne błędy są przekazywane dalej.
 */
class JsonlFileSink implements JournalSink {
  readonly #path: string;
  #ready: Promise<void> | undefined;
  /**
   * Zapamiętuje ścieżkę pliku; żaden dostęp do dysku nie następuje przed pierwszą operacją.
   */
  constructor(path: string) {
    this.#path = path;
  }
  /**
   * Tworzy katalog pliku jednorazowo; kolejne wywołania czekają na tę samą obietnicę.
   */
  async #ensure(): Promise<void> {
    this.#ready ??= mkdir(dirname(this.#path), { recursive: true }).then(() => undefined);
    await this.#ready;
  }
  /**
   * Dopisuje linię z końcem wiersza do pliku, tworząc wcześniej katalog nadrzędny.
   */
  async append(line: string): Promise<void> {
    await this.#ensure();
    await appendFile(this.#path, line + "\n", "utf8");
  }
  /**
   * Czyta plik i zwraca niepuste linie; nieistniejący plik daje pustą listę.
   */
  async readAll(): Promise<string[]> {
    await this.#ensure();
    try {
      const text = await readFile(this.#path, "utf8");
      return text.split("\n").filter((line) => line.length > 0);
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw failure;
    }
  }
}

// --- Dziennik tylko do dopisywania ---
/**
 * Dziennik zdarzeń tylko do dopisywania. Trzyma zdarzenia w pamięci do odtwarzania i zapisuje je
 * szeregowo do ujścia; wymaga ściśle rosnących numerów `seq`.
 */
class AppendOnlyJournal {
  readonly #sink: JournalSink;
  readonly #events: EnvelopedEvent[] = [];
  #lastSeq = 0;
  #pending: Promise<void> = Promise.resolve();

  /**
   * Tworzy dziennik nad podanym ujściem; domyślnie ujście w pamięci.
   */
  constructor(sink: JournalSink = new MemorySink()) {
    this.#sink = sink;
  }

  /**
   * Najwyższy zapisany numer sekwencji; 0 dla pustego dziennika.
   */
  get lastSeq(): number {
    return this.#lastSeq;
  }

  /**
   * Liczba zdarzeń trzymanych w pamięci.
   */
  get size(): number {
    return this.#events.length;
  }

  /**
   * Dodaje zdarzenie i kolejkuje zapis do ujścia. Numer niewyższy od ostatniego kończy się błędem.
   */
  append(event: EnvelopedEvent): void {
    if (event.seq <= this.#lastSeq) throw new Error(`Journal seq must increase: ${event.seq} <= ${this.#lastSeq}`);
    this.#events.push(event);
    this.#lastSeq = event.seq;
    const line = JSON.stringify(event);
    this.#pending = this.#pending.then(() => this.#sink.append(line));
  }

  /**
   * Obietnica rozwiązana, gdy wszystkie zakolejkowane zapisy trafią do ujścia.
   */
  flush(): Promise<void> {
    return this.#pending;
  }

  /**
   * Zwraca zdarzenia o numerach z przedziału domkniętego `[fromSeq, toSeq]`; domyślnie całość.
   */
  replay(fromSeq = 1, toSeq = Number.MAX_SAFE_INTEGER): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.seq >= fromSeq && event.seq <= toSeq);
  }

  /**
   * Zwraca zdarzenie o danym numerze albo `undefined`.
   */
  at(seq: number): EnvelopedEvent | undefined {
    return this.#events.find((event) => event.seq === seq);
  }

  /**
   * Wczytuje zdarzenia z ujścia, pomijając numery nie wyższe od już znanych; zwraca liczbę
   * dodanych.
   */
  async load(): Promise<number> {
    const lines = await this.#sink.readAll();
    let loaded = 0;
    for (const line of lines) {
      const event = JSON.parse(line) as EnvelopedEvent;
      if (event.seq <= this.#lastSeq) continue;
      this.#events.push(event);
      this.#lastSeq = event.seq;
      loaded++;
    }
    return loaded;
  }
}

// --- Otwarcie dziennika według konfiguracji ---
/**
 * Otwiera dziennik według konfiguracji: `jsonl` z niepustą ścieżką daje ujście plikowe, inaczej
 * ujście w pamięci.
 */
function openJournal(backend: JournalBackend, path: string): AppendOnlyJournal {
  if (backend === "jsonl" && path !== "") return new AppendOnlyJournal(new JsonlFileSink(path));
  return new AppendOnlyJournal(new MemorySink());
}

export { AppendOnlyJournal, MemorySink, JsonlFileSink, openJournal };
export type { JournalSink };
