// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/transport-types.ts
// Responsibility:   moduł definiuje wspólny kontrakt typów transportu oraz klienta połączenia z programem, dzielony przez transport wejścia i wyjścia standardowego, transporty sieciowe, serwery działające w tym samym procesie oraz serwer pośredniczący konektorów. Obejmuje typy wiadomości JSON-RPC, rodzaje i błędy transportu, specyfikacje transportu, porty sieciowe oraz interfejsy transportu i klienta.
// Dependencies:     moduł korzysta z typów Clock i Result modułu shared oraz z typów wyniku inicjalizacji i możliwości serwera modelu połączenia z programem.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Clock, Result } from "@danaco-code-cli/shared/index.ts";
import type { InitializeResult, ServerCapabilities } from "./mcp-types.ts";

/** To identyfikator żądania JSON-RPC: liczba albo łańcuch znaków. */
type JsonRpcId = number | string;

/** To żądanie JSON-RPC: wersja protokołu, identyfikator, nazwa metody oraz opcjonalne parametry. */
interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: JsonRpcId;
  method: string;
  params?: unknown;
}

/** To powiadomienie JSON-RPC bez identyfikatora: wersja protokołu, nazwa metody oraz opcjonalne parametry. */
interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

/** To błąd JSON-RPC: kod liczbowy, komunikat oraz opcjonalne dane dodatkowe. */
interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

/** To odpowiedź JSON-RPC: wersja protokołu, identyfikator oraz wynik albo błąd. */
interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcError;
}

/** To wiadomość JSON-RPC: żądanie, powiadomienie albo odpowiedź. */
type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

/** To rodzaj transportu połączenia z programem. */
type TransportKind =
  | "stdio"
  | "http"
  | "streamable-http"
  | "sse"
  | "ws"
  | "sse-ide"
  | "ws-ide"
  | "sdk"
  | "proxy";

/** To kod błędu transportu klasyfikujący przyczynę niepowodzenia. */
type TransportErrorCode =
  | "connect_timeout"
  | "call_timeout"
  | "network"
  | "protocol"
  | "closed"
  | "too_large"
  | "unauthorized"
  | "config";

/** Błąd transportu; kod odpowiedzi HTTP jest mapowany na kod błędu, a status zachowywany w `httpStatus`. */
interface TransportError {
  code: TransportErrorCode;
  message: string;
  httpStatus?: number;
}

/** To zdarzenie zamknięcia transportu: przyczyna oraz opcjonalny kod zamknięcia. */
interface TransportClosed {
  reason: string;
  code?: number;
}

/** To procedury obsługi transportu: odbiór wiadomości oraz obsługa zamknięcia transportu. */
interface TransportHandlers {
  message(message: JsonRpcMessage): void;
  closed(event: TransportClosed): void;
}

/** To limity transportu: czas nawiązania połączenia, limit czasu wywołania oraz górny rozmiar wyniku w bajtach. */
interface TransportLimits {
  connectTimeoutMs: number;
  callTimeoutMs: number;
  maxOutputBytes: number;
}

