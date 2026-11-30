// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: terminal/terminal-prompt (znak zachęty sesji terminala).
// Odpowiedzialność: moduł obsługuje oczekiwanie na wiersz wprowadzony przez Operatora w sesji
//   terminala oraz przerywa to oczekiwanie, gdy zdarzenia zadań w tle wymagają rozpoczęcia tury,
//   zachowując tekst wpisany do chwili przerwania do ponownego odtworzenia przy kolejnym pytaniu.
// Zależności: moduł korzysta z typu WakePort warstwy obsługi tur rozmowy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { WakePort } from "../engine/turns.ts";

/** Typ dotyczy: część interfejsu wiersza poleceń potrzebna do pytania z przerwaniem i odtworzenia wpisywanego tekstu. */
interface PromptReader {
  readonly line: string;
  question(query: string, options: { signal: AbortSignal }): Promise<string>;
  write(text: string): void;
}

type Prompted =
  | { kind: "line"; text: string }
  /** Zdarzenia czekają na turę; `typed` to tekst wpisany przez Operatora przed przerwaniem pytania. */
  | { kind: "wake"; typed: string }
  | { kind: "end" };

/**
 * Funkcja czeka na wiersz wprowadzony przez Operatora, a gdy zdarzenia zadań w tle oczekują na obsługę,
 * przerywa pytanie, aby tura wynikająca z tych zdarzeń rozpoczęła się bez wiadomości Operatora;
 * tekst wpisany do chwili przerwania jest zwracany i odtwarzany przy kolejnym wywołaniu pytania.
 *
 * @param reader Interfejs odczytu wiersza terminala udostępniający pytanie z możliwością przerwania.
 * @param wake Źródło sygnału wybudzenia zdarzeniami zadań w tle; wartość pominięta wyłącza przerwanie.
 * @param query Tekst znaku zachęty prezentowany Operatorowi podczas oczekiwania na wiersz.
 * @param typed Tekst wpisany wcześniej, odtwarzany w wierszu wejścia po rozpoczęciu pytania.
 * @returns Rozstrzygnięcie oczekiwania: wprowadzony wiersz, sygnał wybudzenia albo koniec wejścia.
 * Funkcja subskrybuje źródło wybudzenia na czas oczekiwania i zwalnia subskrypcję po jego zakończeniu, a przerwane pytanie nie jest traktowane jako błąd.
 */
async function promptOrWake(reader: PromptReader, wake: Pick<WakePort, "pending" | "subscribe"> | undefined, query: string, typed = ""): Promise<Prompted> {
  if (wake?.pending() === true) return { kind: "wake", typed };
  const controller = new AbortController();
  const stop = wake?.subscribe(() => {
    if (wake.pending()) controller.abort();
  });
  try {
    const asked = reader.question(query, { signal: controller.signal });
    if (typed !== "") reader.write(typed);
    return { kind: "line", text: await asked };
  } catch {
    return controller.signal.aborted ? { kind: "wake", typed: reader.line } : { kind: "end" };
  } finally {
    stop?.();
  }
}

export { promptOrWake };
export type { PromptReader, Prompted };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
