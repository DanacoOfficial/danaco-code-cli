// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: transport połączenia z programem po strumieniu zdarzeń serwera oraz wspólne funkcje sieciowe.
// Odpowiedzialność: moduł udostępnia transport oparty na strumieniu zdarzeń serwera z osobnym kanałem
// zdarzeń odbieranym metodą GET oraz kanałem żądań wysyłanym metodą POST, wraz z ponownym łączeniem z
// identyfikatorem ostatniego zdarzenia. Moduł udostępnia także wspólne funkcje sieciowe, obejmujące parser
// strumienia zdarzeń, uzbrajanie limitu czasu, łączenie sygnałów przerwania oraz mapowanie błędów odpowiedzi,
// wykorzystywane przez pozostałe transporty sieciowe.
// Zależności: moduł korzysta z funkcji backoff, err i ok oraz typów Clock i Result modułu shared oraz z
// typów odpowiedzi, wiadomości, transportu i konfiguracji transportu.

import { backoff, err, ok } from "../shared/index.ts";
import type { Clock, Result } from "../shared/index.ts";
import type {
  HttpResponsePort,
  JsonRpcMessage,
  McpTransport,
  NetworkTransportSpec,
  TransportDeps,
  TransportError,
  TransportErrorCode,
  TransportHandlers,
  TransportKind,
} from "./transport-types.ts";

/** Dozwolone schematy adresu dla transportów opartych na HTTP. */
const HTTP_SCHEMES: readonly string[] = ["http:", "https:"];
const SSE_MAX_RECONNECTS = 5;
const SSE_RECONNECT_BASE_MS = 500;
const SSE_RECONNECT_CAP_MS = 10_000;
const DIAG_NOTES = 8;
const LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"];

/** Pojedyncze zdarzenie SSE złożone przez parser z wierszy strumienia. */
interface SseEvent {
  event: string;
  data: string;
  id: string | undefined;
}

/** Parser strumienia SSE: każdy fragment tekstu zwraca kompletne zdarzenia. */
interface SseParser {
  push(chunk: string): SseEvent[];
}

/** Uzbrojony limit czasu dla jednego żądania sieciowego. */
interface TimeoutArm {
  signal: AbortSignal;
  disarm(): void;
  timedOut(): boolean;
}

/** Mapuje kod odpowiedzi HTTP na kod błędu transportu; 401/403 to brak autoryzacji, 5xx to sieć. */
function httpErrorCode(status: number): TransportErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status >= 500) return "network";
  return "protocol";
}

/** Tworzy błąd transportu o kodzie konfiguracji z podanym komunikatem. */
function configError(message: string): TransportError {
  return { code: "config", message };
}

/** Tworzy błąd transportu o kodzie protokołu z podanym komunikatem. */
function protocolError(message: string): TransportError {
  return { code: "protocol", message };
}

/** Tworzy błąd transportu o kodzie zamknięcia; domyślny komunikat oznacza zamknięty transport. */
function closedError(message = "transport jest zamknięty"): TransportError {
  return { code: "closed", message };
}

/** Tworzy błąd transportu o kodzie przekroczenia rozmiaru wyniku. */
function tooLargeError(): TransportError {
  return { code: "too_large", message: "odpowiedź przekroczyła limit rozmiaru wyniku" };
}

/** Zwraca komunikat błędu z obiektu wyjątku albo jego reprezentację tekstową. */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Tworzy błąd nawiązania połączenia: przekroczenie limitu czasu daje kod przekroczenia czasu połączenia,
 * a pozostałe przyczyny dają kod błędu sieci z opisem przyczyny.
 *
 * @param timedOut Znacznik przekroczenia limitu czasu nawiązania połączenia.
 * @param cause Opcjonalna przyczyna niepowodzenia uwzględniana w komunikacie.
 * @returns Błąd transportu opisujący niepowodzenie nawiązania połączenia.
 */
function connectError(timedOut: boolean, cause?: unknown): TransportError {
  if (timedOut) return { code: "connect_timeout", message: "przekroczono limit czasu połączenia" };
  return { code: "network", message: `połączenie nie powiodło się: ${describeError(cause)}` };
}

/**
 * Tworzy błąd wywołania: przekroczenie limitu czasu daje kod przekroczenia czasu wywołania, a pozostałe
 * przyczyny dają kod błędu sieci z opisem przyczyny.
 *
 * @param timedOut Znacznik przekroczenia limitu czasu wywołania.
 * @param cause Opcjonalna przyczyna niepowodzenia uwzględniana w komunikacie.
 * @returns Błąd transportu opisujący niepowodzenie wywołania.
 */
