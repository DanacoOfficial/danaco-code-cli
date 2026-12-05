// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/transport-http.ts
// Responsibility:   moduł udostępnia transport po protokole HTTP w wariancie zwykłym oraz strumieniowym, wysyłając żądania metodą POST i dostarczając wiadomości z odpowiedzi w formacie JSON albo strumienia zdarzeń serwera w ramach jednej sesji. Po inicjalizacji transport dołącza nagłówek identyfikatora sesji, odbiera wiadomości serwera spoza żądania jednorazowym strumieniem metody GET, a kod odpowiedzi spoza zakresu powodzenia jest zwracany jako błąd transportu.
// Dependencies:     moduł korzysta z funkcji err i ok oraz typu Result modułu shared, z funkcji pomocniczych transportu zdarzeń serwera oraz z typów odpowiedzi, wiadomości, transportu i konfiguracji transportu.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import {
  HTTP_SCHEMES,
  armTimeout,
  callError,
  closedError,
  combineSignals,
  createSseParser,
  describeError,
  exceedsLimit,
  httpError,
  parseJsonRpcBatch,
  parseUrl,
  tooLargeError,
  utf8Bytes,
} from "./transport-sse.ts";
import type { TimeoutArm } from "./transport-sse.ts";
import type {
  HttpResponsePort,
  JsonRpcMessage,
  JsonRpcRequest,
  McpTransport,
  NetworkTransportSpec,
  TransportDeps,
  TransportError,
  TransportHandlers,
  TransportKind,
} from "./transport-types.ts";

const DIAG_NOTES = 8;

/** Zwraca wiadomość jako żądanie JSON-RPC, gdy ma zarazem metodę i identyfikator. */
function asRequest(message: JsonRpcMessage): JsonRpcRequest | undefined {
  return "method" in message && "id" in message ? message : undefined;
}

/** Wyodrębnia podstawowy typ zawartości odpowiedzi bez parametrów. */
function contentTypeOf(response: HttpResponsePort): string {
  const raw = response.header("content-type") ?? "";
  const head = raw.split(";")[0];
  return head === undefined ? "" : head.trim().toLowerCase();
}

/**
 * Transport HTTP/streamable-http. `send` wykonuje POST i dostarcza wiadomości z odpowiedzi
 * (JSON albo SSE). Po inicjalizacji otwiera jednorazowy strumień GET na wiadomości serwera; jego
 * brak (na przykład HTTP 405) nie jest błędem połączenia, bo kanał żądań dalej działa.
 */
class HttpTransport implements McpTransport {
  readonly kind: TransportKind;
  readonly #deps: TransportDeps;
  readonly #headers: Record<string, string>;
  readonly #baseUrl: URL;
  readonly #notes: string[] = [];
  #handlers: TransportHandlers | undefined;
  #sessionId: string | undefined;
  #protocolVersion: string | undefined;
  #lastEventId: string | undefined;
  #listenAbort: AbortController | undefined;
  #listening = false;
  #opened = false;
  #closed = false;

  constructor(baseUrl: URL, spec: NetworkTransportSpec, deps: TransportDeps) {
    this.kind = spec.kind === "streamable-http" ? "streamable-http" : "http";
    this.#baseUrl = baseUrl;
    this.#deps = deps;
    this.#headers = { ...(spec.headers ?? {}) };
  }

  /** Wskazuje, czy transport został zamknięty. */
  get closed(): boolean {
    return this.#closed;
  }

