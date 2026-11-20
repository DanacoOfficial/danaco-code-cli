// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: transport/transport (sektor warstwy wykonania Danaco Code).
// Odpowiedzialność: moduł definiuje jednolitą abstrakcję wykonania pracy na celu — interfejs
//   uruchamiania procesów oraz operacji plikowych niezależny od tego, czy celem jest host lokalny,
//   host osiągany przez protokół SSH, czy maszyna chmury Danaco. Moduł zawiera wyłącznie definicje
//   typów oraz klasy błędów; nie wykonuje żadnej operacji wejścia i wyjścia.
// Zależności: typ deskryptora celu wykonania (config/targets) wykorzystywany do powiązania
//   transportu z opisem celu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { TargetDescriptor, TargetKind } from "../config/targets.ts";

/**
 * Rodzaj transportu wykonania, zgodny z rodzajem celu wykonania pracy.
 */
type TransportKind = TargetKind;

/**
 * Strumień wyjściowy procesu, do którego odnosi się wiersz wyniku przekazywany do nasłuchu wierszy.
 */
type OutputStream = "stdout" | "stderr";

/**
 * Żądanie uruchomienia procesu na celu wykonania.
 *
 * Pole `argv` zawiera nazwę programu wraz z argumentami; pierwszy element jest nazwą programu. Pole
 * `cwd` wskazuje katalog roboczy procesu albo pozostaje nieokreślone, co oznacza katalog domyślny
 * celu. Pole `env` dostarcza zmienne środowiskowe procesu; wartości `undefined` są pomijane. Pole
 * `stdin` zawiera tekst podawany na standardowe wejście procesu. Pole `timeoutMs` ogranicza czas
 * trwania procesu w milisekundach. Pole `signal` pozwala przerwać proces sygnałem zewnętrznym. Pole
 * `onLine` odbiera kolejne wiersze wyjścia w trakcie pracy procesu.
 */
interface SpawnRequest {
  argv: string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdin?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onLine?: (stream: OutputStream, line: string) => void;
}

/**
 * Wynik wykonania procesu na celu wykonania.
 *
 * Pole `exitCode` zawiera kod wyjścia procesu albo wartość `null`, gdy proces zakończył się sygnałem.
 * Pole `signal` zawiera nazwę sygnału kończącego proces albo wartość `null`. Pole `timedOut` jest
 * prawdziwe, gdy proces przerwano z powodu przekroczenia limitu czasu. Pole `stdout` i pole `stderr`
 * zawierają pełne wyjście procesu. Pole `durationMs` zawiera czas trwania procesu w milisekundach.
 */
interface SpawnOutcome {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
}

/**
 * Metadane wpisu systemu plików celu wykonania.
 *
 * Pole `path` powtarza ścieżkę wpisu. Pole `size` zawiera rozmiar w bajtach. Pole `isDirectory` jest
 * prawdziwe dla katalogu, a pole `isFile` dla pliku zwykłego. Pole `mode` zawiera bity praw dostępu
 * POSIX. Pole `modifiedMs` zawiera czas ostatniej modyfikacji wyrażony w milisekundach epoki.
 */
interface FileStat {
  path: string;
  size: number;
  isDirectory: boolean;
  isFile: boolean;
  mode: number;
  modifiedMs: number;
}

/**
 * Opcje usunięcia wpisu systemu plików. Pole `recursive` włącza usunięcie katalogu wraz z zawartością.
 */
interface RemoveOptions {
  recursive?: boolean;
}

/**
 * Opcje utworzenia katalogu. Pole `recursive` włącza utworzenie brakujących katalogów nadrzędnych.
 */
interface MkdirOptions {
  recursive?: boolean;
}

/**
 * Operacje plikowe celu wykonania. Treść plików jest przenoszona jako tekst w kodowaniu UTF-8.
 */