/** To specyfikacja transportu wejścia i wyjścia standardowego: polecenie, argumenty, zmienne środowiskowe oraz katalog roboczy. */
interface StdioTransportSpec {
  kind: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

/** To specyfikacja transportu sieciowego: rodzaj, adres docelowy, opcjonalne nagłówki oraz opcjonalna nazwa wyświetlana. */
interface NetworkTransportSpec {
  kind: "http" | "streamable-http" | "sse" | "ws" | "sse-ide" | "ws-ide";
  url: string;
  headers?: Record<string, string>;
  displayName?: string;
}

/** To specyfikacja transportu serwera działającego w tym samym procesie: rodzaj oraz identyfikator serwera. */
interface SdkTransportSpec {
  kind: "sdk";
  serverId: string;
}

/** To specyfikacja transportu pośredniczącego: rodzaj, adres oraz opcjonalna nazwa wyświetlana. */
interface ProxyTransportSpec {
  kind: "proxy";
  url: string;
  displayName?: string;
}

/** To specyfikacja transportu w jednym z obsługiwanych wariantów. */
type TransportSpec = StdioTransportSpec | NetworkTransportSpec | SdkTransportSpec | ProxyTransportSpec;

/** To parametry żądania HTTP: metoda, nagłówki, opcjonalna treść oraz opcjonalny sygnał przerwania. */
interface HttpRequestInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

/** To port odpowiedzi HTTP: status, odczyt nagłówka, odczyt treści oraz opcjonalny strumień treści. */
interface HttpResponsePort {
  status: number;
  header(name: string): string | undefined;
  text(): Promise<string>;
  stream(): AsyncIterable<string> | undefined;
}

/** To funkcja wykonania żądania HTTP zwracająca port odpowiedzi. */
type HttpFetch = (url: string, init: HttpRequestInit) => Promise<HttpResponsePort>;

/** To port gniazda sieciowego: wysłanie danych, zamknięcie oraz rejestracja odbioru wiadomości i zamknięcia. */
interface WebSocketPort {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onMessage(handler: (data: string) => void): void;
  onClose(handler: (event: TransportClosed) => void): void;
}

/** To funkcja nawiązania połączenia gniazda sieciowego zwracająca port gniazda albo błąd transportu. */
type WebSocketConnect = (
  url: string,
  protocols: string[],
  headers: Record<string, string>,
) => Promise<Result<WebSocketPort, TransportError>>;

/** To wstrzykiwany dostęp sieciowy; jedyne wyjście I/O transportów sieciowych. */
interface NetworkPort {
  fetch: HttpFetch;
  connectWebSocket: WebSocketConnect;
}

/** To serwer działający w tym samym procesie: nazwa, nawiązanie połączenia, dostarczenie wiadomości oraz zamknięcie. */
interface InProcessServer {
  readonly name: string;
  connect(toClient: (message: JsonRpcMessage) => void): Result<void, TransportError>;
  deliver(message: JsonRpcMessage): void;
  close(): void;
}

/** Rejestr serwerów działających w tym samym procesie: odnajdywanie po nazwie, rejestracja oraz wykaz nazw. */
interface InProcessRegistry {
  get(serverId: string): InProcessServer | undefined;
  register(server: InProcessServer): Result<void, TransportError>;
  names(): string[];
}

/** To zależności transportu: limity, port sieciowy, zegar oraz opcjonalny rejestr serwerów działających w tym samym procesie. */
interface TransportDeps {
  limits: TransportLimits;
  network: NetworkPort;
  clock: Clock;
  inProcess?: InProcessRegistry;
}

/** To dwukierunkowy kanał JSON-RPC jednego serwera MCP wspólny dla wszystkich transportów. */
interface McpTransport {
  readonly kind: TransportKind;
  open(handlers: TransportHandlers): Promise<Result<void, TransportError>>;
  send(message: JsonRpcMessage): Promise<Result<void, TransportError>>;
  close(): void;
  readonly closed: boolean;
  diagnostics(): string;
}

/** To funkcja tworząca transport na podstawie specyfikacji oraz zależności transportu. */
type TransportFactory = (spec: TransportSpec, deps: TransportDeps) => Result<McpTransport, TransportError>;

/** To opcje wywołania klienta: opcjonalny limit czasu oraz opcjonalny sygnał przerwania. */
interface McpCallOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** To procedura obsługi żądania serwera zwracająca wynik albo błąd JSON-RPC. */
type ServerRequestHandler = (params: unknown, signal: AbortSignal) => Promise<Result<unknown, JsonRpcError>>;

/** To klient MCP nad dowolnym transportem: korelacja identyfikatorów, limity, powiadomienia, żądania serwera. */
interface McpClient {
  readonly serverName: string;
  readonly capabilities: ServerCapabilities;
  initialize(): Promise<Result<InitializeResult, TransportError>>;
  request(method: string, params?: unknown, options?: McpCallOptions): Promise<Result<unknown, TransportError>>;
  notify(method: string, params?: unknown): void;
  onNotification(method: string, handler: (params: unknown) => void): () => void;
  handleServerRequest(method: string, handler: ServerRequestHandler): () => void;
  readonly closed: boolean;
  close(): void;
  diagnostics(): string;
}

/** To funkcja tworząca klienta połączenia na podstawie nazwy serwera, transportu oraz zależności. */
type McpClientFactory = (
  serverName: string,
  transport: McpTransport,
  deps: TransportDeps,
) => McpClient;

export type {
  JsonRpcId,
  JsonRpcRequest,
  JsonRpcNotification,
  JsonRpcError,
  JsonRpcResponse,
  JsonRpcMessage,
  TransportKind,
  TransportErrorCode,
  TransportError,
  TransportClosed,
  TransportHandlers,
  TransportLimits,
  StdioTransportSpec,
  NetworkTransportSpec,
  SdkTransportSpec,
  ProxyTransportSpec,
  TransportSpec,
  HttpRequestInit,
  HttpResponsePort,
  HttpFetch,
  WebSocketPort,
  WebSocketConnect,
  NetworkPort,
  InProcessServer,
  InProcessRegistry,
  TransportDeps,
  McpTransport,
  TransportFactory,
  McpCallOptions,
  ServerRequestHandler,
  McpClient,
  McpClientFactory,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
