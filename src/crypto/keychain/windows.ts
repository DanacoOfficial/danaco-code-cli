// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/keychain/windows
// Odpowiedzialność: Moduł realizuje backend składu poświadczeń dla systemu Windows.
//   Sekret jest szyfrowany mechanizmem DPAPI w zakresie konta bieżącego użytkownika przy
//   użyciu powłoki PowerShell, a powstały szyfrogram jest przechowywany w backendzie
//   plikowym. Rozwiązanie zapewnia odczyt zapisanego sekretu w postaci jawnej.
// Zależności: domyślny wykonawca poleceń oraz kontrakt składu poświadczeń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { spawnCommand } from "../command.ts";
import type { CommandRunner } from "../command.ts";
import type { Keychain } from "./types.ts";

/** Skrypt powłoki szyfrujący mechanizmem DPAPI dane przekazane zmienną środowiskową i zwracający szyfrogram w kodowaniu Base64. */
const PROTECT = "$b=[Convert]::FromBase64String($env:DANACO_KC_INPUT);[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))";
/** Skrypt powłoki odszyfrowujący mechanizmem DPAPI szyfrogram przekazany zmienną środowiskową i zwracający dane jawne w kodowaniu Base64. */
const UNPROTECT = "$b=[Convert]::FromBase64String($env:DANACO_KC_INPUT);[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))";

/**
 * Opcje backendu Windows: wstrzykiwany wykonawca poleceń oraz nazwa powłoki PowerShell.
 */
interface WindowsKeychainOptions {
  runner?: CommandRunner;
  powershellBin?: string;
}

/**
 * Buduje kopię zmiennych środowiskowych procesu z pominięciem wartości nieustawionych,
 * aby przekazać powłoce pełne środowisko uzupełnione o dane wejściowe operacji.
 *
 * @returns Odwzorowanie nazw zmiennych środowiskowych na ich wartości.
 */
function inheritedEnv(): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) result[key] = value;
  return result;
}

/**
 * Backend składu poświadczeń dla systemu Windows. Szyfruje sekret mechanizmem DPAPI
 * przez powłokę PowerShell i deleguje przechowywanie szyfrogramu do backendu plikowego.
 */
class WindowsKeychain implements Keychain {
  /** Nazwa backendu realizującego kontrakt składu poświadczeń. */
  readonly backend = "windows";
  readonly #store: Keychain;
  readonly #runner: CommandRunner;
  readonly #bin: string;
  /**
   * Tworzy backend Windows nad wskazanym składem przechowującym szyfrogramy.
   *
   * @param store Backend przechowujący szyfrogramy sekretów.
   * @param options Opcje z wykonawcą poleceń i nazwą powłoki PowerShell.
   */
  constructor(store: Keychain, options: WindowsKeychainOptions = {}) {
    this.#store = store;
    this.#runner = options.runner ?? spawnCommand;
    this.#bin = options.powershellBin ?? "powershell";
  }
  /**
   * Uruchamia skrypt DPAPI w powłoce PowerShell, przekazując dane wejściowe zmienną
   * środowiskową i odczytując wynik z wyjścia standardowego.
   *
   * @param script Skrypt powłoki szyfrujący albo odszyfrowujący dane.
   * @param inputBase64 Dane wejściowe w kodowaniu Base64.
   * @returns Obietnica rozwiązywana wynikiem operacji w kodowaniu Base64.
   * @throws Błąd, gdy powłoka zgłosi niepowodzenie operacji DPAPI.
   */
  async #dpapi(script: string, inputBase64: string): Promise<string> {
    const env = inheritedEnv();
    env.DANACO_KC_INPUT = inputBase64;
    const outcome = await this.#runner({ argv: [this.#bin, "-NoProfile", "-NonInteractive", "-Command", script], env });
    if (outcome.exitCode !== 0) throw new Error("PowerShell DPAPI nie powiodło się: " + outcome.stderr.trim());
    return outcome.stdout.trim();
  }
  /**
   * Szyfruje sekret mechanizmem DPAPI i zapisuje powstały szyfrogram w backendzie plikowym.
   *
   * @param account Nazwa konta, dla którego zapisywany jest sekret.
   * @param secret Wartość sekretu do zaszyfrowania i zapisania.
   * @returns Obietnica rozwiązywana po zapisaniu szyfrogramu.
   * @throws Błąd, gdy operacja szyfrowania DPAPI zawiedzie.
   */
  async set(account: string, secret: string): Promise<void> {
    const cipher = await this.#dpapi(PROTECT, Buffer.from(secret, "utf8").toString("base64"));
    await this.#store.set(account, cipher);
  }
  /**
   * Odczytuje szyfrogram z backendu plikowego i zwraca odszyfrowany sekret.
   *
   * @param account Nazwa konta, którego sekret jest odczytywany.
   * @returns Obietnica rozwiązywana odszyfrowanym sekretem albo wartością pominiętą,
   *   gdy backend nie przechowuje szyfrogramu dla konta.
   * @throws Błąd, gdy operacja odszyfrowania DPAPI zawiedzie.
   */
  async get(account: string): Promise<string | undefined> {
    const cipher = await this.#store.get(account);
    if (cipher === undefined) return undefined;
    const plainBase64 = await this.#dpapi(UNPROTECT, cipher);
    return Buffer.from(plainBase64, "base64").toString("utf8");
  }
  /**
   * Usuwa szyfrogram sekretu powiązany z kontem z backendu plikowego.
   *
   * @param account Nazwa konta, którego sekret jest usuwany.
   * @returns Obietnica rozwiązywana wartością logiczną zwróconą przez backend plikowy.
   */
  async delete(account: string): Promise<boolean> {
    return this.#store.delete(account);
  }
  /**
   * Wylicza nazwy kont przechowywanych w backendzie plikowym.
   *
   * @returns Obietnica rozwiązywana listą nazw kont.
   */
  async list(): Promise<string[]> {
    return this.#store.list();
  }
}

export { WindowsKeychain };
export type { WindowsKeychainOptions };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/keychain/windows.
// ----------------------------------------------------------------------------
