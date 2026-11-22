// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/keychain/libsecret
// Odpowiedzialność: Moduł realizuje backend składu poświadczeń dla systemu Linux w
//   oparciu o narzędzie secret-tool współpracujące z usługą secret-service. Sekret jest
//   przekazywany narzędziu przez wejście standardowe. Brak narzędzia jest zgłaszany
//   błędem niedostępności, co pozwala warstwie doboru backendu zdegradować wybór do pliku.
// Zależności: domyślny wykonawca poleceń, błąd niedostępności składu poświadczeń oraz
//   kontrakt składu poświadczeń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { spawnCommand } from "../command.ts";
import { KeychainUnavailableError } from "../errors.ts";
import type { CommandRunner } from "../command.ts";
import type { Keychain } from "./types.ts";

/** Nazwa atrybutu narzędzia secret-tool identyfikującego usługę. */
const SERVICE_ATTRIBUTE = "service";
/** Nazwa atrybutu narzędzia secret-tool identyfikującego konto. */
const ACCOUNT_ATTRIBUTE = "account";

/**
 * Backend składu poświadczeń dla systemu Linux wykorzystujący narzędzie secret-tool.
 * Sekrety są wiązane z kontami w obrębie wskazanej usługi.
 */
class LibsecretKeychain implements Keychain {
  /** Nazwa backendu realizującego kontrakt składu poświadczeń. */
  readonly backend = "libsecret";
  readonly #service: string;
  readonly #runner: CommandRunner;
  readonly #bin: string;
  /**
   * Tworzy backend Linux związany ze wskazaną usługą.
   *
   * @param service Nazwa usługi, w obrębie której przechowywane są sekrety.
   * @param runner Wykonawca poleceń; domyślnie domyślny wykonawca modułu.
   * @param bin Nazwa narzędzia secret-tool; domyślnie "secret-tool".
   */
  constructor(service: string, runner: CommandRunner = spawnCommand, bin = "secret-tool") {
    this.#service = service;
    this.#runner = runner;
    this.#bin = bin;
  }
  /**
   * Uruchamia narzędzie secret-tool z podanymi argumentami i opcjonalnym wejściem
   * standardowym, tłumacząc brak narzędzia na błąd niedostępności składu poświadczeń.
   *
   * @param argv Lista argumentów wywołania narzędzia.
   * @param stdin Opcjonalna treść wejścia standardowego.
   * @returns Obietnica rozwiązywana wynikiem wywołania narzędzia.
   * @throws KeychainUnavailableError, gdy narzędzie jest niedostępne (błąd ENOENT).
   * @throws Błąd źródłowy, gdy wywołanie zawiedzie z innej przyczyny.
   */
  async #run(argv: string[], stdin?: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    try {
      return await this.#runner(stdin === undefined ? { argv } : { argv, stdin });
    } catch (cause) {
      if (String(cause).includes("ENOENT")) throw new KeychainUnavailableError("libsecret", "secret-tool niedostępne", { cause });
      throw cause;
    }
  }
  /**
   * Odczytuje sekret powiązany z kontem przez wyszukanie go w usłudze secret-service.
   *
   * @param account Nazwa konta, którego sekret jest odczytywany.
   * @returns Obietnica rozwiązywana sekretem albo wartością pominiętą, gdy wyszukanie
   *   zakończy się niepowodzeniem.
   */
  async get(account: string): Promise<string | undefined> {
    const outcome = await this.#run([this.#bin, "lookup", SERVICE_ATTRIBUTE, this.#service, ACCOUNT_ATTRIBUTE, account]);
    return outcome.exitCode === 0 ? outcome.stdout.replace(/\n$/, "") : undefined;
  }
  /**
   * Zapisuje sekret powiązany z kontem w usłudze secret-service.
   *
   * @param account Nazwa konta, dla którego zapisywany jest sekret.
   * @param secret Wartość sekretu do zapisania.
   * @returns Obietnica rozwiązywana po zapisaniu sekretu.
   * @throws Błąd, gdy narzędzie secret-tool zgłosi niepowodzenie zapisu.
   */
  async set(account: string, secret: string): Promise<void> {
    const outcome = await this.#run([this.#bin, "store", "--label", account, SERVICE_ATTRIBUTE, this.#service, ACCOUNT_ATTRIBUTE, account], secret);
    if (outcome.exitCode !== 0) throw new Error("secret-tool store nie powiodło się: " + outcome.stderr.trim());
  }
  /**
   * Usuwa sekret powiązany z kontem z usługi secret-service.
   *
   * @param account Nazwa konta, którego sekret jest usuwany.
   * @returns Obietnica rozwiązywana wartością logiczną: prawda, gdy narzędzie usunęło
   *   sekret; fałsz w przeciwnym razie.
   */
  async delete(account: string): Promise<boolean> {
    return (await this.#run([this.#bin, "clear", SERVICE_ATTRIBUTE, this.#service, ACCOUNT_ATTRIBUTE, account])).exitCode === 0;
  }
  /**
   * Wylicza nazwy kont związanych z usługą na podstawie wyniku wyszukiwania wszystkich
   * sekretów tej usługi.
   *
   * @returns Obietnica rozwiązywana listą nazw kont powiązanych z usługą.
   */
  async list(): Promise<string[]> {
    const outcome = await this.#run([this.#bin, "search", "--all", SERVICE_ATTRIBUTE, this.#service]);
    const accounts: string[] = [];
    for (const match of (outcome.stdout + "\n" + outcome.stderr).matchAll(/attribute\.account = (.+)/g)) if (match[1] !== undefined) accounts.push(match[1].trim());
    return accounts;
  }
}

export { LibsecretKeychain };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/keychain/libsecret.
// ----------------------------------------------------------------------------
