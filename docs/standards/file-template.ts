// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           docs/standards/file-template.ts
// Responsibility:   Moduł file-template.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * ============================================================================
 *  Danaco Code — plik wzorcowy standardu dokumentacji produkcyjnej
 * ----------------------------------------------------------------------------
 *  Plik:           docs/standards/file-template.ts
 *  Moduł:          wzorzec nagłówka, dokumentacji symboli i stopki
 *  Odpowiedzialność:
 *                  Definiuje obowiązujący układ każdego pliku kodu produktu
 *                  Danaco Code: blok nagłówkowy, dokumentację każdego
 *                  publicznego symbolu oraz blok stopki. Plik służy jako
 *                  referencja dla przeglądu repozytorium i dla wszystkich
 *                  nowych plików tworzonych w projekcie.
 *  Zależności:     brak zależności runtime; plik ma charakter wyłącznie
 *                  wzorcowy i nie jest importowany przez kod produkcyjny.
 *  Autor:          Danaco Official — Danaco Agent [danaco-agent-5-0]
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

/**
 * Opis funkcji w rejestrze formalnym, pełnymi zdaniami i terminologią
 * inżynierską. Każdy publiczny symbol (moduł, klasa, funkcja, istotna sekcja)
 * otrzymuje opis celu, parametrów, wartości zwracanej oraz warunków błędu.
 *
 * @param base    Katalog bazowy, do którego dołączany jest podkatalog produktu.
 * @param product Nazwa podkatalogu produktu; wartość pochodzi z konfiguracji.
 * @returns       Złączona ścieżka katalogu produktu w postaci bezwzględnej.
 * @throws        Error, gdy katalog bazowy jest łańcuchem pustym — sytuacja
 *                taka oznacza brak wymaganej wartości konfiguracyjnej.
 */
export function productDirectory(base: string, product: string): string {
  if (base === "") throw new Error("Katalog bazowy jest wymagany w konfiguracji.");
  const separator = base.endsWith("/") ? "" : "/";
  return `${base}${separator}${product}`;
}

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