function callError(timedOut: boolean, cause?: unknown): TransportError {
  if (timedOut) return { code: "call_timeout", message: "przekroczono limit czasu żądania" };
  return { code: "network", message: `żądanie nie powiodło się: ${describeError(cause)}` };
}

/**
 * Tworzy błąd transportu na podstawie kodu odpowiedzi HTTP, zachowując kod odpowiedzi oraz mapując go na
 * odpowiedni kod błędu transportu.
 *
 * @param status Kod odpowiedzi HTTP zwrócony przez serwer.
 * @returns Błąd transportu odpowiadający kodowi odpowiedzi.
 */
function httpError(status: number): TransportError {
  return { code: httpErrorCode(status), message: `serwer odpowiedział kodem HTTP ${status}`, httpStatus: status };
}

/** Liczba bajtów tekstu w UTF-8 bez zbędnej alokacji kopii. */
function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** Czy liczba bajtów przekracza limit; limit mniejszy lub równy zeru oznacza brak limitu. */
function exceedsLimit(bytes: number, maxOutputBytes: number): boolean {
  return maxOutputBytes > 0 && bytes > maxOutputBytes;
}

/** Łączy dwa sygnały przerwania w jeden, przerywany gdy przerwany zostanie którykolwiek ze źródeł. */
function combineSignals(first: AbortSignal, second: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const relay = (): void => controller.abort();
  if (first.aborted || second.aborted) controller.abort();
  else {
    first.addEventListener("abort", relay, { once: true });
    second.addEventListener("abort", relay, { once: true });
  }
  return controller.signal;
}

/** Uzbraja limit czasu: zwraca sygnał przerwania po `ms`, funkcję rozbrojenia i znacznik wyczerpania. */
function armTimeout(clock: Clock, ms: number): TimeoutArm {
  const controller = new AbortController();
  let fired = false;
  const stop = ms > 0 ? clock.setTimeout(() => {
    fired = true;
    controller.abort();
  }, ms) : undefined;
  return {
    signal: controller.signal,
    disarm: () => stop?.(),
    timedOut: () => fired,
  };
}

/** Sprawdza i rozkłada adres na obiekt URL o dozwolonym schemacie. */
function parseUrl(raw: string, schemes: readonly string[]): Result<URL, TransportError> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return err(configError(`niepoprawny adres URL: ${raw}`));
  }
  if (!schemes.includes(url.protocol)) return err(configError(`niedozwolony schemat adresu: ${url.protocol}`));
  return ok(url);
}

/** Czy host adresu jest adresem pętli zwrotnej (wymóg trybu integracji z IDE). */
function isLoopbackHost(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return LOOPBACK_HOSTS.includes(host) || host.endsWith(".localhost");
}

/** Składa wiadomości JSON-RPC z tekstu; obsługuje pojedynczy obiekt i wsad (tablicę). */
function parseJsonRpcBatch(text: string): JsonRpcMessage[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  const items = Array.isArray(value) ? value : [value];
  return items.filter((item): item is JsonRpcMessage => typeof item === "object" && item !== null && !Array.isArray(item));
}

