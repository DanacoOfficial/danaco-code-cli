// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: token-provider (sektor auth Danaco Code).
// Odpowiedzialność: moduł dostarcza implementacje dostawców tokenu uwierzytelnienia. Dostawca stały
//   zwraca niezmienną wartość tokenu, natomiast dostawca OAuth odświeża token przed jego
//   wygaśnięciem, wykonuje najwyżej jedno żądanie odświeżenia naraz oraz przyjmuje token odświeżony
//   w międzyczasie przez inny proces, korzystając z blokady międzyprocesowej.
// Zależności: typ błędu domeny i zegar systemowy ze sektora współdzielonego, funkcje oceny
//   poświadczeń, abstrakcja magazynu poświadczeń, klient OAuth, klasyfikacja unieważnień oraz
//   blokada odświeżenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { isDeadLogin, isExpiring, mergeCredentials } from "./credentials.ts";
import type { OAuthCredentials } from "./credentials.ts";
import type { CredentialStore } from "./store.ts";
import { OAuthClient, OAuthResponseError } from "./oauth.ts";
import { isRefreshTokenExpired } from "./revocation.ts";
import { acquireRefreshLock } from "./refresh-lock.ts";
import type { RefreshLockOptions } from "./refresh-lock.ts";

/**
 * Kontrakt dostawcy tokenu uwierzytelnienia. Pole `source` wskazuje nazwę źródła tokenu; metoda
 * `getToken` zwraca aktualny token, metoda `invalidate` wymusza odświeżenie, a metoda `expiresAt`
 * podaje znacznik czasu wygaśnięcia albo wartość null.
 */
interface TokenProvider {
  readonly source: string;
  getToken(): Promise<string>;
  invalidate(): void;
  expiresAt(): number | null;
}

/**
 * Dostawca tokenu zwracający stałą, przekazaną w konstruktorze wartość tokenu wraz z opcjonalnym
 * znacznikiem czasu wygaśnięcia.
 */
class StaticTokenProvider implements TokenProvider {
  readonly source: string;
  readonly #token: string;
  readonly #expiresAt: number | null;
  constructor(token: string, source: string, expiresAt: number | null = null) {
    this.#token = token;
    this.source = source;
    this.#expiresAt = expiresAt;
  }
  async getToken(): Promise<string> {
    return this.#token;
  }
  invalidate(): void {}
  expiresAt(): number | null {
    return this.#expiresAt;
  }
}

/**
 * Wynik próby odświeżenia tokenu OAuth: odświeżono, odświeżenie zbędne, brak tokenu odświeżenia,
 * znany martwy token odświeżenia, konto wstrzymane, niepowodzenie odświeżenia, zajęta blokada albo
 * błąd blokady.
 */
type RefreshOutcome =
  | "refreshed"
  | "not_needed"
  | "no_refresh_token"
  | "known_dead_refresh_token"
  | "account_on_hold"
  | "refresh_failed"
  | "lock_busy"
  | "lock_error";

/**
 * Opcje konfiguracji dostawcy tokenu OAuth: magazyn poświadczeń, klient OAuth, margines
 * wyprzedzenia wygaśnięcia, opcjonalny zegar i rejestrator oraz parametry blokady międzyprocesowej.
 */
interface OAuthTokenProviderOptions {
  store: CredentialStore;
  oauth: OAuthClient;
  marginMs: number;
  clock?: Clock;
  logger?: { warn(message: string): void; debug(message: string): void };
  /** Katalog blokady międzyprocesowej; bez niego odświeżanie chroni tylko blokada w procesie. */
  lockDirectory?: string;
  lockOptions?: RefreshLockOptions;
}

/**
 * Dostawca tokenu OAuth odświeżający token z wyprzedzeniem względem jego wygaśnięcia.
 *
 * Odświeżenie jest chronione blokadą w obrębie procesu oraz, gdy wskazano katalog blokady, blokadą
 * międzyprocesową. Po odpowiedzi o nieprawidłowym nadaniu token odświeżenia jest uznawany za
 * martwy, a zapisane logowanie zostaje wyczyszczone. Token odświeżony w międzyczasie przez inny
 * proces jest przyjmowany bez dodatkowego żądania.
 */
