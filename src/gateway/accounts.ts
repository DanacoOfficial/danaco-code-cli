// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wielu kont użytkownika. Prowadzi rejestr zalogowanych kont (każde z własnym dostawcą
// tokenu i odświeżaniem), trwałe aktywne konto per grupa sesji, przełączanie bez przerywania
// pętli oraz widok kont dla operatora złożony ze stanu rejestru i migawki puli kont.

import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { TokenProvider } from "../auth/token-provider.ts";
import type { ApiKeyHelper } from "../auth/api-key-helper.ts";
import { CACHED_TOKEN_SOURCES } from "../sdk/client.ts";
import type { AuthSource } from "../sdk/transport.ts";
import type { AccountPool, ExclusionView, RequestRole, Utilizations } from "./pool.ts";

// --- Typy ---
/** Rodzaj poświadczenia konta: logowanie OAuth, token stały albo klucz API. */
type AccountKind = "oauth" | "token" | "apiKey";

/**
 * Opis konta zapisywany w pliku stanu, bez sekretów: nazwa, rodzaj, etykieta i ścieżka magazynu
 * poświadczeń OAuth (gdy dotyczy). Klucze i tokeny nie trafiają do pliku stanu.
 */
interface AccountDescriptor {
  name: string;
  kind: AccountKind;
  label?: string;
  credentialsPath?: string;
}

/** Poświadczenie działające konta: dostawca tokenu albo klucz API. */
type AccountCredential =
  | { kind: "token"; provider: TokenProvider }
  | { kind: "apiKey"; apiKey: string }
  | { kind: "apiKeyHelper"; helper: ApiKeyHelper };

/** Zawartość pliku stanu: opisy kont i aktywne konto per grupa sesji. */
interface AccountsState {
  accounts: AccountDescriptor[];
  active: Record<string, string>;
}

/** Tworzy poświadczenie dla opisu konta (np. dostawcę OAuth na magazynie konta). */
type CredentialFactory = (descriptor: AccountDescriptor) => AccountCredential | undefined;

/** Magazyn pliku stanu; domyślnie plik JSON z trybem 0600. */
interface StateStore {
  load(): Promise<AccountsState | null>;
  save(state: AccountsState): Promise<void>;
}

/** Jeden wiersz widoku kont dla operatora. */
interface AccountView {
  name: string;
  kind: AccountKind;
  label: string | null;
  loaded: boolean;
  transient: boolean;
  activeIn: string[];
  tokenExpiresAt: number | null;
  inflight: number;
  exclusions: ExclusionView[];
}

/** Zależności rejestru kont. */
interface AccountRegistryOptions {
  store: StateStore;
  createCredential: CredentialFactory;
  pool?: AccountPool;
  defaultGroup?: string;
}

// --- Plik stanu ---
/** Uprawnienia pliku stanu i jego katalogu. */
const STATE_FILE_MODE = 0o600;
const STATE_DIR_MODE = 0o700;

/** Zwraca true dla poprawnego opisu konta. */
function isDescriptor(value: unknown): value is AccountDescriptor {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record["name"] === "string" && ["oauth", "token", "apiKey"].includes(String(record["kind"]));
}

/** Zamienia odczytany JSON na stan kont, pomijając wpisy niepoprawne. */
function parseState(value: unknown): AccountsState | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const accounts = Array.isArray(record["accounts"]) ? record["accounts"].filter(isDescriptor) : [];
  const active: Record<string, string> = {};
  const rawActive = record["active"];
  if (typeof rawActive === "object" && rawActive !== null)
    for (const [group, name] of Object.entries(rawActive)) if (typeof name === "string") active[group] = name;
  return { accounts, active };
}

/** Plikowy magazyn stanu kont: odczyt tolerancyjny, zapis atomowy z trybem 0600. */
class FileStateStore implements StateStore {
  readonly path: string;

  /** Tworzy magazyn na wskazanym pliku. */
  constructor(path: string) {
    this.path = path;
  }

  /** Czyta stan; brak albo uszkodzenie pliku daje `null`. */
  async load(): Promise<AccountsState | null> {
    try {
      return parseState(JSON.parse(await readFile(this.path, "utf8")) as unknown);
    } catch {
      return null;
    }
  }

