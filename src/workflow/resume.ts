// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wznawianie wyniku węzła z pamięci wyników workflow Code CLI.
// Odpowiedzialność: moduł definiuje kontrakt pamięci wyników oraz funkcje budujące klucz wyniku i
// zwracające zapamiętany wynik węzła, a w razie jego braku wykonujące obliczenie i zapisujące je pod
// kluczem, co pozwala wznowić workflow bez powtarzania ukończonej pracy.
// Zależności: moduł nie korzysta z innych modułów produktu.

/** Kontrakt pamięci wyników: odczyt, zapis oraz sprawdzenie obecności wyniku pod kluczem. */
interface ResultCachePort {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  has(key: string): Promise<boolean>;
}

/**
 * Buduje klucz wyniku przez połączenie skrótu specyfikacji węzła ze skrótem jego danych wejściowych.
 *
 * @param specHash Skrót specyfikacji węzła.
 * @param inputHash Skrót danych wejściowych węzła.
 * @returns Klucz wyniku łączący oba skróty znakiem dwukropka.
 */
function resultKey(specHash: string, inputHash: string): string {
  return specHash + ":" + inputHash;
}

/**
 * Zwraca wynik zapamiętany pod kluczem, a w razie jego braku wykonuje obliczenie i zapisuje je.
 *
 * @param cache Pamięć wyników odczytywana i zapisywana pod kluczem.
 * @param key Klucz wyniku węzła.
 * @param run Obliczenie wykonywane, gdy wynik nie jest zapamiętany.
 * @returns Wynik zapamiętany albo świeżo obliczony i zapisany.
 * @remarks Funkcja zapisuje do pamięci wyłącznie wynik świeżo obliczony.
 */
async function resumeOrRun(
  cache: ResultCachePort,
  key: string,
  run: () => Promise<unknown>,
): Promise<unknown> {
  if (await cache.has(key)) return cache.get(key);
  const value = await run();
  await cache.set(key, value);
  return value;
}

export { resultKey, resumeOrRun };
export type { ResultCachePort };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
