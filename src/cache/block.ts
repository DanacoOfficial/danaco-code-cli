// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: block (sektor cache Danaco Code).
// Odpowiedzialność: moduł definiuje typy opisujące pojedynczy blok promptu poddawany
//   buforowaniu oraz dane wejściowe, z których taki blok powstaje. Model bloku obejmuje
//   jego rodzaj, przydział do segmentu trwałości, liczbę tokenów, skrót treści, znacznik
//   przypięcia oraz wiek wyrażony w liczbie tur.
// Zależności: moduł nie korzysta z zależności zewnętrznych ani wewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Segment trwałości, do którego przypisany jest blok promptu. Kolejne wartości typu oznaczają
 * segment najbardziej stabilny, segment pośredni oraz segment najbardziej zmienny.
 */
type Segment = "T0" | "T1" | "T2";

/**
 * Rodzaj bloku promptu wyznaczający jego pochodzenie: definicje narzędzi, konfiguracja
 * systemowa, materiał kontekstowy albo treść pojedynczej tury rozmowy.
 */
type BlockKind = "tool" | "system" | "context" | "turn";

/**
 * Blok promptu w postaci gotowej do analizy buforowania. Pole `id` zawiera identyfikator
 * bloku, `kind` jego rodzaj, `tokens` oszacowaną liczbę tokenów, `hash` skrót treści,
 * `segment` przydzielony segment trwałości, `pinned` znacznik przypięcia wykluczający
 * usunięcie, a `age` wiek bloku wyrażony w liczbie tur.
 */
interface Block {
  id: string;
  kind: BlockKind;
  tokens: number;
  hash: string;
  segment: Segment;
  pinned: boolean;
  age: number;
}

/**
 * Dane wejściowe, z których powstaje blok promptu. Pole `id` zawiera identyfikator bloku,
 * `kind` jego rodzaj, `text` treść podlegającą oszacowaniu i skrótowi, `age` opcjonalny wiek
 * w liczbie tur, a `pinned` opcjonalny znacznik przypięcia.
 */
interface BlockInput {
  id: string;
  kind: BlockKind;
  text: string;
  age?: number;
  pinned?: boolean;
}

export type { Block, BlockInput, BlockKind, Segment };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