  /**
   * Otwiera transport i zapisuje procedury obsługi. Transport zamknięty albo już otwarty zwraca
   * odpowiedni błąd.
   *
   * @param handlers Procedury obsługi odbioru wiadomości oraz zamknięcia transportu.
   * @returns Obietnica z wynikiem pomyślnym albo wynikiem błędu transportu.
   */
  open(handlers: TransportHandlers): Promise<Result<void, TransportError>> {
    if (this.#closed) return Promise.resolve(err(closedError()));
    if (this.#opened) return Promise.resolve(err({ code: "config", message: "transport już otwarty" }));
    this.#opened = true;
    this.#handlers = handlers;
    return Promise.resolve(ok(undefined));
  }

  /**
   * Wysyła wiadomość JSON-RPC metodą POST i dostarcza wiadomości z odpowiedzi serwera. Odpowiedź
   * inicjalizacji utrwala identyfikator sesji, a po inicjalizacji otwierany jest strumień wiadomości serwera.
   *
   * @param message Wiadomość JSON-RPC przeznaczona do wysłania.
   * @returns Obietnica z wynikiem pomyślnym po dostarczeniu odpowiedzi albo wynikiem błędu transportu.
   */
  async send(message: JsonRpcMessage): Promise<Result<void, TransportError>> {
    if (this.#closed) return err(closedError());
    const request = asRequest(message);
    const isInit = request !== undefined && request.method === "initialize";
    if (isInit && request !== undefined) this.#captureProtocol(request);
    const arm = armTimeout(this.#deps.clock, this.#deps.limits.callTimeoutMs);
    let response: HttpResponsePort;
    try {
      response = await this.#deps.network.fetch(this.#baseUrl.href, {
        method: "POST",
        headers: this.#postHeaders(isInit),
        body: JSON.stringify(message),
        signal: arm.signal,
      });
    } catch (error) {
      arm.disarm();
      return err(callError(arm.timedOut(), error));
    }
    if (isInit && response.status >= 200 && response.status < 300) this.#captureSession(response);
    const outcome = await this.#readResponse(response, arm, isInit);
    arm.disarm();
    return outcome;
  }

  /** Zamyka transport: przerywa strumień wiadomości serwera oraz oznacza transport jako zamknięty. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#listenAbort?.abort();
    this.#note("zamknięte przez klienta");
  }

  /** Zwraca tekstowy opis diagnostyczny transportu w postaci obiektu JSON. */
  diagnostics(): string {
    return JSON.stringify({
      kind: this.kind,
      url: this.#baseUrl.href,
      sessionId: this.#sessionId,
      protocolVersion: this.#protocolVersion,
      listening: this.#listening,
      lastEventId: this.#lastEventId,
      closed: this.#closed,
      notes: this.#notes,
    });
  }

  #note(text: string): void {
    this.#notes.push(text);
    if (this.#notes.length > DIAG_NOTES) this.#notes.shift();
  }

  #captureProtocol(request: JsonRpcRequest): void {
    const params = request.params;
    if (typeof params !== "object" || params === null || Array.isArray(params)) return;
    const version = (params as Record<string, unknown>)["protocolVersion"];
    if (typeof version === "string") this.#protocolVersion = version;
  }

  #captureSession(response: HttpResponsePort): void {
    const sid = response.header("mcp-session-id");
    if (sid !== undefined && sid !== "") this.#sessionId = sid;
  }

