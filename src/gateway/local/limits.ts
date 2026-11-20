// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/limits (sektor bramy Danaco Code).
// Odpowiedzialność: moduł egzekwuje limity żądań po stronie klienta przed skierowaniem żądania
//   do dostawcy, chroniąc proces przed przeciążeniem wynikającym z równoległej pracy wielu agentów.
//   Limity te stanowią zabezpieczenie lokalne i nie zastępują limitów nakładanych przez dostawcę.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Wynik dopuszczenia; `retryAfterSeconds` jest wartością dla nagłówka Retry-After przy odmowie.
 */
interface Admission {
  admitted: boolean;
  reason: string;
  retryAfterSeconds: number;
}

/**
 * Zestaw parametrów konfigurujących egzekwowanie limitów. Pole `perMinute` określa dopuszczalną
 * liczbę żądań w przesuwnym oknie minutowym, pole `concurrent` dopuszczalną liczbę żądań równoległych
 * dla pojedynczego klucza, pole `queueMax` maksymalną długość kolejki oczekujących, pole
 * `queueTimeoutSeconds` dopuszczalny czas oczekiwania w kolejce, pole `gatewayConcurrent` globalny
 * limit żądań równoległych w procesie, a pole `clock` źródło czasu monotonicznego wyrażonego w
 * sekundach stosowane w testach oraz w środowisku produkcyjnym.
 */
interface LimitSettings {
  perMinute: number;
  concurrent: number;
  queueMax?: number;
  queueTimeoutSeconds?: number;
  gatewayConcurrent?: number;
  clock?: () => number;
}

/**
 * Wewnętrzny rekord oczekującego w kolejce. Pole `key` wiąże oczekującego z kluczem limitowania,
 * pole `resolve` rozstrzyga obietnicę dopuszczenia, a pole `done` zapobiega podwójnemu rozstrzygnięciu
 * przy współbieżnym przebudzeniu i upływie czasu oczekiwania.
 */
interface Waiter {
  key: string;
  resolve: (admitted: boolean) => void;
  done: boolean;
}

/**
 * Okno minutowe jest przesuwne i liczone dla każdego klucza osobno, a limit równoległości działa
 * dla klucza i dla całego procesu. Żądanie ponad limit równoległości czeka w kolejce w kolejności
 * przyjścia; odmowa z okna minutowego nie trafia do kolejki. Zegar jest monotoniczny, w
 * sekundach.
 */
class ClientLimits {
  readonly #perMinute: number;
  readonly #concurrent: number;
  readonly #queueMax: number;
  readonly #queueTimeoutSeconds: number;
  readonly #gatewayConcurrent: number;
  readonly #clock: () => number;
  readonly #windows = new Map<string, number[]>();
  readonly #inflight = new Map<string, number>();
  readonly #overrides = new Map<string, [perMinute: number, concurrent: number]>();
  #waiters: Waiter[] = [];
  #total = 0;

  /**
   * Tworzy instancję egzekwującą limity na podstawie przekazanej konfiguracji. Pola opcjonalne
   * przyjmują wartości domyślne: pusta kolejka oczekujących, brak limitu oczekiwania, praktycznie
   * nieograniczony limit globalny oraz zegar oparty na czasie monotonicznym procesu.
   *
   * @param settings Konfiguracja limitów opisana typem `LimitSettings`.
   */
  constructor(settings: LimitSettings) {
    this.#perMinute = settings.perMinute;
    this.#concurrent = settings.concurrent;
    this.#queueMax = settings.queueMax ?? 0;
    this.#queueTimeoutSeconds = settings.queueTimeoutSeconds ?? 0;
    this.#gatewayConcurrent = settings.gatewayConcurrent ?? 2 ** 30;
    this.#clock = settings.clock ?? (() => performance.now() / 1000);
  }