class OAuthTokenProvider implements TokenProvider {
  readonly source = "credentials-store";
  readonly deadRefreshTokens = new Set<string>();
  readonly onHoldRefreshTokens = new Set<string>();
  readonly #store: CredentialStore;
  readonly #oauth: OAuthClient;
  readonly #marginMs: number;
  readonly #clock: Clock;
  readonly #logger: OAuthTokenProviderOptions["logger"];
  #forceRefresh = false;
  #inflight: Promise<RefreshOutcome> | null = null;
  #lastExpiresAt: number | null = null;
  readonly #lockDirectory: string | undefined;
  readonly #lockOptions: RefreshLockOptions | undefined;
  constructor(options: OAuthTokenProviderOptions) {
    this.#lockDirectory = options.lockDirectory;
    this.#lockOptions = options.lockOptions;
    this.#store = options.store;
    this.#oauth = options.oauth;
    this.#marginMs = options.marginMs;
    this.#clock = options.clock ?? systemClock;
    this.#logger = options.logger;
  }
  /**
   * Zwraca aktualny token dostępu, odświeżając go, gdy jest bliski wygaśnięcia albo gdy wymuszono
   * odświeżenie.
   *
   * @returns Aktualny token dostępu.
   * @throws DanacoError o kodzie AUTH_NO_CREDENTIALS, gdy brak użytecznych poświadczeń, albo o
   *   kodzie zależnym od wyniku, gdy odświeżenie nie dostarczyło użytecznego tokenu.
   * @sideeffect Może wykonać żądanie odświeżenia i zapisać zaktualizowane poświadczenia.
   */
  async getToken(): Promise<string> {
    const current = await this.#current();
    if (!this.#forceRefresh && !isExpiring(current, this.#clock.now(), this.#marginMs)) return current.accessToken;
    const outcome = await this.refresh(this.#forceRefresh);
    const after = await this.#current();
    if (outcome === "refreshed" || outcome === "not_needed") return after.accessToken;
    throw new DanacoError(`AUTH_${outcome.toUpperCase()}`, `token refresh did not produce a usable token: ${outcome}`);
  }
  /**
   * Wymusza odświeżenie tokenu przy kolejnym pobraniu.
   *
   * @sideeffect Ustawia znacznik wymuszonego odświeżenia.
   */
  invalidate(): void {
    this.#forceRefresh = true;
  }
  /**
   * Zwraca znacznik czasu wygaśnięcia ostatnio odczytanych poświadczeń.
   *
   * @returns Znacznik czasu wygaśnięcia albo wartość null, gdy nie jest znany.
   */
  expiresAt(): number | null {
    return this.#lastExpiresAt;
  }

  /**
   * Równoległe wywołania korzystają z jednego żądania. Token zmieniony przez inny proces jest
   * uznawany za odświeżony, a błąd sieci zostawia dotychczasowe poświadczenia.
   */
  refresh(force = false): Promise<RefreshOutcome> {
    if (this.#inflight) return this.#inflight;
    this.#inflight = this.#refreshOnce(force).finally(() => {
      this.#inflight = null;
    });
    return this.#inflight;
  }

  async #current(): Promise<OAuthCredentials> {
    const stored = (await this.#store.read())?.danacoOauth;
    if (!stored || isDeadLogin(stored)) throw new DanacoError("AUTH_NO_CREDENTIALS", `no usable credentials in ${this.#store.path}`);
    this.#lastExpiresAt = stored.expiresAt;
    return stored;
  }

  async #refreshOnce(force: boolean): Promise<RefreshOutcome> {
    const current = await this.#current();
    const now = this.#clock.now();
    if (!force && !isExpiring(current, now, this.#marginMs)) return "not_needed";
    if (!current.refreshToken) return "no_refresh_token";
    if (this.deadRefreshTokens.has(current.refreshToken)) return "known_dead_refresh_token";
    if (this.onHoldRefreshTokens.has(current.refreshToken)) return "account_on_hold";
    if (this.#lockDirectory === undefined) return this.#exchange(current, now);
    return this.#refreshLocked(current, force, this.#lockDirectory);
  }

  /**
   * Pod blokadą magazyn jest czytany ponownie, bo inny proces mógł odświeżyć token w czasie
   * oczekiwania; wtedy wynik to `refreshed` bez żądania. Gdy blokady nie udało się zdobyć, nowy
   * token innego procesu też jest przyjmowany.
   */
  async #refreshLocked(entry: OAuthCredentials, force: boolean, directory: string): Promise<RefreshOutcome> {
    const lock = await acquireRefreshLock(directory, this.#lockOptions);
    if (!lock.acquired) {
      const latest = (await this.#store.read())?.danacoOauth;
      if (latest && latest.accessToken !== entry.accessToken && !isDeadLogin(latest)) {
        this.#forceRefresh = false;
        return "refreshed";
      }
      return lock.reason;
    }
    try {
      let locked: OAuthCredentials | undefined;
      try {
        locked = (await this.#store.readStrict())?.danacoOauth;
      } catch {
        return "lock_error";
      }
      if (!locked?.refreshToken) return "no_refresh_token";
      if (locked.accessToken !== entry.accessToken) {
        this.#forceRefresh = false;
        return "refreshed";
      }
      const now = this.#clock.now();
      if (!force && !isExpiring(locked, now, this.#marginMs)) return "not_needed";
      if (this.deadRefreshTokens.has(locked.refreshToken)) return "known_dead_refresh_token";
      if (this.onHoldRefreshTokens.has(locked.refreshToken)) return "account_on_hold";
      return await this.#exchange(locked, now);
    } finally {
      await lock.release();
    }
  }

  async #exchange(current: OAuthCredentials, now: number): Promise<RefreshOutcome> {
    const sent = current.refreshToken ?? "";
    try {
      const next = await this.#oauth.refresh(sent, { scopes: current.scopes });
      const merged = mergeCredentials(current, next, "refresh", now);
      await this.#store.compareAndWrite(sent, merged);
      this.#forceRefresh = false;
      return "refreshed";
    } catch (error) {
      const latest = (await this.#store.read())?.danacoOauth;
      if (latest && latest.accessToken !== current.accessToken && !isDeadLogin(latest)) {
        this.#forceRefresh = false;
        return "refreshed";
      }
      if (error instanceof OAuthResponseError && error.failure === "invalid_grant") {
        this.deadRefreshTokens.add(sent);
        await this.#clearDeadLogin(sent, isRefreshTokenExpired(error.body));
        return "known_dead_refresh_token";
      }
      if (error instanceof OAuthResponseError && error.failure === "account_on_hold") {
        this.onHoldRefreshTokens.add(sent);
        return "account_on_hold";
      }
      this.#logger?.debug(`OAuth refresh failed (expected): ${error instanceof Error ? error.message : String(error)}`);
      return "refresh_failed";
    }
  }

  async #clearDeadLogin(deadRefreshToken: string, timeLimit: boolean): Promise<void> {
    try {
      const stored = await this.#store.read();
      const current = stored?.danacoOauth;
      if (!current || current.refreshToken !== deadRefreshToken) return;
      const cleared: OAuthCredentials = { ...current, refreshToken: "", accessToken: "", expiresAt: 0 };
      if (timeLimit) cleared.loginEnded = "time_limit";
      else delete cleared.loginEnded;
      await this.#store.write({ ...stored, danacoOauth: cleared });
    } catch (error) {
      this.#logger?.warn(`OAuth dead-token disk clear failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

export type { TokenProvider, OAuthTokenProviderOptions, RefreshOutcome };
export { StaticTokenProvider, OAuthTokenProvider };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
