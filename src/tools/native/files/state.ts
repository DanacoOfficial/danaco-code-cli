// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/state (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przechowuje stan odczytów plików w obrębie sesji wywołania:
//   trwały wykaz odczytów wraz z ich skrótami i metadanymi oraz nietrwałą pamięć podręczną
//   treści plików i migawek przechowywaną w pamięci procesu. Stan ten obsługuje wymóg
//   odczytu pliku przed jego zmianą oraz weryfikację niezmienności treści przez skrót.
// Zależności: moduł `node:fs`, typ `ToolContext` z sektora rdzenia narzędzi oraz typ
//   `Element` z programu bezpieczeństwa.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync } from "node:fs";
import type { ToolContext } from "../core/index.ts";
import type { Element } from "../safety/index.ts";

/** Zapis odczytu pliku w sesji; z niego korzystają narzędzia zapisu (wymóg odczytu przed zmianą, `expect_sha256`). */
interface ReadRecord {
  sha256: string;
  mtimeMs: number;
  size: number;
  lines: number;
  /** Prawda, gdy agent otrzymał tylko część pliku. */
  partial: boolean;
  at: number;
}

/** Treść pliku w pamięci podręcznej, ważna dopóki zgadzają się `mtimeMs` i `size`. */
interface CachedFile {
  mtimeMs: number;
  size: number;
  sha256: string;
  text: string;
  lines: string[];
  elements?: Element[];
}

/** Migawka wcześniejszej treści pliku: skrót sha256 oraz pełna treść odczytana w danym momencie. */
interface Snapshot {
  sha256: string;
  text: string;
}

const STATE_FILE = "files/read-state.json";
const CACHE_CHAR_BUDGET = 32_000_000;
const SNAPSHOT_CHAR_BUDGET = 16_000_000;
const SNAPSHOTS_PER_FILE = 3;
const RECORDS_MAX = 5000;

/** Stan odczytów jednej sesji: trwały wykaz odczytów oraz pamięć podręczna treści i migawek w pamięci procesu. */
class ReadState {
  readonly #records = new Map<string, ReadRecord>();
  readonly #cache = new Map<string, CachedFile>();
  readonly #snapshots = new Map<string, Snapshot[]>();
  #cacheChars = 0;
  #snapshotChars = 0;

  constructor(stored: string | null) {
    if (stored === null) return;
    try {
      const parsed = JSON.parse(stored) as Record<string, ReadRecord>;
      for (const [path, record] of Object.entries(parsed)) if (typeof record?.sha256 === "string") this.#records.set(path, record);
    } catch {
      this.#records.clear();
    }
  }

  /**
   * Zwraca zapamiętany zapis odczytu wskazanego pliku.
   *
   * @param path Bezwzględna ścieżka pliku.
   * @returns Zapis odczytu albo wartość `undefined`, gdy plik nie został odczytany w obrębie sesji wywołania.
   */
  get(path: string): ReadRecord | undefined {
    return this.#records.get(path);
  }

