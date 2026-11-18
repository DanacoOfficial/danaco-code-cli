// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł dostawcy tokenu. Odpowiada za kontrakt dostawcy, token stały oraz dostawcę OAuth:
// odświeżenie przed wygaśnięciem z marginesem, jeden lot naraz, przyjęcie odświeżenia innego
// procesu, rejestr martwych tokenów, czyszczenie martwego logowania na dysku po invalid_grant
// i unieważnienie wymuszające odświeżenie po 401.

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import { isDeadLogin, isExpiring, mergeCredentials } from "./credentials.ts";
import type { OAuthCredentials } from "./credentials.ts";
import type { CredentialStore } from "./store.ts";
import { OAuthClient, OAuthResponseError } from "./oauth.ts";
import { isRefreshTokenExpired } from "./revocation.ts";
import { acquireRefreshLock } from "./refresh-lock.ts";
import type { RefreshLockOptions } from "./refresh-lock.ts";

// --- Kontrakt dostawcy i token stały ---
/** Dostawca tokenu: bieżący token, unieważnienie i chwila wygaśnięcia (gdy znana). */
interface TokenProvider {
  readonly source: string;
  getToken(): Promise<string>;
  invalidate(): void;
  expiresAt(): number | null;
}

/** Token stały (ze środowiska, deskryptora albo poświadczenia sesji); nigdy nie jest odświeżany. */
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

// --- Dostawca OAuth z odświeżaniem ---
/** Wynik próby odświeżenia. */
type RefreshOutcome =
  | "refreshed"
  | "not_needed"
  | "no_refresh_token"
  | "known_dead_refresh_token"
  | "account_on_hold"
  | "refresh_failed"
  | "lock_busy"
  | "lock_error";

/** Zależności dostawcy OAuth. */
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
 * Dostawca OAuth. Przed użyciem sprawdza magazyn (zmiany z zewnątrz przyjmuje), odświeża token
 * wygasający w marginesie w jednym locie, zapisuje wynik warunkowo, a po invalid_grant oznacza
 * token odświeżenia jako martwy i czyści logowanie na dysku. Unieważnienie wymusza odświeżenie.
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
  async getToken(): Promise<string> {
    const current = await this.#current();
    if (!this.#forceRefresh && !isExpiring(current, this.#clock.now(), this.#marginMs)) return current.accessToken;
    const outcome = await this.refresh(this.#forceRefresh);
    const after = await this.#current();
    if (outcome === "refreshed" || outcome === "not_needed") return after.accessToken;
    throw new DanacoError(`AUTH_${outcome.toUpperCase()}`, `token refresh did not produce a usable token: ${outcome}`);
  }
  invalidate(): void {
    this.#forceRefresh = true;
  }
  expiresAt(): number | null {
    return this.#lastExpiresAt;
  }

  /**
   * Odświeża w jednym locie: bez wymuszenia token nieważny dopiero w marginesie; brak tokenu
   * odświeżenia, token martwy albo wstrzymany kończą bez żądania; token zmieniony przez inny
   * proces jest przyjmowany jako odświeżony; po sukcesie zapis warunkowy, po invalid_grant
   * oznaczenie martwego tokenu i czyszczenie na dysku, konto wstrzymane zapamiętane, błąd sieci
   * zostawia stare poświadczenia.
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

  /** Czyści martwe logowanie na dysku, gdy zapisany token odświeżenia równa się martwemu. */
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
