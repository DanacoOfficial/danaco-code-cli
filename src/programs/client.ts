// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: klient połączenia z programem nad dowolnym transportem.
// Odpowiedzialność: moduł udostępnia klienta połączenia z programem działającego nad dowolnym
// transportem z kontraktu. Klient koreluje identyfikatory żądań, pilnuje limitu czasu wywołania oraz
// górnego rozmiaru wyniku, rozsyła powiadomienia serwera i obsługuje żądania serwera przez zarejestrowane
// procedury obsługi. Treść serwera jest traktowana jako dane, dlatego wynik przekraczający limit zwraca
// błąd przekroczenia rozmiaru.
// Zależności: moduł korzysta z funkcji err i ok oraz typów Clock i Result modułu shared, z typów modelu
// połączenia z programem oraz z typów wiadomości, klienta, transportu i konfiguracji transportu.

import { err, ok } from "../shared/index.ts";
import type { Clock, Result } from "../shared/index.ts";
import type { InitializeResult, ServerCapabilities } from "./mcp-types.ts";
import type {
  JsonRpcMessage,
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
  McpCallOptions,
  McpClient,
  McpTransport,
  ServerRequestHandler,
  TransportDeps,
  TransportError,
  TransportErrorCode,
} from "./transport-types.ts";

/** Dane klienta dołączane do żądania inicjalizacji jako tożsamość klienta: wersja protokołu, nazwa oraz wersja. */
interface McpClientInfo {
  protocolVersion: string;
  name: string;
  version: string;
}

/** Domyślne dane klienta stosowane, gdy integrator nie poda własnej tożsamości klienta. */
const DEFAULT_CLIENT_INFO: McpClientInfo = {
  protocolVersion: "2025-06-18",
  name: "danaco-code",
  version: "1.1.0",
};

const JSON_RPC_INTERNAL_ERROR = -32603;

function clientError(code: TransportErrorCode, message: string): TransportError {
  return { code, message };
}

/**
 * Oblicza rozmiar wartości w bajtach kodowania UTF-8 po serializacji do JSON; wartość nieokreślona ma
 * rozmiar zero.
 *
 * @param value Wartość, której rozmiar w bajtach jest obliczany.
 * @returns Rozmiar wartości w bajtach kodowania UTF-8.
 */
function byteLength(value: unknown): number {
  if (value === undefined) return 0;
  return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
}

function isResponse(message: JsonRpcMessage): message is JsonRpcResponse {
  return "id" in message && !("method" in message);
}

function isServerRequest(message: JsonRpcMessage): message is JsonRpcRequest {
  return "id" in message && "method" in message;
}

function isNotification(message: JsonRpcMessage): message is JsonRpcNotification {
  return !("id" in message) && "method" in message;
}

interface PendingCall {
  resolve(result: Result<unknown, TransportError>): void;
  cancel(): void;
}

/**
 * Klient połączenia z programem korelujący żądania JSON-RPC jednego serwera nad dostarczonym
 * transportem. Klasa otwiera transport przy pierwszym wywołaniu, koreluje odpowiedzi z żądaniami po
 * identyfikatorze, egzekwuje limit czasu wywołania oraz górny rozmiar wyniku, rozsyła powiadomienia
 * serwera i obsługuje żądania serwera przez zarejestrowane procedury obsługi.
 */
class StandardMcpClient implements McpClient {
  readonly serverName: string;
  capabilities: ServerCapabilities = {};
  readonly #transport: McpTransport;
  readonly #clock: Clock;
  readonly #maxOutputBytes: number;
  readonly #callTimeoutMs: number;
  readonly #info: McpClientInfo;
  readonly #pending = new Map<number, PendingCall>();
  readonly #notifications = new Map<string, Set<(params: unknown) => void>>();
  readonly #serverHandlers = new Map<string, ServerRequestHandler>();
  #nextId = 1;
  #opened = false;
  #closed = false;

  constructor(serverName: string, transport: McpTransport, deps: TransportDeps, info: McpClientInfo = DEFAULT_CLIENT_INFO) {
    this.serverName = serverName;
    this.#transport = transport;
    this.#clock = deps.clock;
    this.#maxOutputBytes = deps.limits.maxOutputBytes;
    this.#callTimeoutMs = deps.limits.callTimeoutMs;
    this.#info = info;
  }

  /** Wskazuje, czy klient albo jego transport został zamknięty. */
  get closed(): boolean {
    return this.#closed || this.#transport.closed;
  }