interface TransportFs {
  /**
   * Odczytuje całą treść pliku jako tekst UTF-8.
   *
   * @param path Ścieżka pliku na celu wykonania.
   * @returns Treść pliku.
   * @throws TransportError, gdy odczyt pliku nie powiedzie się.
   */
  readFile(path: string): Promise<string>;
  /**
   * Zapisuje treść pliku jako tekst UTF-8, zastępując dotychczasową zawartość.
   *
   * @param path Ścieżka pliku na celu wykonania.
   * @param content Treść do zapisania.
   * @throws TransportError, gdy zapis pliku nie powiedzie się.
   */
  writeFile(path: string, content: string): Promise<void>;
  /**
   * Zwraca metadane wpisu systemu plików.
   *
   * @param path Ścieżka wpisu na celu wykonania.
   * @returns Metadane wpisu.
   * @throws TransportError, gdy wpis nie istnieje albo odczyt metadanych nie powiedzie się.
   */
  stat(path: string): Promise<FileStat>;
  /**
   * Zwraca nazwy wpisów katalogu bez składowych `.` oraz `..`.
   *
   * @param path Ścieżka katalogu na celu wykonania.
   * @returns Lista nazw wpisów.
   * @throws TransportError, gdy odczyt katalogu nie powiedzie się.
   */
  list(path: string): Promise<string[]>;
  /**
   * Usuwa wpis systemu plików.
   *
   * @param path Ścieżka wpisu na celu wykonania.
   * @param options Opcje usunięcia; pominięcie oznacza usunięcie pojedynczego wpisu.
   * @throws TransportError, gdy usunięcie nie powiedzie się.
   */
  remove(path: string, options?: RemoveOptions): Promise<void>;
  /**
   * Tworzy katalog na celu wykonania.
   *
   * @param path Ścieżka katalogu na celu wykonania.
   * @param options Opcje utworzenia; pominięcie oznacza utworzenie pojedynczego katalogu.
   * @throws TransportError, gdy utworzenie katalogu nie powiedzie się.
   */
  mkdir(path: string, options?: MkdirOptions): Promise<void>;
  /**
   * Sprawdza obecność wpisu systemu plików.
   *
   * @param path Ścieżka wpisu na celu wykonania.
   * @returns Wartość prawdziwą, gdy wpis istnieje.
   */
  exists(path: string): Promise<boolean>;
  /**
   * Rozwiązuje ścieżkę do postaci kanonicznej, usuwając dowiązania i składowe względne.
   *
   * @param path Ścieżka wejściowa na celu wykonania.
   * @returns Ścieżka kanoniczna.
   * @throws TransportError, gdy ścieżka nie może zostać rozwiązana.
   */
  realpath(path: string): Promise<string>;
}

/**
 * Jednolita abstrakcja wykonania pracy na celu. Implementacje kierują uruchamianie procesów oraz
 * operacje plikowe na host lokalny albo na host zdalny, nie zmieniając interfejsu widzianego przez
 * narzędzia i agentów.
 *
 * Pole `kind` identyfikuje rodzaj transportu. Pole `descriptor` zawiera deskryptor celu, do którego
 * transport kieruje pracę. Pole `fs` udostępnia operacje plikowe celu.
 */
interface ExecutionTransport {
  readonly kind: TransportKind;
  readonly descriptor: TargetDescriptor;
  readonly fs: TransportFs;
  /**
   * Uruchamia proces na celu wykonania i zwraca jego wynik po zakończeniu.
   *
   * @param request Żądanie uruchomienia procesu.
   * @returns Wynik wykonania procesu.
   * @throws TransportError, gdy procesu nie można uruchomić.
   */
  spawn(request: SpawnRequest): Promise<SpawnOutcome>;
  /**
   * Zwalnia zasoby transportu, jeżeli transport je utrzymuje. Operacja jest idempotentna.
   */
  close(): Promise<void>;
}

/**
 * Zdolność transportu, którego cel dostarcza Code CLI we własnym zakresie, na przykład środowisko
 * chmurowe z wbudowanym programem. Prowisjonowanie korzysta z niej, aby pominąć dostarczanie programu.
 */
