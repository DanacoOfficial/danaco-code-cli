// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: auth/user-credential (poświadczenie użytkownika Danaco).
// Odpowiedzialność: moduł wybiera poświadczenie, którym Code CLI uwierzytelnia się wobec interfejsu
//   danaco-code. Ten sam token służy do żądań modeli, programów Danaco, przekazywania plików i
//   pobierania komponentów. Źródła w kolejności pierwszeństwa: zmienna DANACO_ACCESS_KEY, plik
//   wskazany zmienną DANACO_ACCESS_KEY_FILE, klucz dostępu zapisany w magazynie poświadczeń oraz
//   logowanie urządzenia zapisane w magazynie. Token logowania jest odnawiany przed wygaśnięciem,
//   a odnowienie jest wykonywane przez jedno żądanie nawet przy wielu równoległych odczytach.
// Zależności: magazyn poświadczeń, klient logowania urządzenia, katalogi użytkownika, zegar systemowy
//   i klasa błędu produktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import type { EnvSource } from "../config/env.ts";
import { DanacoError } from "../shared/index.ts";
import { refreshLogin } from "./device-login.ts";
import type { HttpFetch } from "./device-login.ts";
import { createTokenStore } from "./token-store.ts";
import type { StoredLogin, TokenStore } from "./token-store.ts";

/** Ten typ wylicza źródła poświadczenia: zmienną, plik, klucz w magazynie oraz logowanie urządzenia. */
type UserCredentialSource = "access-key-env" | "access-key-file" | "access-key-store" | "login";

/** Stała zawiera najdłuższy dopuszczalny klucz dostępu w znakach. */
const MAX_ACCESS_KEY_LENGTH = 512;

/** Stała zawiera domyślny zapas czasu w sekundach, z jakim token logowania jest odnawiany przed wygaśnięciem. */
const DEFAULT_REFRESH_MARGIN_SECONDS = 300;

/** Stała zawiera komunikat o wygasłym logowaniu, które wymaga ponownego zalogowania. */
const LOGIN_REQUIRED_MESSAGE = "sesja logowania Danaco wygasła: zaloguj się ponownie poleceniem `danaco-code login`";

/**
 * Ten interfejs opisuje poświadczenie użytkownika Danaco. Metoda `getToken` zwraca aktualny token i
 * odnawia go, gdy token logowania zbliża się do wygaśnięcia; metoda `invalidate` zgłasza, że interfejs
 * odrzucił bieżący token, więc kolejny odczyt odnawia token logowania. Klucz dostępu nie wygasa,
 * dlatego jego unieważnienie nie ma skutku.
 */
interface DanacoUserCredential {
  readonly kind: "danaco-user";
  readonly source: UserCredentialSource;
  readonly usesTokenCache: boolean;
  getToken(): Promise<string>;
  invalidate(): void;
}

/** Ten opis zawiera zależności wyboru źródła: magazyn, katalog domowy, odczyt pliku, sieć i zegar. */
interface UserCredentialDeps {
  store?: TokenStore;
  home?: string;
  readFile?: (path: string) => string;
  fetch?: HttpFetch;
  now?: () => number;
}

/**
 * Funkcja sprawdza poprawność klucza dostępu: niepusty, jednowierszowy, bez białych znaków, ze znaków
 * drukowalnych ASCII i nie dłuższy niż limit. Komunikat błędu nigdy nie zawiera klucza.
 *
 * @throws DanacoError o kodzie ACCESS_KEY_INVALID, gdy klucz nie spełnia warunków.
 */
function validateAccessKey(key: string): string {
  if (key === "" || key.length > MAX_ACCESS_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key)) {
    throw new DanacoError("ACCESS_KEY_INVALID", `The access key is invalid: it must be a single token of 1 to ${MAX_ACCESS_KEY_LENGTH} printable ASCII characters without spaces.`);
  }
  return key;
}

/** Funkcja tworzy poświadczenie ze stałego klucza dostępu. */
function credentialFromKey(key: string, source: UserCredentialSource): DanacoUserCredential {
  return { kind: "danaco-user", source, usesTokenCache: false, getToken: async () => key, invalidate() {} };
}

/** Funkcja odczytuje zapas czasu odnawiania z DANACO_AUTH_REFRESH_MARGIN_SECONDS albo zwraca wartość domyślną. */
function refreshMarginMs(env: EnvSource): number {
  const configured = Number(env["DANACO_AUTH_REFRESH_MARGIN_SECONDS"]);
  return (Number.isFinite(configured) && configured >= 0 && env["DANACO_AUTH_REFRESH_MARGIN_SECONDS"] !== undefined ? configured : DEFAULT_REFRESH_MARGIN_SECONDS) * 1000;
}

/** Ta klasa przechowuje tokeny logowania urządzenia i odnawia token dostępu przed wygaśnięciem. */
class LoginCredential implements DanacoUserCredential {
  readonly kind = "danaco-user";
  readonly source = "login";
  readonly usesTokenCache = true;
  readonly #env: EnvSource;
  readonly #store: TokenStore;
  readonly #fetch: HttpFetch | undefined;
  readonly #now: () => number;
  #current: StoredLogin;
  #forced = false;
  #refreshing: Promise<string> | undefined;

