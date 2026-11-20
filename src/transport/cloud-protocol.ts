// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: transport/cloud-protocol (sektor warstwy wykonania Danaco Code).
// Odpowiedzialność: moduł opisuje typami protokół wymiany z środowiskiem chmurowym Danaco przez bramę:
//   żądanie sesji środowiska, wykonanie procesu ze strumieniem wyjścia i kodem wyjścia, przesył pliku
//   w obu kierunkach oraz zamknięcie sesji. Kształt wymiany odpowiada łączu puli chmurowej maszyn
//   wirtualnych: żądanie jest obiektem JSON z polem `op` nazywającym operację, polem `strefa`
//   wskazującym rodzaj środowiska i polem `zadanie` identyfikującym sesję, a odpowiedź jest ciągiem
//   ramek JSON o polu `typ` (`wyjscie`, `postep`, `koniec`), zakończonym ramką `koniec` z polami `ok`,
//   `wynik` i `blad`. Dzięki temu oba modele kanału chmurowego posługują się jednym słownikiem
//   protokołu. Moduł zawiera definicje typów, stałe oraz czyste procedury walidacji ramek; nie wykonuje
//   operacji wejścia i wyjścia.
// Zależności: brak zależności modułowych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Ścieżka punktu wymiany protokołu względem adresu bramy. Każde żądanie jest przesyłane metodą POST
 * jako obiekt JSON, a odpowiedź jest strumieniem ramek JSON rozdzielonych znakiem nowego wiersza.
 */
const CLOUD_EXCHANGE_PATH = "/v1/cloud/exchange";

/**
 * Typ nośnika odpowiedzi ze strumieniem ramek rozdzielonych znakiem nowego wiersza.
 */
const CLOUD_FRAME_MEDIA_TYPE = "application/x-ndjson";

/**
 * Nazwa operacji protokołu. Wartość `sesja` otwiera sesję środowiska, `exec` uruchamia proces, `put`
 * zapisuje plik w środowisku, `get` odczytuje plik ze środowiska, a `koniec` zamyka sesję.
 */
type CloudOperation = "sesja" | "exec" | "put" | "get" | "koniec";

/**
 * Wspólna część każdego żądania protokołu.
 *
 * Pole `op` nazywa operację. Pole `strefa` wskazuje rodzaj środowiska chmurowego (na przykład `linux`,
 * `windows`, `android` lub `studio`). Pole `zadanie` zawiera identyfikator sesji środowiska nadany
 * przez bramę; żądanie otwarcia sesji go nie zawiera.
 */
interface CloudRequestBase {
  op: CloudOperation;
  strefa: string;
  zadanie?: string;
}

/**
 * Żądanie otwarcia sesji środowiska chmurowego.
 *
 * Pole `srodowisko` zawiera identyfikator konkretnego środowiska albo pozostaje nieokreślone, gdy
 * brama ma przydzielić środowisko samodzielnie. Pole `profil` zawiera nazwę profilu środowiska albo
 * pozostaje nieokreślone. Pole `klient` i pole `wersja` identyfikują program klienta.
 */
interface CloudSessionRequest extends CloudRequestBase {
  op: "sesja";
  srodowisko?: string;
  profil?: string;
  klient: string;
  wersja: string;
}

/**
 * Żądanie uruchomienia procesu w środowisku.
 *
 * Pole `argv` zawiera nazwę programu wraz z argumentami. Pole `cwd` wskazuje katalog roboczy. Pole `env`
 * dostarcza zmienne środowiskowe procesu. Pole `stdin` zawiera tekst podawany na standardowe wejście.
 * Pole `limitMs` ogranicza czas trwania procesu w milisekundach.
 */
interface CloudExecRequest extends CloudRequestBase {
  op: "exec";
  zadanie: string;
  argv: string[];
  cwd?: string;
  env?: Record<string, string>;
  stdin?: string;
  limitMs?: number;
}