  #limitsFor(key: string): [number, number] {
    return this.#overrides.get(key) ?? [this.#perMinute, this.#concurrent];
  }

  #admissible(key: string): boolean {
    return (this.#inflight.get(key) ?? 0) < this.#limitsFor(key)[1] && this.#total < this.#gatewayConcurrent;
  }

  #admit(key: string): void {
    this.#inflight.set(key, (this.#inflight.get(key) ?? 0) + 1);
    this.#total += 1;
  }

  /**
   * Ubiega się o dopuszczenie żądania powiązanego z kluczem. Procedura sprawdza kolejno okno
   * minutowe oraz limit równoległości; żądanie przekraczające okno minutowe jest odrzucane bez
   * kolejkowania, natomiast żądanie przekraczające limit równoległości oczekuje w kolejnosci
   * przyjścia, o ile kolejka nie jest pełna, a czas oczekiwania jest dodatni.
   *
   * @param key Klucz limitowania identyfikujący konto albo inny zakres wspólnego limitu.
   * @param limits Opcjonalna para zastępująca limity domyślne klucza do chwili, w której klucz
   *   przestaje mieć aktywne żądania oraz wpisy w oknie minutowym.
   * @returns Obietnica wyniku dopuszczenia; przy odmowie pole `retryAfterSeconds` wskazuje zalecany
   *   czas odczekania przed ponowieniem.
   * @remarks Procedura modyfikuje stan wewnętrzny instancji: okno minutowe, licznik żądań w toku
   *   oraz kolejkę oczekujących.
   */
  async enter(key: string, limits?: [perMinute: number, concurrent: number]): Promise<Admission> {
    if (limits) this.#overrides.set(key, limits);
    const perMinute = this.#limitsFor(key)[0];
    const now = this.#clock();
    const window = this.#windows.get(key) ?? [];
    this.#windows.set(key, window);
    while (window.length > 0 && now - (window[0] ?? 0) >= 60) window.shift();
    if (window.length >= perMinute) {
      const retry = Math.max(1, Math.trunc(60 - (now - (window[0] ?? now))) + 1);
      return {
        admitted: false,
        reason: `The limit allows at most ${perMinute} requests per minute. Retry after the time given in the Retry-After header.`,
        retryAfterSeconds: retry,
      };
    }
    window.push(now);
    if (this.#admissible(key) && !this.#waiters.some((waiter) => waiter.key === key)) {
      this.#admit(key);
      return { admitted: true, reason: "", retryAfterSeconds: 0 };
    }
    if (this.#waiters.length >= this.#queueMax || this.#queueTimeoutSeconds <= 0)
      return {
        admitted: false,
        reason: "The concurrent request limit is reached and the waiting queue is full. Retry after the time given in the Retry-After header.",
        retryAfterSeconds: 1,
      };
    return this.#wait(key);
  }

  #wait(key: string): Promise<Admission> {
    return new Promise<Admission>((resolve) => {
      const waiter: Waiter = { key, done: false, resolve: () => undefined };
      const timer = setTimeout(() => {
        if (waiter.done) return;
        waiter.done = true;
        this.#waiters = this.#waiters.filter((entry) => entry !== waiter);
        resolve({
          admitted: false,
          reason: `The request waited in the queue longer than ${Math.trunc(this.#queueTimeoutSeconds)} s. Retry after the time given in the Retry-After header.`,
          retryAfterSeconds: 1,
        });
      }, this.#queueTimeoutSeconds * 1000);
      waiter.resolve = () => {
        clearTimeout(timer);
        resolve({ admitted: true, reason: "", retryAfterSeconds: 0 });
      };
      this.#waiters.push(waiter);
    });
  }

  /**
   * Zwalnia dopuszczenie żądania powiązanego z kluczem po jego zakończeniu, zmniejszając licznik
   * żądań w toku dla klucza oraz licznik globalny i przebudzając oczekujących, których można
   * dopuścić. Klucz pozbawiony aktywnych żądań oraz wpisów w oknie minutowym traci limity
   * zastępcze przypisane wcześniej przez procedurę `enter`.
   *
   * @param key Klucz limitowania, dla którego żądanie zostało zakończone.
   * @remarks Procedura modyfikuje stan wewnętrzny instancji i może rozstrzygnąć obietnice
   *   oczekujących w kolejce.
   */
  leave(key: string): void {
    const count = (this.#inflight.get(key) ?? 0) - 1;
    if (count > 0) this.#inflight.set(key, count);
    else {
      this.#inflight.delete(key);
      const window = this.#windows.get(key);
      if (window !== undefined && window.length === 0) {
        this.#windows.delete(key);
        this.#overrides.delete(key);
      }
    }
    this.#total = Math.max(0, this.#total - 1);
    this.#wake();
  }

  #wake(): void {
    for (const waiter of [...this.#waiters]) {
      if (waiter.done) continue;
      if (this.#admissible(waiter.key)) {
        this.#admit(waiter.key);
        waiter.done = true;
        this.#waiters = this.#waiters.filter((entry) => entry !== waiter);
        waiter.resolve(true);
      }
      if (this.#total >= this.#gatewayConcurrent) break;
    }
  }

  /**
   * Zwraca migawkę bieżącego obciążenia instancji złożoną z liczby żądań w toku w całym procesie
   * oraz liczby oczekujących w kolejce.
   *
   * @returns Obiekt z polami `inflight` oraz `queued` opisującymi aktualny stan obciążenia.
   */
  state(): { inflight: number; queued: number } {
    return { inflight: this.#total, queued: this.#waiters.length };
  }
}

export { ClientLimits };
export type { Admission, LimitSettings };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
