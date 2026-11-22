// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/keychain/file
// Odpowiedzialność: Moduł realizuje plikowy backend składu poświadczeń. Sekrety są
//   przechowywane w jednym pliku JSON o prawach 0600, w katalogu nadrzędnym o prawach
//   0700, a zapis przebiega atomowo przez plik tymczasowy i jego zmianę nazwy. Backend
//   jest niezależny od systemu operacyjnego i służy jako degradacja backendów natywnych.
// Zależności: moduł node:fs/promises (chmod, mkdir, readFile, rename, rm, writeFile),
//   node:path (dirname) oraz kontrakt składu poświadczeń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Keychain } from "./types.ts";

/** Prawa dostępu pliku składu poświadczeń, ograniczone do konta właściwego dla pliku. */
const FILE_MODE = 0o600;
/** Prawa dostępu katalogu nadrzędnego pliku składu poświadczeń. */
const DIR_MODE = 0o700;

/** Odwzorowanie nazw kont na wartości sekretów przechowywane w pliku składu. */
type SecretMap = Record<string, string>;

/**
 * Plikowy backend składu poświadczeń przechowujący sekrety w jednym pliku JSON.
 * Odczyt tolerancyjnie traktuje brak lub uszkodzenie pliku jako pusty zbiór sekretów,
 * a zapis jest wykonywany atomowo.
 */
class FileKeychain implements Keychain {
  /** Nazwa backendu realizującego kontrakt składu poświadczeń. */
  readonly backend = "file";
  /** Ścieżka pliku, w którym przechowywane są sekrety. */
  readonly path: string;
  /**
   * Tworzy plikowy backend składu poświadczeń dla wskazanej ścieżki pliku.
   *
   * @param path Ścieżka pliku przechowującego sekrety.
   */
  constructor(path: string) {
    this.path = path;
  }
  /**
   * Odczytuje i rozkłada zawartość pliku składu do odwzorowania sekretów. Brak pliku,
   * błąd odczytu oraz treść niepoprawna są traktowane jako pusty zbiór sekretów.
   *
   * @returns Obietnica rozwiązywana odwzorowaniem nazw kont na sekrety.
   */
  async #read(): Promise<SecretMap> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.path, "utf8"));
      return typeof parsed === "object" && parsed !== null ? (parsed as SecretMap) : {};
    } catch {
      return {};
    }
  }
  /**
   * Zapisuje odwzorowanie sekretów do pliku składu w sposób atomowy: tworzy katalog
   * nadrzędny, zapisuje plik tymczasowy z właściwymi prawami, a następnie zmienia jego
   * nazwę na docelową; w razie błędu plik tymczasowy jest usuwany.
   *
   * @param map Odwzorowanie nazw kont na sekrety do zapisania.
   * @returns Obietnica rozwiązywana po zapisaniu zawartości.
   * @throws Błąd operacji plikowej, gdy zapisu nie można dokończyć.
   */
  async #write(map: SecretMap): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: DIR_MODE });
    const temporary = this.path + ".tmp." + process.pid.toString(16);
    try {
      await writeFile(temporary, JSON.stringify(map, null, 2), { mode: FILE_MODE });
      await chmod(temporary, FILE_MODE);
      await rename(temporary, this.path);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }
  /**
   * Odczytuje sekret powiązany z kontem.
   *
   * @param account Nazwa konta, którego sekret jest odczytywany.
   * @returns Obietnica rozwiązywana sekretem albo wartością pominiętą, gdy konto nie
   *   ma zapisanego sekretu.
   */
  async get(account: string): Promise<string | undefined> {
    return (await this.#read())[account];
  }
  /**
   * Zapisuje sekret powiązany z kontem, nadpisując istniejącą wartość.
   *
   * @param account Nazwa konta, dla którego zapisywany jest sekret.
   * @param secret Wartość sekretu do zapisania.
   * @returns Obietnica rozwiązywana po zapisaniu sekretu.
   */
  async set(account: string, secret: string): Promise<void> {
    const map = await this.#read();
    map[account] = secret;
    await this.#write(map);
  }
  /**
   * Usuwa sekret powiązany z kontem.
   *
   * @param account Nazwa konta, którego sekret jest usuwany.
   * @returns Obietnica rozwiązywana wartością logiczną: prawda, gdy sekret istniał i
   *   został usunięty; fałsz, gdy konto nie miało zapisanego sekretu.
   */
  async delete(account: string): Promise<boolean> {
    const map = await this.#read();
    if (!(account in map)) return false;
    delete map[account];
    await this.#write(map);
    return true;
  }
  /**
   * Wylicza nazwy kont, dla których skład przechowuje sekrety.
   *
   * @returns Obietnica rozwiązywana listą nazw kont.
   */
  async list(): Promise<string[]> {
    return Object.keys(await this.#read());
  }
}

export { FileKeychain, FILE_MODE, DIR_MODE };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/keychain/file.
// ----------------------------------------------------------------------------