/**
 * Żądanie zapisu pliku w środowisku. Pole `sciezka` wskazuje plik docelowy, pole `dane` zawiera treść
 * pliku w kodowaniu Base64, a pole `rozmiar` zawiera liczbę bajtów treści przed zakodowaniem.
 */
interface CloudPutRequest extends CloudRequestBase {
  op: "put";
  zadanie: string;
  sciezka: string;
  dane: string;
  rozmiar: number;
}

/**
 * Żądanie odczytu pliku ze środowiska. Pole `sciezka` wskazuje plik źródłowy.
 */
interface CloudGetRequest extends CloudRequestBase {
  op: "get";
  zadanie: string;
  sciezka: string;
}

/**
 * Żądanie zamknięcia sesji środowiska. Brama zwalnia zasoby sesji i kończy jej procesy.
 */
interface CloudCloseRequest extends CloudRequestBase {
  op: "koniec";
  zadanie: string;
}

/**
 * Unia wszystkich żądań protokołu rozłączna po polu `op`.
 */
type CloudRequest = CloudSessionRequest | CloudExecRequest | CloudPutRequest | CloudGetRequest | CloudCloseRequest;

/**
 * Strumień wyjścia procesu przenoszony w ramce `wyjscie`.
 */
type CloudOutputStream = "stdout" | "stderr";

/**
 * Ramka wyjścia procesu. Pole `strumien` wskazuje strumień źródłowy, a pole `tekst` zawiera fragment
 * wyjścia w kodowaniu UTF-8; fragment nie musi kończyć się znakiem nowego wiersza.
 */
interface CloudOutputFrame {
  typ: "wyjscie";
  strumien: CloudOutputStream;
  tekst: string;
}

/**
 * Ramka postępu operacji. Pole `tekst` zawiera czytelny komunikat o stanie operacji.
 */
interface CloudProgressFrame {
  typ: "postep";
  tekst: string;
}

/**
 * Ramka kończąca odpowiedź.
 *
 * Pole `ok` jest prawdziwe, gdy operacja powiodła się. Pole `wynik` zawiera wynik operacji właściwy dla
 * jej rodzaju albo wartość `null`. Pole `blad` zawiera komunikat błędu, gdy operacja się nie powiodła.
 * Pole `kod` zawiera stabilny identyfikator przyczyny błędu nadany przez bramę, jeżeli go ustalono.
 */
interface CloudEndFrame {
  typ: "koniec";
  ok: boolean;
  wynik?: unknown;
  blad?: string;
  kod?: string;
}

/**
 * Unia ramek odpowiedzi rozłączna po polu `typ`.
 */
type CloudFrame = CloudOutputFrame | CloudProgressFrame | CloudEndFrame;

/**
 * Wynik otwarcia sesji zwracany w ramce `koniec`.
 *
 * Pole `zadanie` zawiera identyfikator nadanej sesji. Pole `wbudowany` zawiera ścieżkę programu Code CLI
 * w środowisku, gdy środowisko dostarcza go samo, albo wartość `null`, gdy program wymaga dostarczenia.
 */
interface CloudSessionResult {
  zadanie: string;
  wbudowany: string | null;
}

/**
 * Wynik wykonania procesu zwracany w ramce `koniec`.
 *
 * Pole `kod` zawiera kod wyjścia albo wartość `null`, gdy proces zakończył się sygnałem. Pole `sygnal`
 * zawiera nazwę sygnału kończącego proces albo wartość `null`. Pole `przekroczono` jest prawdziwe, gdy
 * proces przerwano z powodu przekroczenia limitu czasu.
 */
interface CloudExecResult {
  kod: number | null;
  sygnal: string | null;
  przekroczono: boolean;
}

/**
 * Wynik odczytu pliku zwracany w ramce `koniec`. Pole `dane` zawiera treść pliku w kodowaniu Base64, a
 * pole `rozmiar` liczbę bajtów treści przed zakodowaniem.
 */
