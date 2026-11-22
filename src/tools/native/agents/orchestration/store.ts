// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: store (składowa orkiestracji programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje ogólny magazyn rekordów JSON numerowanych kolejno w obszarze
//   sesji, który przydziela identyfikatory, zapisuje, wczytuje i wylicza rekordy wybranego rodzaju.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego oraz typ dostępu do sesji
//   rdzenia narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { SessionAccess } from "../../core/index.ts";

/** Rekord magazynu identyfikowany polem `id`. */
interface Identified {
  id: string;
}

/** Rekordy JSON numerowane kolejno w obszarze sesji programu; nazwa pliku powstaje z przedrostka magazynu i kolejnej liczby porządkowej. */
class RecordStore<T extends Identified> {
  readonly #session: SessionAccess;
  readonly #area: string;
  readonly #prefix: string;

  constructor(session: SessionAccess, area: string, prefix: string) {
    this.#session = session;
    this.#area = area;
    this.#prefix = prefix;
  }

  /** Zwraca ścieżkę pliku rekordu o podanym identyfikatorze w obszarze sesji programu. */
  path(id: string): string {
    return this.#session.path(this.#area, id + ".json");
  }

  #numbers(): number[] {
    const directory = this.#session.path(this.#area);
    if (!existsSync(directory)) return [];
    const pattern = new RegExp("^" + this.#prefix + "-([0-9]+)\\.json$");
    return readdirSync(directory)
      .map((name) => pattern.exec(name)?.[1])
      .filter((digits): digits is string => digits !== undefined)
      .map(Number)
      .sort((left, right) => left - right);
  }

  /** Przydziela kolejny identyfikator rekordu złożony z przedrostka magazynu i następnej liczby porządkowej. */
  nextId(): string {
    return this.#prefix + "-" + ((this.#numbers().at(-1) ?? 0) + 1);
  }

  /** Zapisuje rekord w obszarze sesji programu i zwraca ścieżkę zapisanego pliku. */
  save(record: T): string {
    return this.#session.write(join(this.#area, record.id + ".json"), JSON.stringify(record, null, 1) + "\n");
  }

  /** Wczytuje rekord o podanym identyfikatorze albo zwraca wartość `undefined`, gdy rekord nie istnieje. */
  load(id: string): T | undefined {
    const path = this.path(id);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : undefined;
  }

  /** Wylicza wszystkie rekordy magazynu w kolejności rosnących numerów. */
  list(): T[] {
    return this.#numbers()
      .map((number) => this.load(this.#prefix + "-" + number))
      .filter((record): record is T => record !== undefined);
  }
}

export { RecordStore };
export type { Identified };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
