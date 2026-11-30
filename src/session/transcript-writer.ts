// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-transcript-writer (sektor session Danaco Code).
// Odpowiedzialność: moduł udostępnia ujścia zapisu transkryptu sesji w formacie JSONL. Pierwsze
//   ujście dopisuje kolejne wpisy do pliku z ograniczonymi prawami dostępu, naprawiając wiersz
//   urwany wskutek wcześniejszego przerwania procesu; drugie tworzy nowy plik transkryptu w całości
//   przez plik tymczasowy wraz z synchronizacją na nośnik i atomową zmianą nazwy. Dostępne jest także
//   ujście pomijające zapis, stosowane przez sesje działające bez utrwalania na dysku.
// Zależności: funkcje systemu plików ze standardowej biblioteki środowiska uruchomieniowego oraz typ
//   wpisu transkryptu z modułu typów sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { closeSync, fstatSync, fsyncSync, openSync, readSync, renameSync, writeSync } from "node:fs";
import type { TranscriptEntry } from "./types.ts";

const FILE_MODE = 0o600;
const NEWLINE = 0x0a;

/**
 * Ujście zapisu wpisów transkryptu sesji.
 *
 * Implementacje przyjmują kolejne porcje wpisów i utrwalają je zgodnie z własną strategią zapisu
 * albo pomijają zapis całkowicie.
 */
interface EntrySink {
  /**
   * Przyjmuje do zapisu kolejną porcję wpisów transkryptu w podanej kolejności.
   *
   * @param entries Wpisy transkryptu przeznaczone do utrwalenia.
   */
  append(entries: readonly TranscriptEntry[]): void;
}

/** Ujście pomijające zapis, stosowane przez sesje działające bez utrwalania transkryptu na dysku. */
const discardSink: EntrySink = { append: () => undefined };

/**
 * Zapisuje pełną treść tekstową do otwartego deskryptora pliku, ponawiając zapis aż do przekazania
 * wszystkich bajtów.
 *
 * @param descriptor Deskryptor otwartego pliku przeznaczonego do zapisu.
 * @param text Treść tekstowa kodowana w standardzie UTF-8 i zapisywana w całości.
 */
function writeAll(descriptor: number, text: string): void {
  const bytes = Buffer.from(text, "utf8");
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
}

/**
 * Sprawdza, czy zawartość pliku kończy się wierszem niezakończonym znakiem końca wiersza, co wskazuje
 * na zapis przerwany w połowie wiersza wskutek wcześniejszego zakończenia procesu.
 *
 * @param descriptor Deskryptor otwartego pliku transkryptu.
 * @returns Wartość logiczna prawda, gdy ostatni bajt pliku nie jest znakiem końca wiersza; dla pliku
 *   pustego zwracana jest wartość fałsz.
 */
function endsInsideLine(descriptor: number): boolean {
  const size = fstatSync(descriptor).size;
  if (size === 0) return false;
  const last = Buffer.alloc(1);
  readSync(descriptor, last, 0, 1, size - 1);
  return last[0] !== NEWLINE;
}

/**
 * Ujście dopisujące wpisy transkryptu do pliku o stałej ścieżce.
 *
 * Plik jest otwierany w trybie dopisywania przy każdej operacji zapisu, dzięki czemu wpisy są
 * utrwalane w miejscu bez przepisywania całości. Przy pierwszym zapisie, jeżeli plik kończy się
 * wierszem urwanym wskutek wcześniejszego przerwania procesu, dopisywany jest znak końca wiersza,
 * aby nowe wpisy nie scaliły się z wierszem niekompletnym.
 */
class TranscriptFile implements EntrySink {
  /** Ścieżka pliku transkryptu, do którego dopisywane są wpisy. */
  readonly path: string;
  #checked = false;

  /**
   * Tworzy ujście dopisujące do pliku o wskazanej ścieżce.
   *
   * @param path Ścieżka pliku transkryptu.
   */
  constructor(path: string) {
    this.path = path;
  }

  /**
   * Dopisuje porcję wpisów transkryptu, kodując każdy wpis jako jeden wiersz JSON.
   *
   * Przy pierwszym wywołaniu wykonywana jest kontrola i naprawa wiersza urwanego przez wcześniejsze
   * przerwanie procesu. Pusta porcja wpisów nie powoduje żadnej operacji na pliku.
   *
   * @param entries Wpisy transkryptu przeznaczone do dopisania.
   */
  append(entries: readonly TranscriptEntry[]): void {
    if (entries.length === 0) return;
    const descriptor = openSync(this.path, "a+", FILE_MODE);
    try {
      if (!this.#checked && endsInsideLine(descriptor)) writeAll(descriptor, "\n");
      this.#checked = true;
      for (const entry of entries) writeAll(descriptor, JSON.stringify(entry) + "\n");
    } finally {
      closeSync(descriptor);
    }
  }
}

/**
 * Tworzy nowy plik transkryptu w całości, zapisując wpisy do pliku tymczasowego o nazwie
 * rozszerzonej o przyrostek, synchronizując dane na nośnik, a następnie atomowo zmieniając nazwę
 * pliku tymczasowego na nazwę docelową. Dzięki temu plik docelowy pojawia się dopiero po pełnym
 * i trwałym zapisie wszystkich wpisów.
 *
 * @param path Ścieżka docelowa tworzonego pliku transkryptu.
 * @param entries Wpisy transkryptu zapisywane w nowym pliku.
 */
function createTranscriptFile(path: string, entries: readonly TranscriptEntry[]): void {
  const temporary = path + ".tmp";
  const descriptor = openSync(temporary, "w", FILE_MODE);
  try {
    writeAll(descriptor, entries.map((entry) => JSON.stringify(entry) + "\n").join(""));
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, path);
}

export { TranscriptFile, createTranscriptFile, discardSink };
export type { EntrySink };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
