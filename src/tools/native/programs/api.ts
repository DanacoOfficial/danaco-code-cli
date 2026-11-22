// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: api (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł udostępnia wąski interfejs usługowy grupy programów katalogu dla innych
//   grup narzędzi natywnych. Pozwala ustalić, których programów polecenia nie opisano jeszcze
//   w bieżącej sesji, oraz dostarczyć karty skrócone wskazanych programów, zapisując je jako
//   odczytane.
// Zależności: indeks katalogu programów, operacje na kartach i znacznikach odczytu kart, odczyt
//   ustawień grupy oraz typ kontekstu narzędzia z sektora współdzielonego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolContext } from "../core/index.ts";
import { openCatalog } from "./catalog.ts";
import { cardEtag, compactCard, missingCards, readMarks, writeMarks } from "./cards.ts";
import { readProgramsSettings } from "./settings.ts";

/**
 * Wąski interfejs usługowy grupy programów katalogu udostępniany innym grupom narzędzi.
 * Opisuje stan odczytu kart programów w bieżącej sesji oraz pozwala dostarczyć karty na żądanie.
 */
interface ProgramsCards {
  /**
   * Wyznacza programy katalogu występujące w poleceniu, których karty nie odczytano jeszcze
   * w bieżącej sesji.
   *
   * @param command Treść polecenia powłoki poddawana analizie.
   * @param context Kontekst narzędzia udostępniający środowisko oraz obszar sesji.
   * @returns Lista nazw programów wymagających odczytu karty przed użyciem.
   */
  missing(command: string, context: ToolContext): string[];
  /**
   * Zwraca karty skrócone wskazanych programów i zapisuje je jako odczytane w stanie sesji.
   *
   * @param names Nazwy programów, których karty mają zostać dostarczone.
   * @param context Kontekst narzędzia udostępniający środowisko oraz obszar sesji.
   * @returns Karty skrócone rozdzielone pustym wierszem; nazwy nieznane są pomijane.
   */
  deliver(names: readonly string[], context: ToolContext): string;
}

function catalogOf(context: ToolContext) {
  return openCatalog(readProgramsSettings(context.env, context.session.area("programs")));
}

/**
 * Jedyna implementacja interfejsu `ProgramsCards`. Rozwiązuje indeks katalogu na podstawie
 * ustawień odczytanych ze środowiska wywołania oraz obszaru sesji, a następnie realizuje operacje
 * wyznaczania brakujących kart i dostarczania kart skróconych.
 */
const programsCards: ProgramsCards = {
  missing(command, context) {
    return missingCards(catalogOf(context), command, readMarks(context));
  },
  deliver(names, context) {
    const catalog = catalogOf(context);
    const read = new Map<string, string>();
    const cards: string[] = [];
    for (const requested of names) {
      const name = catalog.resolveName(requested);
      const entry = catalog.entries.get(name);
      if (entry === undefined) continue;
      const etag = cardEtag(entry, catalog.skills.get(catalog.entrySkill(name) ?? "") ?? null);
      read.set(name, etag);
      cards.push(compactCard(entry, etag));
    }
    writeMarks(context, read);
    return cards.join("\n\n");
  },
};

export { programsCards };
export type { ProgramsCards };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
