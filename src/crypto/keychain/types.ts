// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/keychain/types
// Odpowiedzialność: Moduł definiuje wspólny kontrakt składu poświadczeń, który
//   implementują wszystkie backendy. Kontrakt obejmuje odczyt, zapis, usunięcie i
//   wyliczenie sekretów powiązanych z kontami.
// Zależności: brak zależności zewnętrznych; moduł zawiera wyłącznie deklarację typu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

/**
 * Wspólny kontrakt składu poświadczeń implementowany przez wszystkie backendy.
 * Każda operacja wiąże sekret z nazwą konta w obrębie ustalonej usługi.
 */
interface Keychain {
  /** Nazwa backendu realizującego kontrakt składu poświadczeń. */
  readonly backend: string;
  /**
   * Odczytuje sekret powiązany z kontem.
   *
   * @param account Nazwa konta, którego sekret jest odczytywany.
   * @returns Obietnica rozwiązywana sekretem albo wartością pominiętą, gdy konto nie
   *   ma zapisanego sekretu.
   */
  get(account: string): Promise<string | undefined>;
  /**
   * Zapisuje sekret powiązany z kontem, nadpisując istniejącą wartość.
   *
   * @param account Nazwa konta, dla którego zapisywany jest sekret.
   * @param secret Wartość sekretu do zapisania.
   * @returns Obietnica rozwiązywana po zapisaniu sekretu.
   */
  set(account: string, secret: string): Promise<void>;
  /**
   * Usuwa sekret powiązany z kontem.
   *
   * @param account Nazwa konta, którego sekret jest usuwany.
   * @returns Obietnica rozwiązywana wartością logiczną: prawda, gdy sekret istniał i
   *   został usunięty; fałsz, gdy konto nie miało zapisanego sekretu.
   */
  delete(account: string): Promise<boolean>;
  /**
   * Wylicza nazwy kont, dla których skład przechowuje sekrety.
   *
   * @returns Obietnica rozwiązywana listą nazw kont.
   */
  list(): Promise<string[]>;
}

export type { Keychain };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/keychain/types.
// ----------------------------------------------------------------------------