  async #ensureOpen(): Promise<Result<void, TransportError>> {
    if (this.#opened) return ok(undefined);
    const opened = await this.#transport.open({
      message: (message) => this.#receive(message),
      closed: (event) => this.#onClosed(event.reason),
    });
    if (opened.ok) this.#opened = true;
    return opened;
  }

  #receive(message: JsonRpcMessage): void {
    if (isResponse(message)) {
      this.#settle(message);
      return;
    }
    if (isServerRequest(message)) {
      void this.#serve(message);
      return;
    }
    if (isNotification(message)) {
      const handlers = this.#notifications.get(message.method);
      if (handlers !== undefined) for (const handler of [...handlers]) handler(message.params);
    }
  }

  #settle(message: JsonRpcResponse): void {
    const id = typeof message.id === "number" ? message.id : Number(message.id);
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    pending.cancel();
    if (message.error !== undefined) {
      pending.resolve(err(clientError("protocol", `MCP error ${message.error.code}: ${message.error.message}`)));
      return;
    }
    const size = byteLength(message.result);
    if (this.#maxOutputBytes > 0 && size > this.#maxOutputBytes) {
      pending.resolve(err(clientError("too_large", `MCP result of ${size} bytes exceeds the limit of ${this.#maxOutputBytes} bytes.`)));
      return;
    }
    pending.resolve(ok(message.result));
  }

  async #serve(message: JsonRpcRequest): Promise<void> {
    const handler = this.#serverHandlers.get(message.method);
    if (handler === undefined) {
      await this.#transport.send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } });
      return;
    }
    const controller = new AbortController();
    let result: Awaited<ReturnType<ServerRequestHandler>>;
    try {
      result = await handler(message.params, controller.signal);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await this.#transport.send({ jsonrpc: "2.0", id: message.id, error: { code: JSON_RPC_INTERNAL_ERROR, message: `Server request handler failed: ${reason}` } });
      return;
    }
    if (result.ok) await this.#transport.send({ jsonrpc: "2.0", id: message.id, result: result.value });
    else await this.#transport.send({ jsonrpc: "2.0", id: message.id, error: result.error });
  }

  #onClosed(reason: string): void {
    this.#closed = true;
    for (const pending of this.#pending.values()) {
      pending.cancel();
      pending.resolve(err(clientError("closed", reason)));
    }
    this.#pending.clear();
  }

  /**
   * Otwiera transport i wykonuje inicjalizację połączenia: wysyła żądanie inicjalizacji z danymi i
   * możliwościami klienta, zapisuje możliwości serwera, a następnie wysyła powiadomienie o zakończeniu
   * inicjalizacji.
   *
   * @returns Wynik pomyślny z wynikiem inicjalizacji serwera albo wynik błędu transportu.
   */
  async initialize(): Promise<Result<InitializeResult, TransportError>> {
    const opened = await this.#ensureOpen();
    if (!opened.ok) return opened;
    const params = {
      protocolVersion: this.#info.protocolVersion,
      capabilities: { roots: { listChanged: true }, sampling: {}, elicitation: {} },
      clientInfo: { name: this.#info.name, version: this.#info.version },
    };
    const result = await this.request("initialize", params);
    if (!result.ok) return result;
    const init = result.value as InitializeResult;
    this.capabilities = init.capabilities ?? {};
    this.notify("notifications/initialized");
    return ok(init);
  }

  /**
   * Wysyła żądanie o wskazanej metodzie i parametrach, otwierając w razie potrzeby transport. Zamknięty
   * klient zwraca błąd zamknięcia, a brak odpowiedzi w obowiązującym limicie czasu zwraca błąd przekroczenia
   * czasu wywołania.
   *
   * @param method Nazwa metody żądania wysyłanego do serwera.
   * @param params Opcjonalne parametry żądania.
   * @param options Opcje wywołania obejmujące limit czasu oraz sygnał przerwania.
   * @returns Wynik pomyślny z wynikiem odpowiedzi serwera albo wynik błędu transportu.
   */
  request(method: string, params?: unknown, options: McpCallOptions = {}): Promise<Result<unknown, TransportError>> {
    return this.#ensureOpen().then((opened) => {
      if (!opened.ok) return opened;
      if (this.closed) return err(clientError("closed", "the MCP client is closed"));
      return this.#dispatch(method, params, options);
    });
  }

  #dispatch(method: string, params: unknown, options: McpCallOptions): Promise<Result<unknown, TransportError>> {
    const id = this.#nextId++;
    const timeoutMs = options.timeoutMs ?? this.#callTimeoutMs;
    return new Promise<Result<unknown, TransportError>>((resolve) => {
      let cancelTimer = (): void => {};
      const finish = (result: Result<unknown, TransportError>): void => {
        options.signal?.removeEventListener("abort", onAbort);
        resolve(result);
      };
      const onAbort = (): void => {
        this.#pending.delete(id);
        cancelTimer();
        finish(err(clientError("closed", "the MCP request was aborted")));
      };
      if (options.signal?.aborted === true) {
        onAbort();
        return;
      }
      if (timeoutMs > 0) {
        cancelTimer = this.#clock.setTimeout(() => {
          this.#pending.delete(id);
          finish(err(clientError("call_timeout", `MCP request ${method} did not answer within ${timeoutMs} ms.`)));
        }, timeoutMs);
      }
      options.signal?.addEventListener("abort", onAbort, { once: true });
      this.#pending.set(id, { resolve: finish, cancel: cancelTimer });
      const message: JsonRpcRequest = { jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) };
      void this.#transport.send(message).then((sent) => {
        if (!sent.ok && this.#pending.delete(id)) {
          cancelTimer();
          finish(sent);
        }
      });
    });
  }

  /**
   * Wysyła do serwera powiadomienie o wskazanej metodzie i parametrach, bez oczekiwania na odpowiedź.
   *
   * @param method Nazwa metody powiadomienia wysyłanego do serwera.
   * @param params Opcjonalne parametry powiadomienia.
   */
  notify(method: string, params?: unknown): void {
    void this.#transport.send({ jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) });
  }

  /**
   * Rejestruje procedurę odbioru powiadomień serwera o wskazanej metodzie.
   *
   * @param method Nazwa metody powiadomienia, dla którego rejestrowany jest odbiór.
   * @param handler Procedura wywoływana z parametrami powiadomienia przy jego nadejściu.
   * @returns Funkcja wyrejestrowująca procedurę odbioru po jej wywołaniu.
   */
  onNotification(method: string, handler: (params: unknown) => void): () => void {
    const handlers = this.#notifications.get(method) ?? new Set();
    handlers.add(handler);
    this.#notifications.set(method, handlers);
    return () => {
      handlers.delete(handler);
    };
  }

  /**
   * Rejestruje procedurę obsługi żądania serwera o wskazanej metodzie.
   *
   * @param method Nazwa metody żądania serwera, dla którego rejestrowana jest procedura obsługi.
   * @param handler Procedura obsługi wywoływana z parametrami żądania serwera.
   * @returns Funkcja wyrejestrowująca procedurę obsługi po jej wywołaniu.
   */
  handleServerRequest(method: string, handler: ServerRequestHandler): () => void {
    this.#serverHandlers.set(method, handler);
    return () => {
      if (this.#serverHandlers.get(method) === handler) this.#serverHandlers.delete(method);
    };
  }

  /** Zamyka klienta i transport: odrzuca oczekujące żądania błędem zamknięcia oraz zamyka transport. */
  close(): void {
    this.#onClosed("the MCP client was closed locally");
    this.#transport.close();
  }

  /** Zwraca tekstowy opis diagnostyczny transportu klienta. */
  diagnostics(): string {
    return this.#transport.diagnostics();
  }
}

/**
 * Buduje klienta połączenia z programem korelującego żądania nad dowolnym transportem, zgodnego z
 * kontraktem funkcji tworzącej klienta.
 *
 * @param serverName Nazwa serwera przypisana tworzonemu klientowi.
 * @param transport Transport, nad którym działa klient.
 * @param deps Zależności transportu obejmujące limity, zegar oraz porty.
 * @param info Opcjonalne dane klienta; ich brak stosuje dane domyślne.
 * @returns Klient połączenia z programem gotowy do inicjalizacji i wywołań.
 */
function createMcpClient(serverName: string, transport: McpTransport, deps: TransportDeps, info?: McpClientInfo): McpClient {
  return new StandardMcpClient(serverName, transport, deps, info ?? DEFAULT_CLIENT_INFO);
}

export { createMcpClient, StandardMcpClient, DEFAULT_CLIENT_INFO, byteLength };
export type { McpClientInfo };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