interface CloudGetResult {
  dane: string;
  rozmiar: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Rozpoznaje ramkę odpowiedzi na podstawie obiektu odczytanego z wiersza strumienia.
 *
 * @param value Wartość odczytana z wiersza strumienia odpowiedzi.
 * @returns Ramka o zweryfikowanym kształcie albo wartość `undefined`, gdy kształt jest niepoprawny albo
 *   typ ramki jest nieznany.
 */
function parseCloudFrame(value: unknown): CloudFrame | undefined {
  if (!isRecord(value)) return undefined;
  if (value["typ"] === "wyjscie") {
    const stream = value["strumien"];
    if ((stream !== "stdout" && stream !== "stderr") || typeof value["tekst"] !== "string") return undefined;
    return { typ: "wyjscie", strumien: stream, tekst: value["tekst"] };
  }
  if (value["typ"] === "postep") {
    return typeof value["tekst"] === "string" ? { typ: "postep", tekst: value["tekst"] } : undefined;
  }
  if (value["typ"] === "koniec") {
    if (typeof value["ok"] !== "boolean") return undefined;
    const frame: CloudEndFrame = { typ: "koniec", ok: value["ok"] };
    if ("wynik" in value) frame.wynik = value["wynik"];
    if (typeof value["blad"] === "string") frame.blad = value["blad"];
    if (typeof value["kod"] === "string") frame.kod = value["kod"];
    return frame;
  }
  return undefined;
}

/**
 * Sprawdza kształt wyniku otwarcia sesji.
 *
 * @param value Pole `wynik` ramki końcowej.
 * @returns Wynik o zweryfikowanym kształcie albo wartość `undefined`, gdy kształt jest niepoprawny.
 */
function parseSessionResult(value: unknown): CloudSessionResult | undefined {
  if (!isRecord(value) || typeof value["zadanie"] !== "string" || value["zadanie"] === "") return undefined;
  const bundled = value["wbudowany"];
  if (bundled !== null && bundled !== undefined && typeof bundled !== "string") return undefined;
  return { zadanie: value["zadanie"], wbudowany: typeof bundled === "string" ? bundled : null };
}

/**
 * Sprawdza kształt wyniku wykonania procesu.
 *
 * @param value Pole `wynik` ramki końcowej.
 * @returns Wynik o zweryfikowanym kształcie albo wartość `undefined`, gdy kształt jest niepoprawny.
 */
function parseExecResult(value: unknown): CloudExecResult | undefined {
  if (!isRecord(value)) return undefined;
  const code = value["kod"];
  const signal = value["sygnal"];
  if (code !== null && typeof code !== "number") return undefined;
  if (signal !== null && signal !== undefined && typeof signal !== "string") return undefined;
  return { kod: code, sygnal: typeof signal === "string" ? signal : null, przekroczono: value["przekroczono"] === true };
}

/**
 * Sprawdza kształt wyniku odczytu pliku.
 *
 * @param value Pole `wynik` ramki końcowej.
 * @returns Wynik o zweryfikowanym kształcie albo wartość `undefined`, gdy kształt jest niepoprawny.
 */
function parseGetResult(value: unknown): CloudGetResult | undefined {
  if (!isRecord(value) || typeof value["dane"] !== "string" || typeof value["rozmiar"] !== "number") return undefined;
  return { dane: value["dane"], rozmiar: value["rozmiar"] };
}

export {
  CLOUD_EXCHANGE_PATH,
  CLOUD_FRAME_MEDIA_TYPE,
  parseCloudFrame,
  parseSessionResult,
  parseExecResult,
  parseGetResult,
};
export type {
  CloudOperation,
  CloudRequestBase,
  CloudSessionRequest,
  CloudExecRequest,
  CloudPutRequest,
  CloudGetRequest,
  CloudCloseRequest,
  CloudRequest,
  CloudOutputStream,
  CloudOutputFrame,
  CloudProgressFrame,
  CloudEndFrame,
  CloudFrame,
  CloudSessionResult,
  CloudExecResult,
  CloudGetResult,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
