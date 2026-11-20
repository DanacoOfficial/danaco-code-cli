// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/pool (sektor bramy Danaco Code).
// Odpowiedzialność: moduł utrzymuje pulę kont modelu obejmującą blokady kont, liczbę żądań w toku,
//   przypisania sesji głównych do kont oraz kolejność wyboru konta wyznaczaną z równoważenia zużycia
//   i rezerwy przeznaczonej dla sesji głównych. Listę dostępnych kont dostarcza zależność podana w
//   konfiguracji puli.
// Zależności: stała oraz procedura i typy wyznaczania blokady z modułu wykluczania kont.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { INFINITY, exclusionFor } from "./exclusion.ts";
import type { Exclusion, ExclusionKind, LowerHeaders } from "./exclusion.ts";

/** Rola żądania: sesja główna albo praca w tle. */
type RequestRole = "main" | "background";

/** Ustawienia puli kont; wartości domyślne pochodzą z rejestru zmiennych bramy. */
interface PoolSettings {
  balanceInflightWeight: number;
  mainSessionReserveThreshold: number;
  mainSessionReserveMaxShare: number;
  mainSessionIdleSeconds: number;
  replaceStatusCodes: readonly number[];
  unknownResetInitialSeconds: number;
  unknownResetMaxSeconds: number;
  exclusionMaxSeconds: number;
}

/** Wartości domyślne ustawień puli. */
const DEFAULT_POOL_SETTINGS: PoolSettings = {
  balanceInflightWeight: 0.01,
  mainSessionReserveThreshold: 0.8,
  mainSessionReserveMaxShare: 0.5,
  mainSessionIdleSeconds: 3600,
  replaceStatusCodes: [401, 403],
  unknownResetInitialSeconds: 60,
  unknownResetMaxSeconds: 3600,
  exclusionMaxSeconds: 35 * 86400,
};

/** Zależności puli: źródło nazw kont oraz opcjonalne źródło czasu w sekundach. */
interface PoolDependencies {
  accounts: () => string[];
  clock?: () => number;
}

/** Zużycie okien limitów po nazwie konta (0–1). */
type Utilizations = Readonly<Record<string, number | undefined>>;

/** Opis jednej blokady w migawce puli. */
interface ExclusionView {
  account: string;
  model: string | null;
  kind: ExclusionKind;
  window: string | null;
  until: number | null;
}

/** Migawka stanu puli dla widoku operatora. */
interface PoolSnapshot {
  exclusions: ExclusionView[];
  inflight: Record<string, number>;
  mainSessions: Record<string, string>;
}

/** Wzorzec identyfikatora sesji w treści żądania (`metadata.user_id`). */
const SESSION_BODY_PATTERN = /_session_([0-9a-fA-F-]{8,64})/;
/** Poprawny identyfikator sesji klienta. */
const SESSION_VALUE_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Zwraca identyfikator sesji z nagłówka sesji klienta albo z pola `metadata.user_id` treści;
 * `undefined`, gdy żadne źródło nie zawiera poprawnego identyfikatora.
 */
function requestSession(headers: LowerHeaders, body: Uint8Array | undefined): string | undefined {
  const value = (headers["x-claude-code-session-id"] ?? "").trim();
  if (SESSION_VALUE_PATTERN.test(value)) return value;
  if (!body) return undefined;
  const head = Buffer.from(body.subarray(0, 8192)).toString("latin1");
  return SESSION_BODY_PATTERN.exec(head)?.[1];
}

