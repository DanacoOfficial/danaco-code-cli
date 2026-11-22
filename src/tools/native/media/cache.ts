// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: cache (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł udostępnia pamięć podręczną wyników narzędzi mediów w obszarze roboczym
//   sesji; wyznacza klucz wpisu na podstawie treści pliku i parametrów wywołania, a następnie
//   odczytuje, zapisuje oraz obsługuje ponowne użycie wyniku, pomijając wyniki niepełne.
// Zależności: moduł `common` (skrót pliku oraz odczyt i zapis tekstu obszaru), typy `ToolContext`
//   i `ToolResult` z sektora rdzenia oraz moduły standardowe `node:crypto` i `node:fs`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { fileDigest, readAreaText, writeAreaText } from "./common.ts";
import type { InputFile } from "./common.ts";

/** Wersja formatu wpisu pamięci podręcznej; wchodzi w skład klucza i unieważnia starsze wpisy. */
const CACHE_VERSION = 1;

/**
 * Wpis pamięci podręcznej wyniku narzędzia. Pole `text` zawiera tekst wyniku, pole `data` jego
 * dane strukturalne, pole `artifacts` ścieżki plików wytworzonych wraz z wynikiem, a pole
 * `complete` znacznik kompletności wyniku.
 */
interface CachedResult {
  text: string;
  data: Record<string, unknown>;
  artifacts: string[];
  /** `false` dla wyniku niepełnego: nie trafia do pamięci podręcznej. */
  complete?: boolean;
}

/**
 * Wyznacza klucz wpisu pamięci podręcznej na podstawie skrótu treści pliku, nazwy polecenia oraz
 * parametrów wpływających na wynik.
 *
 * @param file Plik wejściowy, którego skrót treści wchodzi w skład klucza.
 * @param command Nazwa polecenia narzędzia.
 * @param parameters Parametry polecenia wpływające na postać wyniku.
 * @returns Skrót szesnastkowy stanowiący klucz wpisu pamięci podręcznej.
 */
async function cacheKey(file: InputFile, command: string, parameters: Record<string, unknown>): Promise<string> {
  const digest = await fileDigest(file.path);
  return createHash("sha256").update(JSON.stringify([CACHE_VERSION, digest, command, parameters])).digest("hex").slice(0, 32);
}

/**
 * Odczytuje wpis pamięci podręcznej o zadanym kluczu z obszaru roboczego sesji.
 *
 * @param context Kontekst narzędzia udostępniający obszar roboczy sesji.
 * @param key Klucz wpisu pamięci podręcznej.
 * @returns Zapisany wpis, gdy istnieje i wszystkie wymienione w nim pliki są nadal obecne;
 *   wartość `null` w przeciwnym razie.
 */
function readCache(context: ToolContext, key: string): CachedResult | null {
  const stored = readAreaText(context, "cache/" + key + ".json");
  if (stored === null) return null;
  const entry = JSON.parse(stored) as CachedResult;
  return entry.artifacts.every((path) => existsSync(path)) ? entry : null;
}

/**
 * Zapisuje wpis pamięci podręcznej o zadanym kluczu w obszarze roboczym sesji.
 *
 * @param context Kontekst narzędzia udostępniający obszar roboczy sesji.
 * @param key Klucz wpisu pamięci podręcznej.
 * @param entry Wpis do zapisania.
 * @returns Brak wartości; funkcja działa przez efekt uboczny zapisu pliku w obszarze sesji.
 */
function writeCache(context: ToolContext, key: string, entry: CachedResult): void {
  writeAreaText(context, "cache/" + key + ".json", JSON.stringify(entry));
}

/**
 * Zwraca wynik z pamięci podręcznej sesji albo oblicza go, zapisuje i zwraca.
 *
 * Gdy użycie pamięci podręcznej jest włączone i istnieje zgodny wpis, zwracany jest wynik
 * zapisany, oznaczony jako pochodzący z pamięci podręcznej. W przeciwnym razie wynik zostaje
 * obliczony; wynik kompletny jest zapisywany, a wynik niepełny pomija zapis.
 *
 * @param context Kontekst narzędzia udostępniający obszar roboczy sesji oraz nazwę polecenia.
 * @param use Znacznik włączający odczyt z pamięci podręcznej.
 * @param file Plik wejściowy wyznaczający część klucza.
 * @param parameters Parametry polecenia wyznaczające pozostałą część klucza.
 * @param compute Funkcja obliczająca wynik, gdy zgodny wpis nie został znaleziony.
 * @returns Wynik narzędzia z oznaczeniem, czy pochodzi z pamięci podręcznej.
 */
async function cached(context: ToolContext, use: boolean, file: InputFile, parameters: Record<string, unknown>, compute: (key: string) => Promise<CachedResult>): Promise<ToolResult> {
  const key = await cacheKey(file, context.call.command ?? "", parameters);
  const found = use ? readCache(context, key) : null;
  if (found !== null) return { text: found.text, data: { ...found.data, cached: true } };
  const entry = await compute(key);
  if (entry.complete !== false) writeCache(context, key, entry);
  return { text: entry.text, data: { ...entry.data, cached: false } };
}

export { cacheKey, cached, readCache, writeCache };
export type { CachedResult };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