  /** Zapisuje stan przez plik tymczasowy i atomową podmianę. */
  async save(state: AccountsState): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: STATE_DIR_MODE });
    const temporary = `${this.path}.tmp.${process.pid.toString(16)}`;
    await writeFile(temporary, JSON.stringify(state, null, 2), { mode: STATE_FILE_MODE });
    await chmod(temporary, STATE_FILE_MODE);
    await rename(temporary, this.path);
  }
}

/** Magazyn stanu w pamięci, do testów i pracy bez zapisu. */
class MemoryStateStore implements StateStore {
  #state: AccountsState | null;

  /** Tworzy magazyn z opcjonalnym stanem początkowym. */
  constructor(initial: AccountsState | null = null) {
    this.#state = initial ? structuredClone(initial) : null;
  }

  /** Zwraca kopię stanu. */
  async load(): Promise<AccountsState | null> {
    return this.#state ? structuredClone(this.#state) : null;
  }

  /** Zapisuje kopię stanu. */
  async save(state: AccountsState): Promise<void> {
    this.#state = structuredClone(state);
  }
}

// --- Rejestr kont ---
/** Błąd operacji na rejestrze kont (np. nieznane konto). */
class AccountError extends Error {
  readonly code: string;

  /** Tworzy błąd z kodem i komunikatem. */
  constructor(code: string, message: string) {
    super(message);
    this.name = "AccountError";
    this.code = code;
  }
}

/**
 * Rejestr kont użytkownika. Każde konto ma własne poświadczenie z własnym odświeżaniem; grupa
 * sesji ma trwałe aktywne konto. Źródło uwierzytelnienia grupy pobiera token aktywnego konta
 * przy każdym żądaniu, więc przełączenie dotyczy następnego żądania, a trwające kończy się na
 * poprzednim tokenie. Historia sesji nie zależy od konta.
 */
class AccountRegistry {
  readonly #store: StateStore;
  readonly #createCredential: CredentialFactory;
  readonly #pool: AccountPool | undefined;
  readonly #defaultGroup: string;
  readonly #descriptors = new Map<string, AccountDescriptor>();
  readonly #credentials = new Map<string, AccountCredential>();
  readonly #transient = new Set<string>();
  #transientDefault: string | undefined;
  readonly #switched = new Set<string>();
  #active: Record<string, string> = {};
  #saving: Promise<void> = Promise.resolve();

  /** Tworzy rejestr z magazynem stanu, fabryką poświadczeń i opcjonalną pulą kont. */
  constructor(options: AccountRegistryOptions) {
    this.#store = options.store;
    this.#createCredential = options.createCredential;
    this.#pool = options.pool;
    this.#defaultGroup = options.defaultGroup ?? "default";
  }

  /** Wczytuje stan z magazynu i tworzy poświadczenia kont. */
  async load(): Promise<void> {
    const state = await this.#store.load();
    this.#descriptors.clear();
    this.#credentials.clear();
    for (const descriptor of state?.accounts ?? []) this.#register(descriptor, undefined);
    this.#active = {};
    for (const [group, name] of Object.entries(state?.active ?? {})) if (this.#descriptors.has(name)) this.#active[group] = name;
  }

  /** Rejestruje opis konta i jego poświadczenie (podane albo z fabryki). */
  #register(descriptor: AccountDescriptor, credential: AccountCredential | undefined): void {
    this.#descriptors.set(descriptor.name, { ...descriptor });
    const resolved = credential ?? this.#createCredential(descriptor);
    if (resolved) this.#credentials.set(descriptor.name, resolved);
    else this.#credentials.delete(descriptor.name);
  }

