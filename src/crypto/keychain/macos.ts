// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/keychain/macos
// Odpowiedzialność: Moduł realizuje backend składu poświadczeń dla systemu macOS w
//   oparciu o systemowe narzędzie security, które zarządza hasłami ogólnego przeznaczenia.
//   Listę kont powiązanych z usługą moduł odczytuje ze zrzutu składu poświadczeń.
// Zależności: domyślny wykonawca poleceń oraz kontrakt składu poświadczeń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { spawnCommand } from "../command.ts";
import type { CommandRunner } from "../command.ts";
import type { Keychain } from "./types.ts";

/**
 * Backend składu poświadczeń dla systemu macOS wykorzystujący narzędzie security.
 * Sekrety są wiązane z kontami w obrębie wskazanej usługi.
 */
class MacosKeychain implements Keychain {
  /** Nazwa backendu realizującego kontrakt składu poświadczeń. */
  readonly backend = "macos";
  readonly #service: string;
  readonly #runner: CommandRunner;
  /**
   * Tworzy backend macOS związany ze wskazaną usługą.
   *
   * @param service Nazwa usługi, w obrębie której przechowywane są sekrety.
   * @param runner Wykonawca poleceń; domyślnie domyślny wykonawca modułu.
   */
  constructor(service: string, runner: CommandRunner = spawnCommand) {
    this.#service = service;
    this.#runner = runner;
  }
  /**
   * Odczytuje sekret powiązany z kontem przez wyszukanie hasła ogólnego przeznaczenia.
   *
   * @param account Nazwa konta, którego sekret jest odczytywany.
   * @returns Obietnica rozwiązywana sekretem albo wartością pominiętą, gdy wyszukanie
   *   zakończy się niepowodzeniem.
   */
  async get(account: string): Promise<string | undefined> {
    const outcome = await this.#runner({ argv: ["security", "find-generic-password", "-s", this.#service, "-a", account, "-w"] });
    return outcome.exitCode === 0 ? outcome.stdout.replace(/\n$/, "") : undefined;
  }
  /**
   * Zapisuje sekret powiązany z kontem, nadpisując istniejące hasło ogólnego przeznaczenia.
   *
   * @param account Nazwa konta, dla którego zapisywany jest sekret.
   * @param secret Wartość sekretu do zapisania.
   * @returns Obietnica rozwiązywana po zapisaniu sekretu.
   * @throws Błąd, gdy narzędzie security zgłosi niepowodzenie zapisu.
   */
  async set(account: string, secret: string): Promise<void> {
    const outcome = await this.#runner({ argv: ["security", "add-generic-password", "-U", "-s", this.#service, "-a", account, "-w", secret] });
    if (outcome.exitCode !== 0) throw new Error("security add-generic-password nie powiodło się: " + outcome.stderr.trim());
  }
  /**
   * Usuwa hasło ogólnego przeznaczenia powiązane z kontem.
   *
   * @param account Nazwa konta, którego sekret jest usuwany.
   * @returns Obietnica rozwiązywana wartością logiczną: prawda, gdy narzędzie usunęło
   *   sekret; fałsz w przeciwnym razie.
   */
  async delete(account: string): Promise<boolean> {
    return (await this.#runner({ argv: ["security", "delete-generic-password", "-s", this.#service, "-a", account] })).exitCode === 0;
  }
  /**
   * Wylicza nazwy kont związanych z usługą na podstawie zrzutu składu poświadczeń.
   *
   * @returns Obietnica rozwiązywana listą nazw kont powiązanych z usługą.
   */
  async list(): Promise<string[]> {
    const outcome = await this.#runner({ argv: ["security", "dump-keychain"] });
    const accounts: string[] = [];
    for (const chunk of outcome.stdout.split(/^keychain: /m)) {
      if (/"svce"<blob>="([^"]*)"/.exec(chunk)?.[1] !== this.#service) continue;
      const account = /"acct"<blob>="([^"]*)"/.exec(chunk)?.[1];
      if (account !== undefined && account !== "") accounts.push(account);
    }
    return accounts;
  }
}

export { MacosKeychain };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/keychain/macos.
// ----------------------------------------------------------------------------