  constructor(env: EnvSource, store: TokenStore, login: StoredLogin, deps: Pick<UserCredentialDeps, "fetch" | "now">) {
    this.#env = env;
    this.#store = store;
    this.#current = login;
    this.#fetch = deps.fetch;
    this.#now = deps.now ?? Date.now;
  }

  /** Metoda zwraca token dostępu; token bliski wygaśnięcia albo odrzucony przez interfejs jest najpierw odnawiany. */
  async getToken(): Promise<string> {
    const fresh = this.#current.expiresAt - refreshMarginMs(this.#env) > this.#now();
    if (fresh && !this.#forced) return this.#current.accessToken;
    this.#refreshing ??= this.#refresh().finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  }

  invalidate(): void {
    this.#forced = true;
  }

  /** Metoda przejmuje tokeny odnowione przez inny proces, a w przeciwnym razie odnawia je przez interfejs. */
  async #refresh(): Promise<string> {
    const stored = (await this.#store.read()).login;
    const margin = refreshMarginMs(this.#env);
    if (stored !== undefined && stored.accessToken !== this.#current.accessToken && stored.expiresAt - margin > this.#now()) {
      this.#current = stored;
      this.#forced = false;
      return stored.accessToken;
    }
    const base = stored ?? this.#current;
    const outcome = await refreshLogin(this.#env, base, this.#fetch, this.#now);
    if (outcome.kind === "rejected") {
      await this.#store.clear();
      throw new DanacoError("ERR_LOGIN_EXPIRED", LOGIN_REQUIRED_MESSAGE);
    }
    await this.#store.write({ login: outcome.login });
    this.#current = outcome.login;
    this.#forced = false;
    return outcome.login.accessToken;
  }
}

/**
 * Funkcja odczytuje klucz z pliku wskazanego zmienną DANACO_ACCESS_KEY_FILE. Błąd odczytu i pusty plik
 * kończą się jawnym błędem z nazwą zmiennej, bez treści klucza.
 */
function readAccessKeyFile(path: string, readFile: (path: string) => string): string {
  let content: string;
  try {
    content = readFile(path);
  } catch {
    throw new DanacoError("ACCESS_KEY_FILE_UNREADABLE", `The file named by DANACO_ACCESS_KEY_FILE cannot be read: ${path}`);
  }
  const key = content.trim();
  if (key === "") throw new DanacoError("ACCESS_KEY_FILE_EMPTY", `The file named by DANACO_ACCESS_KEY_FILE holds no access key: ${path}`);
  return validateAccessKey(key);
}

/** Funkcja otwiera magazyn poświadczeń dla środowiska; zależności testowe mogą go podmienić. */
function openStore(env: EnvSource, deps: UserCredentialDeps): TokenStore {
  return deps.store ?? createTokenStore({ env, ...(deps.home !== undefined ? { home: deps.home } : {}) });
}

/**
 * Funkcja wybiera poświadczenie użytkownika Danaco w kolejności: zmienna DANACO_ACCESS_KEY, plik z
 * DANACO_ACCESS_KEY_FILE, klucz dostępu z magazynu, logowanie urządzenia z magazynu.
 *
 * @returns Poświadczenie albo wartość null, gdy żadne źródło nie zawiera poświadczenia.
 * @throws DanacoError, gdy wskazane źródło zawiera niepoprawny klucz albo jest nieczytelne.
 */
async function resolveUserCredential(env: EnvSource, deps: UserCredentialDeps = {}): Promise<DanacoUserCredential | null> {
  const fromEnv = env["DANACO_ACCESS_KEY"]?.trim();
  if (fromEnv) return credentialFromKey(validateAccessKey(fromEnv), "access-key-env");
  const file = env["DANACO_ACCESS_KEY_FILE"]?.trim();
  if (file) return credentialFromKey(readAccessKeyFile(file, deps.readFile ?? ((path) => readFileSync(path, "utf8"))), "access-key-file");
  const store = openStore(env, deps);
  const stored = await store.read();
  if (stored.accessKey !== undefined) return credentialFromKey(validateAccessKey(stored.accessKey), "access-key-store");
  if (stored.login !== undefined) return new LoginCredential(env, store, stored.login, deps);
  return null;
}

/**
 * Funkcja zapisuje klucz dostępu w magazynie poświadczeń; zapis zastępuje zapisane logowanie.
 *
 * @returns Opis miejsca zapisu, bez klucza.
 * @throws DanacoError o kodzie ACCESS_KEY_INVALID, gdy klucz jest niepoprawny.
 */
async function storeAccessKey(key: string, env: EnvSource, deps: UserCredentialDeps = {}): Promise<string> {
  const store = openStore(env, deps);
  await store.write({ accessKey: validateAccessKey(key) });
  return store.location();
}

export type { DanacoUserCredential, UserCredentialDeps, UserCredentialSource };
export {
  DEFAULT_REFRESH_MARGIN_SECONDS,
  LOGIN_REQUIRED_MESSAGE,
  LoginCredential,
  MAX_ACCESS_KEY_LENGTH,
  credentialFromKey,
  openStore,
  readAccessKeyFile,
  resolveUserCredential,
  storeAccessKey,
  validateAccessKey,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