  /** Zapisuje odczyt i zwraca treść pliku stanu do utrwalenia. */
  record(path: string, record: ReadRecord): string {
    this.#records.delete(path);
    this.#records.set(path, record);
    while (this.#records.size > RECORDS_MAX) this.#records.delete(this.#records.keys().next().value as string);
    return JSON.stringify(Object.fromEntries(this.#records));
  }

  /**
   * Zwraca treść pliku z pamięci podręcznej, gdy pozostaje aktualna względem metadanych pliku.
   *
   * Wpis uznaje się za aktualny, gdy znacznik modyfikacji i rozmiar odpowiadają wartościom
   * przekazanym w wywołaniu; wpis nieaktualny jest usuwany. Odczyt aktualnego wpisu przesuwa
   * go na koniec kolejki wykorzystania.
   *
   * @param path Bezwzględna ścieżka pliku.
   * @param mtimeMs Znacznik ostatniej modyfikacji pliku w milisekundach.
   * @param size Rozmiar pliku w bajtach.
   * @returns Wpis pamięci podręcznej albo wartość `undefined`, gdy brak aktualnego wpisu.
   * @effects Usuwa nieaktualny wpis oraz aktualizuje kolejność wykorzystania wpisów.
   */
  cached(path: string, mtimeMs: number, size: number): CachedFile | undefined {
    const entry = this.#cache.get(path);
    if (entry === undefined) return undefined;
    if (entry.mtimeMs !== mtimeMs || entry.size !== size) {
      this.#drop(path, entry);
      return undefined;
    }
    this.#cache.delete(path);
    this.#cache.set(path, entry);
    return entry;
  }

  /**
   * Zapisuje treść pliku w pamięci podręcznej i utrzymuje łączny budżet znaków.
   *
   * Wpisy przekraczające czwartą część budżetu znaków nie są zapisywane. Po zapisaniu wpisu
   * najstarsze wpisy są usuwane do chwili zmieszczenia się w łącznym budżecie.
   *
   * @param path Bezwzględna ścieżka pliku.
   * @param entry Wpis pamięci podręcznej zawierający treść pliku i jej metadane.
   * @returns Metoda nie zwraca wartości.
   * @effects Modyfikuje zawartość pamięci podręcznej oraz zliczany budżet znaków.
   */
  store(path: string, entry: CachedFile): void {
    const previous = this.#cache.get(path);
    if (previous !== undefined) this.#drop(path, previous);
    if (entry.text.length > CACHE_CHAR_BUDGET / 4) return;
    this.#cache.set(path, entry);
    this.#cacheChars += entry.text.length;
    for (const [key, value] of this.#cache) {
      if (this.#cacheChars <= CACHE_CHAR_BUDGET) break;
      if (key !== path) this.#drop(key, value);
    }
  }

  /** Migawka wcześniejszego odczytu: `last` albo początek sha256. */
  snapshot(path: string, selector: string): Snapshot | undefined {
    const list = this.#snapshots.get(path) ?? [];
    if (selector === "last") return list[list.length - 1];
    return [...list].reverse().find((item) => item.sha256.startsWith(selector.toLowerCase()));
  }

  /**
   * Dodaje migawkę treści pliku do ograniczonej historii migawek danego pliku.
   *
   * Migawka identyczna z ostatnią oraz treść przekraczająca czwartą część budżetu znaków
   * migawek nie są zapamiętywane. Liczba migawek jednego pliku jest ograniczona, a łączny
   * budżet znaków jest utrzymywany przez usuwanie najstarszych wpisów.
   *
   * @param path Bezwzględna ścieżka pliku.
   * @param sha256 Skrót sha256 zapamiętywanej treści.
   * @param text Pełna treść pliku do zapamiętania jako migawka.
   * @returns Metoda nie zwraca wartości.
   * @effects Modyfikuje historię migawek oraz zliczany budżet znaków migawek.
   */
  remember(path: string, sha256: string, text: string): void {
    const list = this.#snapshots.get(path) ?? [];
    if (list[list.length - 1]?.sha256 === sha256 || text.length > SNAPSHOT_CHAR_BUDGET / 4) return;
    list.push({ sha256, text });
    this.#snapshotChars += text.length;
    while (list.length > SNAPSHOTS_PER_FILE) this.#snapshotChars -= list.shift()?.text.length ?? 0;
    this.#snapshots.delete(path);
    this.#snapshots.set(path, list);
    for (const [key, value] of this.#snapshots) {
      if (this.#snapshotChars <= SNAPSHOT_CHAR_BUDGET) break;
      if (key === path) continue;
      for (const item of value) this.#snapshotChars -= item.text.length;
      this.#snapshots.delete(key);
    }
  }

  #drop(path: string, entry: CachedFile): void {
    this.#cache.delete(path);
    this.#cacheChars -= entry.text.length;
  }
}

const STATES = new Map<string, ReadState>();
const STATES_MAX = 8;

/** Stan odczytów sesji wywołania; trwała część leży w `$DANACO_SESSION/native/files/read-state.json`. */
function readState(context: ToolContext): ReadState {
  const key = context.session.dir;
  const known = STATES.get(key);
  if (known !== undefined) return known;
  const file = context.session.path(STATE_FILE);
  const state = new ReadState(existsSync(file) ? readFileSync(file, "utf8") : null);
  STATES.set(key, state);
  while (STATES.size > STATES_MAX) STATES.delete(STATES.keys().next().value as string);
  return state;
}

/** Utrwala odczyt pliku w stanie sesji. */
function recordRead(context: ToolContext, path: string, record: ReadRecord): void {
  context.session.write(STATE_FILE, readState(context).record(path, record));
}

/** Odczyt pliku zapisany w sesji albo `undefined`; interfejs dla narzędzi zapisu tego programu. */
function lastRead(context: ToolContext, path: string): ReadRecord | undefined {
  return readState(context).get(path);
}

export { STATE_FILE, ReadState, readState, recordRead, lastRead };
export type { ReadRecord, CachedFile, Snapshot };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