/** Tworzy przyrostowy parser SSE zgodny z formatem `field: value` i pustą linią kończącą zdarzenie. */
function createSseParser(): SseParser {
  let buffer = "";
  let dataLines: string[] = [];
  let eventName = "message";
  let lastId: string | undefined;
  const flush = (out: SseEvent[]): void => {
    if (dataLines.length > 0) out.push({ event: eventName, data: dataLines.join("\n"), id: lastId });
    dataLines = [];
    eventName = "message";
  };
  const handleLine = (line: string, out: SseEvent[]): void => {
    if (line === "") {
      flush(out);
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") dataLines.push(value);
    else if (field === "event") eventName = value;
    else if (field === "id") lastId = value;
  };
  return {
    push(chunk: string): SseEvent[] {
      buffer += chunk.replace(/\r\n?/g, "\n");
      const out: SseEvent[] = [];
      let nl = buffer.indexOf("\n");
      while (nl !== -1) {
        handleLine(buffer.slice(0, nl), out);
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf("\n");
      }
      return out;
    },
  };
}

/**
 * Transport SSE: strumień zdarzeń serwera przez GET i wysyłka żądań przez POST pod adres podany
 * w zdarzeniu `endpoint`. Obsługuje warianty `sse` i `sse-ide` (różnica: wymóg hosta pętli zwrotnej
 * egzekwowany przez fabrykę transportu IDE).
 */
class SseTransport implements McpTransport {
  readonly kind: TransportKind;
  readonly #deps: TransportDeps;
  readonly #headers: Record<string, string>;
  readonly #baseUrl: URL;
  readonly #notes: string[] = [];
  #handlers: TransportHandlers | undefined;
  #endpoint: URL | undefined;
  #lifecycle: AbortController | undefined;
  #lastEventId: string | undefined;
  #reconnects = 0;
  #cancelReconnect: (() => void) | undefined;
  #opened = false;
  #closed = false;

  constructor(baseUrl: URL, spec: NetworkTransportSpec, deps: TransportDeps, ide: boolean) {
    this.kind = ide ? "sse-ide" : "sse";
    this.#baseUrl = baseUrl;
    this.#deps = deps;
    this.#headers = { ...(spec.headers ?? {}) };
  }

  /** Wskazuje, czy transport został zamknięty. */
  get closed(): boolean {
    return this.#closed;
  }

  /**
   * Otwiera transport i uruchamia strumień zdarzeń serwera. Transport zamknięty albo już otwarty zwraca
   * odpowiedni błąd.
   *
   * @param handlers Procedury obsługi odbioru wiadomości oraz zamknięcia transportu.
   * @returns Obietnica z wynikiem pomyślnym po ustaleniu kanału żądań albo wynikiem błędu transportu.
   */
  open(handlers: TransportHandlers): Promise<Result<void, TransportError>> {
    if (this.#closed) return Promise.resolve(err(closedError()));
    if (this.#opened) return Promise.resolve(err(configError("transport już otwarty")));
    this.#opened = true;
    this.#handlers = handlers;
    return this.#openStream(false);
  }

  /**
   * Wysyła wiadomość JSON-RPC metodą POST pod ustalony adres kanału żądań. Transport zamknięty albo brak
   * ustalonego kanału żądań zwraca odpowiedni błąd.
   *
   * @param message Wiadomość JSON-RPC przeznaczona do wysłania.
   * @returns Obietnica z wynikiem pomyślnym po wysłaniu albo wynikiem błędu transportu.
   */
  async send(message: JsonRpcMessage): Promise<Result<void, TransportError>> {
    if (this.#closed) return err(closedError());
    if (this.#endpoint === undefined) return err(protocolError("kanał żądań SSE nie został ustalony"));
    const arm = armTimeout(this.#deps.clock, this.#deps.limits.callTimeoutMs);
    let response: HttpResponsePort;
    try {
      response = await this.#deps.network.fetch(this.#endpoint.href, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...this.#headers },
        body: JSON.stringify(message),
        signal: arm.signal,
      });
    } catch (error) {
      arm.disarm();
      return err(callError(arm.timedOut(), error));
    }
    arm.disarm();
    if (response.status >= 200 && response.status < 300) return ok(undefined);
    return err(httpError(response.status));
  }

  /** Zamyka transport: anuluje zaplanowane wznowienie, przerywa strumień zdarzeń oraz oznacza transport jako zamknięty. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#cancelReconnect?.();
    this.#lifecycle?.abort();
    this.#note("zamknięte przez klienta");
  }

  /** Zwraca tekstowy opis diagnostyczny transportu w postaci obiektu JSON. */
  diagnostics(): string {
    return JSON.stringify({
      kind: this.kind,
      url: this.#baseUrl.href,
      endpoint: this.#endpoint?.href,
      lastEventId: this.#lastEventId,
      reconnects: this.#reconnects,
      closed: this.#closed,
      notes: this.#notes,
    });
  }

  #note(text: string): void {
    this.#notes.push(text);
    if (this.#notes.length > DIAG_NOTES) this.#notes.shift();
  }

  #streamHeaders(resume: boolean): Record<string, string> {
    return {
      Accept: "text/event-stream",
      ...this.#headers,
      ...(resume && this.#lastEventId !== undefined ? { "Last-Event-ID": this.#lastEventId } : {}),
    };
  }

  async #openStream(resume: boolean): Promise<Result<void, TransportError>> {
    const lifecycle = new AbortController();
    this.#lifecycle = lifecycle;
    const arm = armTimeout(this.#deps.clock, this.#deps.limits.connectTimeoutMs);
    const signal = combineSignals(lifecycle.signal, arm.signal);
    let response: HttpResponsePort;
    try {
      response = await this.#deps.network.fetch(this.#baseUrl.href, { method: "GET", headers: this.#streamHeaders(resume), signal });
    } catch (error) {
      arm.disarm();
      return err(connectError(arm.timedOut(), error));
    }
    if (response.status !== 200) {
      arm.disarm();
      return err(httpError(response.status));
    }
    const body = response.stream();
    if (body === undefined) {
      arm.disarm();
      return err(protocolError("odpowiedź SSE nie zawierała strumienia"));
    }
    return this.#consume(body, lifecycle, arm);
  }

  #consume(body: AsyncIterable<string>, lifecycle: AbortController, arm: TimeoutArm): Promise<Result<void, TransportError>> {
    return new Promise((resolve) => {
      let settled = false;
      const ready = (result: Result<void, TransportError>): void => {
        if (settled) return;
        settled = true;
        arm.disarm();
        resolve(result);
      };
      const pump = async (): Promise<void> => {
        const parser = createSseParser();
        try {
          for await (const chunk of body) {
            if (this.#closed || lifecycle.signal.aborted) break;
            for (const event of parser.push(chunk)) this.#onEvent(event, ready);
          }
          if (!settled) ready(err(closedError("strumień SSE zakończył się przed ustaleniem kanału żądań")));
          else this.#afterDisconnect("strumień zakończony");
        } catch (error) {
          if (!settled) ready(err(connectError(arm.timedOut(), error)));
          else this.#afterDisconnect(describeError(error));
        }
      };
      void pump();
    });
  }

  #onEvent(event: SseEvent, ready: (result: Result<void, TransportError>) => void): void {
    if (event.id !== undefined) this.#lastEventId = event.id;
    if (event.event === "endpoint") {
      this.#onEndpoint(event.data, ready);
      return;
    }
    if (event.event === "message") this.#deliver(event.data);
  }

  #onEndpoint(data: string, ready: (result: Result<void, TransportError>) => void): void {
    let resolved: URL;
    try {
      resolved = new URL(data, this.#baseUrl);
    } catch {
      ready(err(protocolError("niepoprawny adres kanału żądań SSE")));
      this.close();
      return;
    }
    if (resolved.origin !== this.#baseUrl.origin) {
      ready(err(protocolError("adres kanału żądań SSE ma inne źródło niż strumień")));
      this.close();
      return;
    }
    this.#endpoint = resolved;
    this.#reconnects = 0;
    this.#note("kanał żądań ustalony");
    ready(ok(undefined));
  }

  #deliver(data: string): void {
    if (exceedsLimit(utf8Bytes(data), this.#deps.limits.maxOutputBytes)) {
      this.#note("odrzucono zbyt dużą wiadomość");
      return;
    }
    for (const message of parseJsonRpcBatch(data)) this.#handlers?.message(message);
  }

  #afterDisconnect(reason: string): void {
    if (this.#closed) return;
    if (this.#reconnects >= SSE_MAX_RECONNECTS) {
      this.#fail(reason);
      return;
    }
    this.#reconnects += 1;
    const delay = backoff({ attempt: this.#reconnects, baseMs: SSE_RECONNECT_BASE_MS, capMs: SSE_RECONNECT_CAP_MS });
    this.#note(`ponowne łączenie za ${Math.round(delay)} ms`);
    this.#cancelReconnect = this.#deps.clock.setTimeout(() => {
      this.#cancelReconnect = undefined;
      void this.#reconnect();
    }, delay);
  }

  async #reconnect(): Promise<void> {
    if (this.#closed) return;
    const result = await this.#openStream(true);
    if (!result.ok) this.#afterDisconnect(result.error.message);
  }

  #fail(reason: string): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#cancelReconnect?.();
    this.#note(`zerwane: ${reason}`);
    this.#handlers?.closed({ reason });
  }
}

/**
 * Buduje transport oparty na strumieniu zdarzeń serwera dla serwera sieciowego.
 *
 * @param spec Specyfikacja transportu sieciowego obejmująca adres docelowy oraz nagłówki.
 * @param deps Zależności transportu udostępniane utworzonemu połączeniu.
 * @returns Wynik pomyślny z utworzonym transportem albo wynik błędu konfiguracji adresu.
 */
function createSseTransport(spec: NetworkTransportSpec, deps: TransportDeps): Result<McpTransport, TransportError> {
  const url = parseUrl(spec.url, HTTP_SCHEMES);
  if (!url.ok) return url;
  return ok(new SseTransport(url.value, spec, deps, false));
}

export {
  HTTP_SCHEMES,
  SseTransport,
  armTimeout,
  callError,
  closedError,
  combineSignals,
  configError,
  connectError,
  createSseParser,
  createSseTransport,
  describeError,
  exceedsLimit,
  httpError,
  httpErrorCode,
  isLoopbackHost,
  parseJsonRpcBatch,
  parseUrl,
  protocolError,
  tooLargeError,
  utf8Bytes,
};
export type { SseEvent, SseParser, TimeoutArm };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