interface BundledCodeCliSource {
  /**
   * Zwraca ścieżkę programu Code CLI wbudowanego w cel wykonania.
   *
   * @returns Ścieżka programu na celu albo wartość `undefined`, gdy cel nie dostarcza programu.
   * @throws TransportError, gdy ustalenie nie powiedzie się z powodu błędu połączenia z celem.
   */
  bundledCodeCliPath(): Promise<string | undefined>;
}

/**
 * Rozpoznaje, czy transport potrafi wskazać wbudowany w cel program Code CLI.
 *
 * @param transport Transport wykonania do sprawdzenia.
 * @returns Wartość prawdziwa, gdy transport udostępnia ustalenie ścieżki wbudowanego programu.
 */
function providesBundledCodeCli(transport: ExecutionTransport): transport is ExecutionTransport & BundledCodeCliSource {
  return typeof (transport as Partial<BundledCodeCliSource>).bundledCodeCliPath === "function";
}

/**
 * Zdolność transportu, którego cel wykonuje zdalny proces Code CLI uwierzytelniany kluczem dostępu konta
 * Danaco. Transport wskazuje zmienne środowiskowe, które przenoszą poświadczenie do zdalnego procesu.
 */
interface RemoteCredentialSource {
  /**
   * Zwraca zmienne środowiskowe, którymi zdalny proces Code CLI otrzymuje klucz dostępu konta Danaco i
   * adres bramy. Wartości przeznaczone są wyłącznie do pola środowiska procesu w żądaniu uruchomienia;
   * nie wolno ich umieszczać w argumentach procesu ani w dziennikach.
   *
   * @returns Mapa zmiennych środowiskowych zdalnego procesu.
   * @throws TransportError, gdy poświadczenie albo adres bramy nie są skonfigurowane.
   */
  remoteCredentialEnv(): Promise<Record<string, string>>;
}

/**
 * Rozpoznaje, czy transport potrafi dostarczyć poświadczenie dla zdalnego procesu Code CLI.
 *
 * @param transport Transport wykonania do sprawdzenia.
 * @returns Wartość prawdziwa, gdy transport udostępnia zmienne środowiskowe poświadczenia.
 */
function providesRemoteCredentialEnv(transport: ExecutionTransport): transport is ExecutionTransport & RemoteCredentialSource {
  return typeof (transport as Partial<RemoteCredentialSource>).remoteCredentialEnv === "function";
}

/**
 * Błąd warstwy wykonania pracy. Pole `code` zawiera stabilny identyfikator przyczyny błędu.
 */
class TransportError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "TransportError";
    this.code = code;
  }
}

/**
 * Błąd niedostępności celu wykonania. Sygnalizuje cel, dla którego transport nie jest jeszcze gotowy
 * do użycia w bieżącej konfiguracji.
 */
class TargetUnavailableError extends TransportError {
  readonly kind: TransportKind;
  constructor(kind: TransportKind, message: string, options?: { cause?: unknown }) {
    super("ERR_TRANSPORT_TARGET_UNAVAILABLE", message, options);
    this.name = "TargetUnavailableError";
    this.kind = kind;
  }
}

/**
 * Rozpoznaje, czy przekazana wartość jest błędem warstwy wykonania pracy.
 *
 * @param value Dowolna wartość do sprawdzenia.
 * @returns Wartość prawdziwą, gdy wartość jest instancją klasy błędu transportu.
 */
function isTransportError(value: unknown): value is TransportError {
  return value instanceof TransportError;
}

export { TransportError, TargetUnavailableError, isTransportError, providesBundledCodeCli, providesRemoteCredentialEnv };
export type {
  TransportKind,
  OutputStream,
  SpawnRequest,
  SpawnOutcome,
  FileStat,
  RemoveOptions,
  MkdirOptions,
  TransportFs,
  ExecutionTransport,
  BundledCodeCliSource,
  RemoteCredentialSource,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
