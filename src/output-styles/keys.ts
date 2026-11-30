// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: konfiguracja grupy zmiennych OUTPUT_STYLE sterującej stylami wyjścia Code CLI.
// Odpowiedzialność: moduł definiuje grupę zmiennych środowiskowych OUTPUT_STYLE oraz odczytuje je do
// znormalizowanej struktury, obejmującej nazwę wybranego stylu, katalog plików stylów, górny limit
// rozmiaru pojedynczego pliku stylu oraz wyłącznik przypomnienia o stylu dołączanego do tury.
// Zależności: moduł korzysta z funkcji defineGroup i readGroup oraz z typu EnvSource modułu config,
// a także z nazwy stylu domyślnego zdefiniowanej w module styles.

import { defineGroup, groupNames, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { DEFAULT_STYLE_NAME } from "./styles.ts";

/**
 * Stała definiuje grupę zmiennych środowiskowych OUTPUT_STYLE wraz z wartością domyślną każdej zmiennej.
 * Grupa obejmuje nazwę aktywnego stylu wyjścia, nazwę katalogu, z którego wczytywane są pliki stylów,
 * górny limit rozmiaru pojedynczego pliku stylu wyrażony w bajtach oraz wyłącznik przypomnienia o
 * stylu dołączanego do tury.
 */
const OUTPUT_STYLE = defineGroup("OUTPUT_STYLE", {
  SELECTED: { kind: "string", fallback: DEFAULT_STYLE_NAME },
  DIRECTORY: { kind: "string", fallback: "output-styles" },
  MAX_FILE_BYTES: { kind: "number", fallback: 1048576 },
  REMINDER: { kind: "boolean", fallback: true },
});

/**
 * Interfejs opisuje znormalizowany zestaw ustawień stylów wyjścia odczytany z grupy OUTPUT_STYLE. Pole
 * selected zawiera nazwę aktywnego stylu, pole directory nazwę katalogu plików stylów, pole maxFileBytes
 * górny limit rozmiaru pojedynczego pliku stylu wyrażony w bajtach, a pole reminder informację, czy do
 * każdej tury dołączane jest przypomnienie o obowiązującym stylu.
 */
interface OutputStyleConfig {
  readonly selected: string;
  readonly directory: string;
  readonly maxFileBytes: number;
  readonly reminder: boolean;
}

/**
 * Odczytuje grupę OUTPUT_STYLE z podanego źródła środowiska i zwraca znormalizowaną strukturę
 * ustawień. Pusta nazwa wybranego stylu jest sprowadzana do nazwy stylu domyślnego, co gwarantuje
 * niepusty identyfikator stylu w wyniku.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są wartości grupy OUTPUT_STYLE.
 * @returns Struktura OutputStyleConfig z nazwą stylu, katalogiem plików stylów oraz limitem rozmiaru.
 */
function resolveOutputStyleConfig(env: EnvSource): OutputStyleConfig {
  const values = readGroup(OUTPUT_STYLE, env);
  return {
    selected: values.SELECTED || DEFAULT_STYLE_NAME,
    directory: values.DIRECTORY,
    maxFileBytes: values.MAX_FILE_BYTES,
    reminder: values.REMINDER,
  };
}

/**
 * Zwraca nazwy wszystkich zmiennych środowiskowych grupy OUTPUT_STYLE: zmiennej głównej oraz zmiennych
 * podrzędnych. Lista służy do przekazywania ustawień stylu procesom agentów w tle.
 *
 * @returns Lista nazw zmiennych środowiskowych grupy.
 */
function outputStyleVariableNames(): string[] {
  return groupNames(OUTPUT_STYLE);
}

export { OUTPUT_STYLE, resolveOutputStyleConfig, outputStyleVariableNames };
export type { OutputStyleConfig };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