/** Porównuje krotki liczb leksykograficznie. */
function compareTuples(left: readonly number[], right: readonly number[]): number {
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

/** Zwraca numer z nazwy `account-N` albo nieskończoność dla innych nazw. */
function accountNumber(name: string): number {
  const match = /^account-([1-9][0-9]{0,2})$/.exec(name);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

/** Porównuje nazwy kont: numer z nazwy `account-N`, potem nazwa. */
function compareAccounts(left: string, right: string): number {
  const byNumber = accountNumber(left) - accountNumber(right);
  if (byNumber !== 0 && !Number.isNaN(byNumber)) return byNumber < 0 ? -1 : 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Zwraca klucz blokady: konto i model (pusty model oznacza całe konto). */
function exclusionKey(account: string, model: string): string {
  return account + "\u0000" + model;
}

/**
 * Stan kont modelu: blokady, trwające żądania, przypisania sesji głównych i kolejność wyboru.
 */
class AccountPool {
  readonly #settings: PoolSettings;
  readonly #source: () => string[];
  readonly #clock: () => number;
  #exclusions = new Map<string, Exclusion & { account: string }>();
  readonly #unknownCounts = new Map<string, number>();
  readonly #inflight = new Map<string, number>();
  #mainPins = new Map<string, [account: string, at: number]>();
  readonly #lastAssigned = new Map<string, number>();

  /**
   * Tworzy pulę kont na podstawie zależności oraz częściowych ustawień. Ustawienia nieokreślone
   * przyjmują wartości domyślne, a źródło czasu domyślnie korzysta z zegara systemowego.
   *
   * @param dependencies Zależności puli obejmujące źródło nazw kont oraz opcjonalne źródło czasu.
   * @param settings Częściowe ustawienia puli nadpisujące wartości domyślne.
   */
  constructor(dependencies: PoolDependencies, settings: Partial<PoolSettings> = {}) {
    this.#source = dependencies.accounts;
    this.#clock = dependencies.clock ?? (() => Date.now() / 1000);
    this.#settings = { ...DEFAULT_POOL_SETTINGS, ...settings };
  }

  /**
   * Zwraca nazwy wszystkich dostępnych kont uporządkowane według reguły porównania kont.
   *
   * @returns Uporządkowana lista nazw kont.
   */
  accounts(): string[] {
    return [...this.#source()].sort(compareAccounts);
  }

  /** Zwraca termin końca blokady konta dla modelu; 0 oznacza konto dostępne. */
  #until(account: string, model: string | null | undefined, now: number): number {
    let result = 0;
    for (const scope of ["", model ?? ""]) {
      const found = this.#exclusions.get(exclusionKey(account, scope));
      if (found && found.until > now) result = Math.max(result, found.until);
    }
    return result;
  }

  /**
   * Rozstrzyga, czy konto jest w danej chwili zablokowane dla wskazanego modelu.
   *
   * @param account Nazwa konta poddawanego sprawdzeniu.
   * @param model Nazwa modelu albo wartość pusta dla blokady całego konta.
   * @returns Wartość logiczna informująca, czy konto jest zablokowane.
   */
  excluded(account: string, model?: string | null): boolean {
    return this.#until(account, model, this.#clock()) > 0;
  }

  /**
   * Zapisuje blokadę konta, utrzymując dla danego klucza blokadę o najdalszym terminie lub zmienionym
   * rodzaju. Blokada o typie nieznanym zwiększa licznik kolejnych blokad nieznanych konta.
   *
   * @param account Nazwa konta, którego dotyczy blokada.
   * @param exclusion Opis blokady do zapisania.
   * @returns Obowiązująca blokada po uwzględnieniu zapisu.
   * @remarks Procedura modyfikuje stan wewnętrzny puli.
   */
  exclude(account: string, exclusion: Exclusion): Exclusion {
    if (!exclusion.since) exclusion.since = this.#clock();
    const key = exclusionKey(account, exclusion.model);
    const current = this.#exclusions.get(key);
    if (!current || current.until < exclusion.until || current.kind !== exclusion.kind)
      this.#exclusions.set(key, { ...exclusion, account });
    if (exclusion.kind === "unknown") this.#unknownCounts.set(account, (this.#unknownCounts.get(account) ?? 0) + 1);
    const stored = this.#exclusions.get(key);
    return stored ?? exclusion;
  }

  /**
   * Wyklucza konto po odrzuceniu żądania przez dostawcę i zwraca obowiązującą blokadę; `error`
   * to pola `error.type` i `error.message` treści błędu dostawcy.
   */
  reject(
    account: string,
    status: number,
    headers: LowerHeaders,
    model: string | null | undefined,
    error: readonly [type: string, message: string] = ["", ""],
  ): Exclusion {
    const exclusion = exclusionFor(status, headers, this.#clock(), model, this.#unknownCounts.get(account) ?? 0, {
      replaceCodes: this.#settings.replaceStatusCodes,
      unknownInitialSeconds: this.#settings.unknownResetInitialSeconds,
      unknownMaxSeconds: this.#settings.unknownResetMaxSeconds,
      maxSeconds: this.#settings.exclusionMaxSeconds,
      errorType: error[0],
      errorMessage: error[1],
    });
    return this.exclude(account, exclusion);
  }

  /** Odtwarza blokadę konta z zapisanego stanu po ponownym uruchomieniu. */
  restore(account: string, until: number, kind: ExclusionKind, window: string | null = null, model = "", since = 0): void {
    const permanent = kind === "replace" || kind === "denied";
    if (!permanent && until <= this.#clock()) return;
    this.exclude(account, {
      until: permanent ? INFINITY : until,
      kind,
      model,
      window,
      reason: "exclusion restored from the saved limit state",
      since,
    });
  }

  /**
   * Zdejmuje wszystkie blokady konta oraz zeruje licznik jego blokad nieznanych.
   *
   * @param account Nazwa konta, którego blokady są zdejmowane.
   * @returns Lista zdjętych blokad.
   * @remarks Procedura modyfikuje stan wewnętrzny puli.
   */
  clear(account: string): Exclusion[] {
    const removed: Exclusion[] = [];
    for (const [key, value] of [...this.#exclusions]) {
      if (value.account !== account) continue;
      removed.push(value);
      this.#exclusions.delete(key);
    }
    this.#unknownCounts.delete(account);
    return removed;
  }

  /**
   * Zdejmuje blokady konta dotyczące wskazanego modelu oraz blokady obejmujące całe konto; zdjęcie
   * blokady całego konta zeruje licznik jego blokad nieznanych.
   *
   * @param account Nazwa konta, którego blokady są zdejmowane.
   * @param model Nazwa modelu, którego dotyczą zdejmowane blokady.
   * @returns Lista zdjętych blokad.
   * @remarks Procedura modyfikuje stan wewnętrzny puli.
   */
  clearModel(account: string, model: string): Exclusion[] {
    const removed: Exclusion[] = [];
    let wholeAccount = false;
    for (const [key, value] of [...this.#exclusions]) {
      if (value.account !== account || (value.model !== "" && value.model !== model)) continue;
      if (value.model === "") wholeAccount = true;
      removed.push(value);
      this.#exclusions.delete(key);
    }
    if (wholeAccount) this.#unknownCounts.delete(account);
    return removed;
  }

  /**
   * Zdejmuje wszystkie blokady, których termin minął, i zwraca listę zdjętych blokad wraz z nazwami
   * ich kont.
   *
   * @returns Lista par złożonych z nazwy konta oraz zdjętej blokady.
   * @remarks Procedura modyfikuje stan wewnętrzny puli.
   */
  expire(): Array<[account: string, exclusion: Exclusion]> {
    const now = this.#clock();
    const gone: Array<[string, Exclusion]> = [];
    for (const [key, value] of [...this.#exclusions]) {
      if (value.until > now) continue;
      gone.push([value.account, value]);
      this.#exclusions.delete(key);
    }
    return gone;
  }

  /** Zwraca konta oczekujące na wymianę poświadczenia z czasem założenia blokady. */
  replaceAccounts(): Record<string, number> {
    const result: Record<string, number> = {};
    for (const value of this.#sortedExclusions())
      if (value.kind === "replace" || value.kind === "denied") result[value.account] = value.since;
    return result;
  }

  /** Zwraca blokady posortowane po koncie i modelu. */
  #sortedExclusions(): Array<Exclusion & { account: string }> {
    return [...this.#exclusions.values()].sort((a, b) =>
      a.account === b.account ? (a.model < b.model ? -1 : a.model > b.model ? 1 : 0) : a.account < b.account ? -1 : 1,
    );
  }

  /** Zwraca najbliższy skończony termin końca blokady dla modelu albo `undefined`. */
  nextReturn(model: string | null | undefined, accounts?: readonly string[]): number | undefined {
    const now = this.#clock();
    const names = accounts ?? this.accounts();
    const finite = names.map((name) => this.#until(name, model, now)).filter((term) => term > 0 && term < INFINITY);
    return finite.length > 0 ? Math.min(...finite) : undefined;
  }

  /** Zwraca migawkę stanu puli: blokady, trwające żądania i przypisania sesji głównych. */
  snapshot(): PoolSnapshot {
    const now = this.#clock();
    const inflight: Record<string, number> = {};
    for (const [name, count] of this.#inflight) inflight[name] = count;
    const mainSessions: Record<string, string> = {};
    for (const [session, [account, at]] of this.#mainPins)
      if (now - at < this.#settings.mainSessionIdleSeconds) mainSessions[session] = account;
    return {
      exclusions: this.#sortedExclusions()
        .filter((value) => value.until > now)
        .map((value) => ({
          account: value.account,
          model: value.model || null,
          kind: value.kind,
          window: value.window,
          until: value.until === INFINITY ? null : Math.trunc(value.until),
        })),
      inflight,
      mainSessions,
    };
  }

  /**
   * Zwiększa licznik żądań w toku dla konta w chwili rozpoczęcia obsługi żądania.
   *
   * @param account Nazwa konta rozpoczynającego obsługę żądania.
   * @remarks Procedura modyfikuje stan wewnętrzny puli.
   */
  acquire(account: string): void {
    this.#inflight.set(account, (this.#inflight.get(account) ?? 0) + 1);
  }

  /**
   * Zmniejsza licznik żądań w toku dla konta po zakończeniu obsługi żądania.
   *
   * @param account Nazwa konta kończącego obsługę żądania.
   * @remarks Procedura modyfikuje stan wewnętrzny puli.
   */
  release(account: string): void {
    const count = (this.#inflight.get(account) ?? 0) - 1;
    if (count > 0) this.#inflight.set(account, count);
    else this.#inflight.delete(account);
  }

  #activePins(now: number): Map<string, [string, number]> {
    const kept = new Map<string, [string, number]>();
    for (const [session, pin] of this.#mainPins) if (now - pin[1] < this.#settings.mainSessionIdleSeconds) kept.set(session, pin);
    this.#mainPins = kept;
    return kept;
  }

  /** Zwraca wynik oceny konta: zużycie okna plus ważona liczba trwających żądań. */
  #score(account: string, utilizations: Utilizations): number {
    return (utilizations[account] || 0) + (this.#inflight.get(account) ?? 0) * this.#settings.balanceInflightWeight;
  }

  /** Zwraca konta zarezerwowane dla sesji głównych (najwięcej przypisań, do limitu udziału). */
  #reserve(accounts: readonly string[], utilizations: Utilizations, now: number): Set<string> {
    const pins = new Map<string, number>();
    for (const [account] of this.#activePins(now).values()) if (accounts.includes(account)) pins.set(account, (pins.get(account) ?? 0) + 1);
    const cap = Math.floor(accounts.length * this.#settings.mainSessionReserveMaxShare);
    const ranked = [...pins.keys()].sort((a, b) =>
      compareTuples(
        [-(pins.get(a) ?? 0), -this.#score(a, utilizations), accountRank(accounts, a)],
        [-(pins.get(b) ?? 0), -this.#score(b, utilizations), accountRank(accounts, b)],
      ),
    );
    return new Set(ranked.slice(0, cap));
  }

  /** Zwraca konta dostępne dla żądania w kolejności wyboru, bez zablokowanych i już użytych. */
  order(
    role: RequestRole,
    session: string | undefined,
    model: string | null | undefined,
    utilizations: Utilizations = {},
    tried: ReadonlySet<string> = new Set(),
  ): string[] {
    const all = this.accounts();
    const now = this.#clock();
    const free = all.filter((name) => !tried.has(name) && this.#until(name, model, now) === 0);
    if (free.length === 0) return [];
    const key = (name: string): number[] => [
      this.#score(name, utilizations),
      -(1 - (utilizations[name] || 0)),
      this.#lastAssigned.get(name) ?? 0,
      accountRank(all, name),
    ];
    const reserve = this.#reserve(all, utilizations, now);
    if (role === "main" && session) {
      const pinned = this.#activePins(now).get(session);
      const counts = new Map<string, number>();
      for (const [account] of this.#mainPins.values()) counts.set(account, (counts.get(account) ?? 0) + 1);
      const first = pinned && free.includes(pinned[0]) ? [pinned[0]] : [];
      const rest = free
        .filter((name) => !first.includes(name))
        .sort((a, b) =>
          compareTuples(
            [Number(this.#score(a, utilizations) >= this.#settings.mainSessionReserveThreshold), counts.get(a) ?? 0, ...key(a)],
            [Number(this.#score(b, utilizations) >= this.#settings.mainSessionReserveThreshold), counts.get(b) ?? 0, ...key(b)],
          ),
        );
      return [...first, ...rest];
    }
    if (role === "main") return [...free].sort((a, b) => compareTuples(key(a), key(b)));
    const primary = free.filter(
      (name) => !reserve.has(name) && this.#score(name, utilizations) < this.#settings.mainSessionReserveThreshold,
    );
    const secondary = free.filter((name) => !primary.includes(name)).sort((a, b) => compareTuples(key(a), key(b)));
    return [...primary.sort((a, b) => compareTuples(key(a), key(b))), ...secondary];
  }

  /**
   * Wybiera pierwsze konto z uporządkowanej listy kandydatów dla żądania i odnotowuje chwilę jego
   * przydziału na potrzeby równoważenia kolejnych wyborów.
   *
   * @param role Rola żądania: sesja główna albo praca w tle.
   * @param session Identyfikator sesji albo wartość `undefined`.
   * @param model Nazwa modelu albo wartość pusta.
   * @param utilizations Zużycie okien limitów poszczególnych kont.
   * @param tried Zbiór kont już wypróbowanych w ramach bieżącego żądania.
   * @returns Nazwa wybranego konta albo wartość `undefined`, gdy żadne konto nie jest dostępne.
   * @remarks Procedura modyfikuje stan wewnętrzny puli, zapisując chwilę przydziału konta.
   */
  pick(
    role: RequestRole,
    session: string | undefined,
    model: string | null | undefined,
    utilizations: Utilizations = {},
    tried: ReadonlySet<string> = new Set(),
  ): string | undefined {
    const first = this.order(role, session, model, utilizations, tried)[0];
    if (first === undefined) return undefined;
    this.#lastAssigned.set(first, this.#clock());
    return first;
  }

  /**
   * Odnotowuje przyjęcie żądania przez konto, zerując licznik jego blokad nieznanych oraz, dla sesji
   * głównej, przypisując konto do sesji wraz ze znacznikiem czasu.
   *
   * @param account Nazwa konta, które przyjęło żądanie.
   * @param role Rola żądania: sesja główna albo praca w tle.
   * @param session Identyfikator sesji albo wartość `undefined`.
   * @remarks Procedura modyfikuje stan wewnętrzny puli.
   */
  accepted(account: string, role: RequestRole, session: string | undefined): void {
    this.#unknownCounts.delete(account);
    if (role === "main" && session) this.#mainPins.set(session, [account, this.#clock()]);
  }

  /** Odnawia czas aktywności przypisanej sesji głównej. */
  touchMain(session: string | undefined): void {
    if (!session) return;
    const pinned = this.#mainPins.get(session);
    if (pinned) this.#mainPins.set(session, [pinned[0], this.#clock()]);
  }

  /**
   * Przywraca pulę do stanu początkowego, usuwając blokady, liczniki blokad nieznanych, przypisania
   * sesji głównych oraz zapisane chwile przydziału kont.
   *
   * @remarks Procedura modyfikuje stan wewnętrzny puli.
   */
  reset(): void {
    this.#exclusions.clear();
    this.#unknownCounts.clear();
    this.#mainPins.clear();
    this.#lastAssigned.clear();
  }
}

/** Zwraca pozycję konta na liście uporządkowanej numerami. */
function accountRank(accounts: readonly string[], name: string): number {
  return accounts.indexOf(name);
}

export { AccountPool, DEFAULT_POOL_SETTINGS, SESSION_VALUE_PATTERN, compareAccounts, requestSession };
export type { ExclusionView, PoolDependencies, PoolSettings, PoolSnapshot, RequestRole, Utilizations };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
