// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: api-key-helper (sektor auth Danaco Code).
// Odpowiedzialność: moduł pobiera klucz API za pośrednictwem polecenia skonfigurowanego przez
//   użytkownika (ustawienie apiKeyHelper), co umożliwia dostarczanie krótkotrwałych kluczy z
//   zewnętrznego magazynu sekretów. Pobrana wartość jest buforowana na czas okresu ważności i
//   odświeżana w tle, aby żądania nie oczekiwały na wykonanie polecenia.
// Zależności: mechanizm uruchamiania procesów potomnych środowiska uruchomieniowego oraz
//   wbudowany dekoder ładunku tokenu JWT.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Wynik uruchomienia polecenia pomocniczego. Pole `code` zawiera kod wyjścia procesu albo wartość
 * null, pola `stdout` i `stderr` przechwycone strumienie tekstowe, a pole `timedOut` informację o
 * przekroczeniu limitu czasu.
 */
interface HelperRun {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/**
 * Sygnatura funkcji uruchamiającej polecenie pomocnicze; przyjmuje treść polecenia oraz opcje
 * katalogu roboczego i limitu czasu, a zwraca wynik uruchomienia.
 */
type HelperRunner = (command: string, options: { cwd?: string; timeoutMs: number }) => Promise<HelperRun>;

/**
 * Opcje konfiguracji dostawcy klucza API. Pole `command` zawiera treść polecenia; pole `cwd`
 * katalog roboczy; pole `ttlMs` okres ważności bufora; pole `run` funkcję uruchamiającą polecenie;
 * pole `now` źródło czasu; pole `onError` odbiorcę komunikatów o błędach.
 */
interface ApiKeyHelperOptions {
  command: string;
  cwd?: string;
  ttlMs?: number;
  run?: HelperRunner;
  now?: () => number;
  onError?: (message: string) => void;
}

const DEFAULT_TTL_MS = 300_000;
const JWT_MARGIN_MS = 30_000;
const OUTPUT_LIMIT = 16_384;
const TIMEOUT_MS = 600_000;

/** Wartość zastępcza zapisywana po nieudanym pobraniu, aby polecenie nie było uruchamiane w pętli. */
const FAILED_VALUE = " ";

/**
 * Uruchamia polecenie pomocnicze w powłoce systemowej z limitem czasu.
 *
 * @param command Treść polecenia do wykonania.
 * @param options Opcje uruchomienia: katalog roboczy oraz limit czasu w milisekundach.
 * @returns Wynik uruchomienia obejmujący kod wyjścia, strumienie tekstowe oraz znacznik
 *   przekroczenia limitu czasu.
 */
async function runShell(command: string, options: { cwd?: string; timeoutMs: number }): Promise<HelperRun> {
  const process = Bun.spawn(["/bin/sh", "-c", command], {
    ...(options.cwd !== undefined && { cwd: options.cwd }),
    stdout: "pipe",
    stderr: "pipe",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    process.kill();
  }, options.timeoutMs);
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
    return { code, stdout, stderr, timedOut };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Klucz wygląda jak JWT, gdy ma trzy części base64url; wtedy jest ważny do `exp` pomniejszonego o
 * 30 s. Inne klucze są ważne do końca okresu TTL.
 */
function jwtExpiresAtMs(value: string): number | null {
  const parts = value.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Klucz musi być jednym ciągiem drukowalnych znaków ASCII, bez spacji i znaków sterujących. */
function validKey(value: string): boolean {
  return value.length > 0 && value.length <= OUTPUT_LIMIT && /^[\x21-\x7e]+$/.test(value);
}

/**
 * Wynik jest przechowywany przez TTL (domyślnie 5 minut). Po upływie TTL klucz jest odświeżany w
 * tle, a do tego czasu używany jest poprzedni, żeby żądanie nie czekało na polecenie. Klucz JWT
 * bliski wygaśnięcia jest odświeżany od razu. Po błędzie w tle zostaje poprzedni klucz.
 */
class ApiKeyHelper {
  readonly #command: string;
  readonly #cwd: string | undefined;
  readonly #ttlMs: number;
  readonly #run: HelperRunner;
  readonly #now: () => number;
  readonly #onError: (message: string) => void;
  #cached: { value: string; at: number } | undefined;
  #inflight: Promise<string> | undefined;

  constructor(options: ApiKeyHelperOptions) {
    this.#command = options.command;
    this.#cwd = options.cwd;
    this.#ttlMs = options.ttlMs !== undefined && options.ttlMs >= 0 ? options.ttlMs : DEFAULT_TTL_MS;
    this.#run = options.run ?? runShell;
    this.#now = options.now ?? Date.now;
    this.#onError = options.onError ?? ((message) => console.error(message));
  }

  /**
   * Zwraca aktualny klucz API, odświeżając go w razie potrzeby.
   *
   * @returns Klucz API albo wartość null, gdy polecenie nie dostarczyło użytecznego klucza.
   * @sideeffect Może uruchomić polecenie pomocnicze oraz zaktualizować bufor wartości.
   */
  async getKey(): Promise<string | null> {
    const cached = this.#cached;
    if (cached) {
      const expires = jwtExpiresAtMs(cached.value);
      if (expires !== null && this.#now() >= expires - JWT_MARGIN_MS) return this.#usable(await this.#refresh(false));
      if (this.#now() - cached.at >= this.#ttlMs) void this.#refresh(true);
      return this.#usable(cached.value);
    }
    return this.#usable(await this.#refresh(false));
  }

  /**
   * Unieważnia buforowaną wartość klucza, wymuszając jej ponowne pobranie przy kolejnym żądaniu.
   *
   * @sideeffect Usuwa z bufora zapamiętaną wartość klucza.
   */
  invalidate(): void {
    this.#cached = undefined;
  }

  #usable(value: string): string | null {
    return value === FAILED_VALUE ? null : value;
  }

  #refresh(background: boolean): Promise<string> {
    this.#inflight ??= this.#fetch(background).finally(() => {
      this.#inflight = undefined;
    });
    return this.#inflight;
  }

  async #fetch(background: boolean): Promise<string> {
    let failure: string | undefined;
    let value = "";
    try {
      const result = await this.#run(this.#command, { ...(this.#cwd !== undefined && { cwd: this.#cwd }), timeoutMs: TIMEOUT_MS });
      value = result.stdout.trim();
      if (result.timedOut) failure = "timed out";
      else if (result.code !== 0) failure = `exited ${result.code}${result.stderr.trim() ? `: ${result.stderr.trim().slice(0, 500)}` : ""}`;
      else if (!value) failure = "did not return a value";
      else if (!validKey(value))
        failure = "returned output that cannot be used as an API key. The script must print only the key to stdout.";
    } catch (error) {
      failure = (error as Error).message;
    }
    if (failure === undefined) {
      this.#cached = { value, at: this.#now() };
      return value;
    }
    this.#onError(`apiKeyHelper failed: ${failure}`);
    const previous = this.#cached;
    if (background && previous && previous.value !== FAILED_VALUE) {
      this.#cached = { value: previous.value, at: this.#now() };
      return previous.value;
    }
    this.#cached = { value: FAILED_VALUE, at: this.#now() };
    return FAILED_VALUE;
  }
}

export { ApiKeyHelper, jwtExpiresAtMs, runShell };
export type { ApiKeyHelperOptions, HelperRun, HelperRunner };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
