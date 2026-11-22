// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prefix (sektor cache Danaco Code).
// Odpowiedzialność: moduł wyznacza skrót pojedynczego bloku oraz łańcuch skrótów prefiksów,
//   w którym skrót każdej pozycji zależy od skrotu poprzedniej, co odwzorowuje sposób
//   dopasowywania prefiksów przez mechanizm buforowania modelu.
// Zależności: typ `Block` z modułu opisu bloku, typ `HashName` z modułu konfiguracji sektora
//   oraz wbudowany mechanizm skrótów środowiska wykonawczego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Block } from "./block.ts";
import type { HashName } from "./keys.ts";

/**
 * Interfejs funkcji skrótu. Metoda `hash` zwraca szesnastkowy skrót przekazanego tekstu.
 */
interface Hasher {
  hash(text: string): string;
}

/**
 * Węzeł łańcucha prefiksów. Pole `index` zawiera pozycję bloku w sekwencji, `blockHash` skrót
 * samego bloku, `prefixHash` skumulowany skrót prefiksu obejmującego bloki do tej pozycji
 * włącznie, a `tokens` łączną liczbę tokenów prefiksu.
 */
interface PrefixNode {
  index: number;
  blockHash: string;
  prefixHash: string;
  tokens: number;
}

/** Separator rozdzielający składniki tekstu kanonicznego przed obliczeniem skrótu. */
const SEPARATOR = "\u0000";

/**
 * Tworzy funkcję skrótu opartą na wskazanym algorytmie.
 *
 * @param name Nazwa algorytmu skrótu; wartość inna niż `blake2b256` oznacza algorytm `sha256`.
 * @returns Funkcja skrótu zwracająca wynik w postaci szesnastkowej.
 */
function createHasher(name: HashName): Hasher {
  const algorithm = name === "blake2b256" ? "blake2b256" : "sha256";
  return {
    hash(text) {
      const hasher = new Bun.CryptoHasher(algorithm);
      hasher.update(text);
      return hasher.digest("hex");
    },
  };
}

/**
 * Składa kanoniczną reprezentację bloku z jego rodzaju i treści rozdzielonych separatorem.
 *
 * @param kind Rodzaj bloku w postaci tekstowej.
 * @param text Treść bloku.
 * @returns Tekst kanoniczny poddawany następnie obliczeniu skrótu.
 */
function canonical(kind: string, text: string): string {
  return kind + SEPARATOR + text;
}

/**
 * Wyznacza skrót bloku na podstawie jego kanonicznej reprezentacji.
 *
 * @param hasher Funkcja skrótu stosowana do obliczenia wyniku.
 * @param kind Rodzaj bloku w postaci tekstowej.
 * @param text Treść bloku.
 * @returns Szesnastkowy skrót kanonicznej reprezentacji bloku.
 */
function blockHash(hasher: Hasher, kind: string, text: string): string {
  return hasher.hash(canonical(kind, text));
}

/**
 * Buduje łańcuch skrótów prefiksów dla sekwencji bloków. Skrót każdej pozycji zależy od skrotu
 * prefiksu poprzedzającego, dlatego zmiana dowolnego bloku unieważnia skróty wszystkich pozycji
 * następujących po nim.
 *
 * @param hasher Funkcja skrótu stosowana do kolejnych pozycji łańcucha.
 * @param blocks Uporządkowana sekwencja bloków promptu.
 * @returns Lista węzłów prefiksów z narastającym skrótem oraz łączną liczbą tokenów.
 */
function prefixChain(hasher: Hasher, blocks: readonly Block[]): PrefixNode[] {
  const chain: PrefixNode[] = [];
  let running = "";
  let tokens = 0;
  blocks.forEach((block, index) => {
    running = hasher.hash(running + SEPARATOR + block.hash);
    tokens += block.tokens;
    chain.push({ index, blockHash: block.hash, prefixHash: running, tokens });
  });
  return chain;
}

export { blockHash, createHasher, prefixChain };
export type { Hasher, PrefixNode };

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