  /** Zapisuje stan w kolejności wywołań. */
  #persist(): Promise<void> {
    const accounts = this.list().filter((descriptor) => !this.#transient.has(descriptor.name));
    const active: Record<string, string> = {};
    for (const [group, name] of Object.entries(this.#active)) if (!this.#transient.has(name)) active[group] = name;
    const state: AccountsState = { accounts, active };
    this.#saving = this.#saving.catch(() => undefined).then(() => this.#store.save(state));
    return this.#saving;
  }

  /** Zwraca opisy kont w kolejności dodania. */
  list(): AccountDescriptor[] {
    return [...this.#descriptors.values()].map((descriptor) => ({ ...descriptor }));
  }

  /** Zwraca nazwy kont z działającym poświadczeniem; źródło kont dla puli. */
  usableNames(): string[] {
    return [...this.#descriptors.keys()].filter((name) => this.#credentials.has(name));
  }

  /**
   * Dodaje albo zastępuje konto (logowanie kolejnego konta nie wylogowuje pozostałych). Pierwsze
   * konto staje się aktywne w grupie domyślnej. Zastąpienie poświadczenia zdejmuje blokady konta.
   */
  async add(descriptor: AccountDescriptor, credential?: AccountCredential): Promise<void> {
    const replaced = this.#descriptors.has(descriptor.name);
    this.#register(descriptor, credential);
    this.#transient.delete(descriptor.name);
    if (!this.#active[this.#defaultGroup]) this.#active[this.#defaultGroup] = descriptor.name;
    if (replaced) this.#pool?.clear(descriptor.name);
    await this.#persist();
  }

  /**
   * Dołącza konto tymczasowe (np. token albo klucz ze środowiska), które nie trafia do pliku
   * stanu. Konto tymczasowe jest kontem domyślnym grup bez jawnie ustawionego konta, jak
   * pojedyncza ścieżka logowania przed wprowadzeniem rejestru.
   */
  attachTransient(descriptor: AccountDescriptor, credential: AccountCredential): void {
    this.#descriptors.set(descriptor.name, { ...descriptor });
    this.#credentials.set(descriptor.name, credential);
    this.#transient.add(descriptor.name);
    this.#transientDefault = descriptor.name;
  }

  /** Zwraca true dla konta tymczasowego. */
  isTransient(name: string): boolean {
    return this.#transient.has(name);
  }

  /** Usuwa konto; grupy, w których było aktywne, wracają do konta domyślnego. */
  async remove(name: string): Promise<void> {
    this.#require(name);
    this.#descriptors.delete(name);
    this.#credentials.delete(name);
    this.#transient.delete(name);
    if (this.#transientDefault === name) this.#transientDefault = undefined;
    for (const [group, active] of Object.entries(this.#active)) if (active === name) delete this.#active[group];
    const first = this.#descriptors.keys().next();
    if (!this.#active[this.#defaultGroup] && !first.done) this.#active[this.#defaultGroup] = first.value;
    this.#pool?.clear(name);
    await this.#persist();
  }

  /** Zgłasza błąd dla nieznanego konta. */
  #require(name: string): AccountDescriptor {
    const descriptor = this.#descriptors.get(name);
    if (!descriptor) throw new AccountError("ACCOUNT_UNKNOWN", `unknown account: ${name}`);
    return descriptor;
  }

  /** Ustawia aktywne konto grupy sesji; następne żądanie grupy użyje jego tokenu. */
  async switchTo(group: string, name: string): Promise<void> {
    this.#require(name);
    if (!this.#credentials.has(name)) throw new AccountError("ACCOUNT_NOT_LOADED", `account has no usable credential: ${name}`);
    this.#active[group] = name;
    this.#switched.add(group);
    await this.#persist();
  }

  /**
   * Zwraca aktywne konto grupy: jawnie przełączone, inaczej konto tymczasowe ze środowiska
   * (pierwszeństwo przed zapisanym kontem grupy domyślnej), inaczej konto grupy domyślnej.
   */
  activeFor(group: string): string | undefined {
    const explicit = this.#active[group];
    const envFirst = group === this.#defaultGroup && !this.#switched.has(group);
    if (explicit && this.#descriptors.has(explicit) && !(envFirst && this.#transientDefault)) return explicit;
    if (this.#transientDefault && this.#descriptors.has(this.#transientDefault)) return this.#transientDefault;
    const fallback = this.#active[this.#defaultGroup];
    return fallback && this.#descriptors.has(fallback) ? fallback : undefined;
  }

  /** Zwraca poświadczenie konta albo `undefined`. */
  credential(name: string): AccountCredential | undefined {
    return this.#credentials.get(name);
  }

  /**
   * Wybiera konto dla żądania: aktywne konto grupy, gdy nie jest zablokowane dla modelu; przy
   * blokadzie i włączonej rotacji wybiera konto z puli, pomijając już użyte.
   */
  select(
    group: string,
    options: {
      model?: string | null;
      role?: RequestRole;
      session?: string;
      rotate?: boolean;
      tried?: ReadonlySet<string>;
      utilizations?: Utilizations;
    } = {},
  ): string | undefined {
    const tried = options.tried ?? new Set<string>();
    const active = this.activeFor(group);
    const pool = this.#pool;
    const activeUsable = active !== undefined && this.#credentials.has(active) && !tried.has(active);
    if (activeUsable && (!pool || !pool.excluded(active, options.model))) return active;
    if (!options.rotate || !pool) return activeUsable && !pool ? active : undefined;
    return pool.pick(options.role ?? "background", options.session, options.model, options.utilizations ?? {}, tried);
  }

  /** Zwraca ścieżkę uwierzytelnienia konta dla transportu. */
  async #pathFor(name: string): Promise<{ kind: "token"; token: string } | { kind: "apiKey"; apiKey: string }> {
    const credential = this.#credentials.get(name);
    if (!credential) throw new AccountError("ACCOUNT_NOT_LOADED", `account has no usable credential: ${name}`);
    if (credential.kind === "apiKey") return { kind: "apiKey", apiKey: credential.apiKey };
    if (credential.kind === "apiKeyHelper") {
      const apiKey = await credential.helper.getKey();
      if (!apiKey) throw new AccountError("ACCOUNT_API_KEY_HELPER_FAILED", "apiKeyHelper did not return a usable API key");
      return { kind: "apiKey", apiKey };
    }
    return { kind: "token", token: await credential.provider.getToken() };
  }

  /**
   * Zwraca źródło uwierzytelnienia grupy sesji dla transportu: każda próba czyta aktywne konto
   * grupy na nowo, a unieważnienie trafia do dostawcy konta użytego w ostatniej próbie. Reguła
   * odświeżenia po 401 obowiązuje tylko konto z tokenem z magazynu, jak przy jednej ścieżce.
   */
  authSourceFor(group: string): AuthSource & { lastAccount(): string | undefined } {
    let last: string | undefined;
    const credentials = this.#credentials;
    const activeFor = (): string | undefined => this.activeFor(group);
    return {
      get usesTokenCache(): boolean {
        const name = activeFor();
        const credential = name ? credentials.get(name) : undefined;
        return credential?.kind === "token" && CACHED_TOKEN_SOURCES.has(credential.provider.source);
      },
      path: async () => {
        const name = this.activeFor(group);
        if (!name) throw new AccountError("ACCOUNT_NONE", "no account is logged in");
        last = name;
        return this.#pathFor(name);
      },
      invalidate: () => {
        const credential = last ? this.#credentials.get(last) : undefined;
        if (credential?.kind === "token") credential.provider.invalidate();
        if (credential?.kind === "apiKeyHelper") credential.helper.invalidate();
      },
      lastAccount: () => last,
    };
  }

  /** Zwraca widok kont dla operatora: rejestr, aktywność w grupach i migawka puli. */
  view(): AccountView[] {
    const snapshot = this.#pool?.snapshot();
    return this.list().map((descriptor) => {
      const credential = this.#credentials.get(descriptor.name);
      return {
        name: descriptor.name,
        kind: descriptor.kind,
        label: descriptor.label ?? null,
        loaded: credential !== undefined,
        transient: this.#transient.has(descriptor.name),
        activeIn: Object.entries(this.#active)
          .filter(([, name]) => name === descriptor.name)
          .map(([group]) => group)
          .sort(),
        tokenExpiresAt: credential?.kind === "token" ? credential.provider.expiresAt() : null,
        inflight: snapshot?.inflight[descriptor.name] ?? 0,
        exclusions: snapshot?.exclusions.filter((entry) => entry.account === descriptor.name) ?? [],
      };
    });
  }
}

export { AccountError, AccountRegistry, FileStateStore, MemoryStateStore, parseState };
export type {
  AccountCredential,
  AccountDescriptor,
  AccountKind,
  AccountRegistryOptions,
  AccountView,
  AccountsState,
  CredentialFactory,
  StateStore,
};