  #postHeaders(isInit: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...this.#headers,
    };
    if (this.#protocolVersion !== undefined) headers["MCP-Protocol-Version"] = this.#protocolVersion;
    if (!isInit && this.#sessionId !== undefined) headers["Mcp-Session-Id"] = this.#sessionId;
    return headers;
  }

  async #readResponse(response: HttpResponsePort, arm: TimeoutArm, isInit: boolean): Promise<Result<void, TransportError>> {
    const status = response.status;
    if (status === 202) {
      await this.#drain(response);
      if (isInit) this.#startListening();
      return ok(undefined);
    }
    if (status < 200 || status >= 300) {
      await this.#drain(response);
      return err(httpError(status));
    }
    const type = contentTypeOf(response);
    let result: Result<void, TransportError>;
    if (type === "text/event-stream") result = await this.#readEventStream(response, arm);
    else if (type === "application/json") result = await this.#readJson(response);
    else {
      await this.#drain(response);
      result = ok(undefined);
    }
    if (result.ok && isInit) this.#startListening();
    return result;
  }

  async #drain(response: HttpResponsePort): Promise<void> {
    try {
      await response.text();
    } catch {
      // Ciało odpowiedzi bez znaczenia; pochłonięcie błędu odczytu jest zamierzone.
    }
  }

  async #readJson(response: HttpResponsePort): Promise<Result<void, TransportError>> {
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      return err(callError(false, error));
    }
    if (exceedsLimit(utf8Bytes(text), this.#deps.limits.maxOutputBytes)) return err(tooLargeError());
    for (const message of parseJsonRpcBatch(text)) this.#handlers?.message(message);
    return ok(undefined);
  }

  async #readEventStream(response: HttpResponsePort, arm: TimeoutArm): Promise<Result<void, TransportError>> {
    const body = response.stream();
    if (body === undefined) return this.#readJson(response);
    const parser = createSseParser();
    const max = this.#deps.limits.maxOutputBytes;
    let total = 0;
    try {
      for await (const chunk of body) {
        total += utf8Bytes(chunk);
        if (exceedsLimit(total, max)) return err(tooLargeError());
        for (const event of parser.push(chunk)) {
          if (event.id !== undefined) this.#lastEventId = event.id;
          if (event.event === "message") for (const message of parseJsonRpcBatch(event.data)) this.#handlers?.message(message);
        }
      }
    } catch (error) {
      return err(callError(arm.timedOut(), error));
    }
    return ok(undefined);
  }

  #listenHeaders(): Record<string, string> {
    const headers: Record<string, string> = { Accept: "text/event-stream", ...this.#headers };
    if (this.#protocolVersion !== undefined) headers["MCP-Protocol-Version"] = this.#protocolVersion;
    if (this.#sessionId !== undefined) headers["Mcp-Session-Id"] = this.#sessionId;
    if (this.#lastEventId !== undefined) headers["Last-Event-ID"] = this.#lastEventId;
    return headers;
  }

  #startListening(): void {
    if (this.#listening || this.#closed) return;
    this.#listening = true;
    void this.#listen();
  }

  async #listen(): Promise<void> {
    if (this.#closed) return;
    const lifecycle = new AbortController();
    this.#listenAbort = lifecycle;
    const arm = armTimeout(this.#deps.clock, this.#deps.limits.connectTimeoutMs);
    const signal = combineSignals(lifecycle.signal, arm.signal);
    let response: HttpResponsePort;
    try {
      response = await this.#deps.network.fetch(this.#baseUrl.href, { method: "GET", headers: this.#listenHeaders(), signal });
    } catch (error) {
      arm.disarm();
      this.#note(`strumień serwera niedostępny: ${describeError(error)}`);
      this.#listening = false;
      return;
    }
    arm.disarm();
    if (response.status !== 200) {
      this.#note(`strumień serwera niedostępny: HTTP ${response.status}`);
      this.#listening = false;
      return;
    }
    const body = response.stream();
    if (body !== undefined) await this.#pumpListen(body, lifecycle);
    this.#listening = false;
  }

  async #pumpListen(body: AsyncIterable<string>, lifecycle: AbortController): Promise<void> {
    const parser = createSseParser();
    try {
      for await (const chunk of body) {
        if (this.#closed || lifecycle.signal.aborted) break;
        for (const event of parser.push(chunk)) {
          if (event.id !== undefined) this.#lastEventId = event.id;
          if (event.event === "message") this.#deliverGuarded(event.data);
        }
      }
    } catch {
      // Zakończenie albo przerwanie strumienia serwera jest normalne; kanał żądań dalej działa.
    }
  }

  #deliverGuarded(data: string): void {
    if (exceedsLimit(utf8Bytes(data), this.#deps.limits.maxOutputBytes)) {
      this.#note("odrzucono zbyt dużą wiadomość serwera");
      return;
    }
    for (const message of parseJsonRpcBatch(data)) this.#handlers?.message(message);
  }
}

/**
 * Buduje transport po protokole HTTP w wariancie zwykłym albo strumieniowym dla serwera sieciowego.
 *
 * @param spec Specyfikacja transportu sieciowego obejmująca adres docelowy oraz nagłówki.
 * @param deps Zależności transportu udostępniane utworzonemu połączeniu.
 * @returns Wynik pomyślny z utworzonym transportem albo wynik błędu konfiguracji adresu.
 */
function createHttpTransport(spec: NetworkTransportSpec, deps: TransportDeps): Result<McpTransport, TransportError> {
  const url = parseUrl(spec.url, HTTP_SCHEMES);
  if (!url.ok) return url;
  return ok(new HttpTransport(url.value, spec, deps));
}

export { createHttpTransport };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
