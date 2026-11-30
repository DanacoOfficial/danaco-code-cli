// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: auth/token-store (magazyn poświadczeń użytkownika Danaco).
// Odpowiedzialność: moduł przechowuje poświadczenia użytkownika Danaco na maszynie użytkownika:
//   albo tokeny logowania urządzenia (token dostępu, token odświeżania, termin ważności i dane
//   użytkownika), albo klucz dostępu do pracy bez przeglądarki. Zapis trafia do magazynu kluczy
//   systemu; gdy magazyn systemowy jest niedostępny, moduł zapisuje poświadczenia w pliku
//   zaszyfrowanym AES-256-GCM w katalogu konfiguracji użytkownika. Magazyn zawiera w danej chwili
//   tylko jeden rodzaj poświadczenia, więc zapis jednego rodzaju zastępuje drugi.
// Zależności: skład poświadczeń modułu crypto, ustawienia kryptografii, katalogi użytkownika
//   z modułu config oraz klasa błędu produktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { join } from "node:path";
import type { EnvSource } from "../config/env.ts";
import { resolvePlatformPaths } from "../config/platform.ts";
import { EncryptedFileKeychain, createKeychain } from "../crypto/keychain/index.ts";
import type { Keychain, KeychainDeps } from "../crypto/keychain/index.ts";
import { resolveCryptoConfig } from "../crypto/settings.ts";
import { DanacoError } from "../shared/index.ts";

/** Ten opis zawiera dane użytkownika zwracane przez interfejs danaco-code. */
interface UserProfile {
  id: string;
  email: string;
  name: string;
  plan: string;
}

/** Ten opis zawiera tokeny logowania urządzenia wraz z terminem ważności tokenu dostępu w milisekundach. */
interface StoredLogin {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: UserProfile | null;
}

/** Ten opis zawiera zawartość magazynu: tokeny logowania albo klucz dostępu, nigdy oba naraz. */
interface StoredCredentials {
  login?: StoredLogin;
  accessKey?: string;
}

/** Ten interfejs opisuje magazyn poświadczeń użytkownika Danaco. */
interface TokenStore {
  /** Pole zawiera opis miejsca zapisu, na przykład nazwę składu albo ścieżkę pliku. */
  location(): string;
  read(): Promise<StoredCredentials>;
  write(credentials: StoredCredentials): Promise<void>;
  clear(): Promise<void>;
}

/** Stała zawiera nazwę konta, pod którą poświadczenia trafiają do składu. */
const KEYCHAIN_ACCOUNT = "danaco-code-user";

/** Stała zawiera nazwę pliku zaszyfrowanego składu zastępczego w katalogu konfiguracji. */
const ENCRYPTED_FILE_NAME = "credentials.enc";

/** Funkcja sprawdza, że wartość jest obiektem o kształcie zapisanego logowania. */
function isStoredLogin(value: unknown): value is StoredLogin {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record["accessToken"] === "string" && typeof record["refreshToken"] === "string" && typeof record["expiresAt"] === "number";
}

/** Funkcja zamienia zapisany tekst JSON na poświadczenia; tekst uszkodzony daje pusty zbiór. */
function parseCredentials(raw: string | undefined): StoredCredentials {
  if (raw === undefined || raw === "") return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const record = parsed as Record<string, unknown>;
    if (isStoredLogin(record["login"])) return { login: record["login"] };
    if (typeof record["accessKey"] === "string" && record["accessKey"] !== "") return { accessKey: record["accessKey"] };
    return {};
  } catch {
    return {};
  }
}

/** Ta klasa zapisuje poświadczenia w składzie podstawowym, a po jego awarii w składzie zaszyfrowanym. */
class KeychainTokenStore implements TokenStore {
  readonly #primary: Keychain;
  readonly #fallback: Keychain;
  #degraded = false;

  constructor(primary: Keychain, fallback: Keychain) {
    this.#primary = primary;
    this.#fallback = fallback;
  }

  location(): string {
    return this.#degraded ? this.#fallback.backend : this.#primary.backend;
  }

  async read(): Promise<StoredCredentials> {
    if (!this.#degraded) {
      try {
        const value = await this.#primary.get(KEYCHAIN_ACCOUNT);
        if (value !== undefined) return parseCredentials(value);
      } catch {
        this.#degraded = true;
      }
    }
    try {
      return parseCredentials(await this.#fallback.get(KEYCHAIN_ACCOUNT));
    } catch (cause) {
      throw new DanacoError("ERR_CREDENTIALS_UNREADABLE", "magazyn poświadczeń Danaco jest nieczytelny", { cause });
    }
  }

  async write(credentials: StoredCredentials): Promise<void> {
    const raw = JSON.stringify(credentials);
    if (!this.#degraded) {
      try {
        await this.#primary.set(KEYCHAIN_ACCOUNT, raw);
        await this.#fallback.delete(KEYCHAIN_ACCOUNT).catch(() => false);
        return;
      } catch {
        this.#degraded = true;
      }
    }
    await this.#fallback.set(KEYCHAIN_ACCOUNT, raw);
  }

  async clear(): Promise<void> {
    await this.#primary.delete(KEYCHAIN_ACCOUNT).catch(() => false);
    await this.#fallback.delete(KEYCHAIN_ACCOUNT).catch(() => false);
  }
}

/** Ten opis zawiera zależności fabryki magazynu; testy podstawiają własne składy. */
interface TokenStoreOptions {
  env: EnvSource;
  home?: string;
  keychain?: Keychain;
  fallback?: Keychain;
  deps?: KeychainDeps;
}

/**
 * Funkcja tworzy magazyn poświadczeń użytkownika. Skład podstawowy wynika z ustawień kryptografii
 * (domyślnie skład systemu operacyjnego), a skład zastępczy to plik zaszyfrowany w katalogu
 * konfiguracji użytkownika, który wskazuje DANACO_CODE_CONFIG_DIR albo katalog platformy.
 */
function createTokenStore(options: TokenStoreOptions): TokenStore {
  const configHome = resolvePlatformPaths({ env: options.env, ...(options.home !== undefined ? { homeDir: options.home } : {}) }).configHome;
  const primary = options.keychain ?? createKeychain(resolveCryptoConfig(options.env), options.deps ?? {});
  const fallback = options.fallback ?? new EncryptedFileKeychain(join(configHome, ENCRYPTED_FILE_NAME));
  return new KeychainTokenStore(primary, fallback);
}

export { ENCRYPTED_FILE_NAME, KEYCHAIN_ACCOUNT, KeychainTokenStore, createTokenStore, parseCredentials };
export type { StoredCredentials, StoredLogin, TokenStore, TokenStoreOptions, UserProfile };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
