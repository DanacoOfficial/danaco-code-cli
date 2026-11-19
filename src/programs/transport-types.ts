// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wspólny kontrakt transportu MCP i klienta MCP dzielony przez stdio, transporty sieciowe,
// serwery in-process oraz proxy łączników.

import type { Result } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { InitializeResult, ServerCapabilities } from "./mcp-types.ts";

type JsonRpcId = number | string;

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: JsonRpcId;
  method: string;
  params?: unknown;
}

interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcError;
}

type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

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

type TransportErrorCode =
  | "connect_timeout"
  | "call_timeout"
  | "network"
  | "protocol"
  | "closed"
  | "too_large"
  | "unauthorized"
  | "config";

/** Błąd transportu; kod HTTP mapuje się na błąd, nigdy na zgodę. */
interface TransportError {
  code: TransportErrorCode;
  message: string;
  httpStatus?: number;
}

interface TransportClosed {
  reason: string;
  code?: number;
}

interface TransportHandlers {
  message(message: JsonRpcMessage): void;
  closed(event: TransportClosed): void;
}

interface TransportLimits {
  connectTimeoutMs: number;
  callTimeoutMs: number;
  maxOutputBytes: number;
}

interface StdioTransportSpec {
  kind: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

interface NetworkTransportSpec {
  kind: "http" | "streamable-http" | "sse" | "ws" | "sse-ide" | "ws-ide";
  url: string;
  headers?: Record<string, string>;
  displayName?: string;
}

interface SdkTransportSpec {
  kind: "sdk";
  serverId: string;
}

interface ProxyTransportSpec {
  kind: "proxy";
  url: string;
  displayName?: string;
}

type TransportSpec = StdioTransportSpec | NetworkTransportSpec | SdkTransportSpec | ProxyTransportSpec;

interface HttpRequestInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

interface HttpResponsePort {
  status: number;
  header(name: string): string | undefined;
  text(): Promise<string>;
  stream(): AsyncIterable<string> | undefined;
}

type HttpFetch = (url: string, init: HttpRequestInit) => Promise<HttpResponsePort>;

interface WebSocketPort {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onMessage(handler: (data: string) => void): void;
  onClose(handler: (event: TransportClosed) => void): void;
}

type WebSocketConnect = (
  url: string,
  protocols: string[],
  headers: Record<string, string>,
) => Promise<Result<WebSocketPort, TransportError>>;

/** Wstrzykiwany dostęp sieciowy; jedyne wyjście I/O transportów sieciowych. */
interface NetworkPort {
  fetch: HttpFetch;
  connectWebSocket: WebSocketConnect;
}

interface InProcessServer {
  readonly name: string;
  connect(toClient: (message: JsonRpcMessage) => void): Result<void, TransportError>;
  deliver(message: JsonRpcMessage): void;
  close(): void;
}

interface InProcessRegistry {
  get(serverId: string): InProcessServer | undefined;
  register(server: InProcessServer): Result<void, TransportError>;
  names(): string[];
}

interface TransportDeps {
  limits: TransportLimits;
  network: NetworkPort;
  clock: Clock;
  inProcess?: InProcessRegistry;
}

/** Dwukierunkowy kanał JSON-RPC jednego serwera MCP wspólny dla wszystkich transportów. */
interface McpTransport {
  readonly kind: TransportKind;
  open(handlers: TransportHandlers): Promise<Result<void, TransportError>>;
  send(message: JsonRpcMessage): Promise<Result<void, TransportError>>;
  close(): void;
  readonly closed: boolean;
  diagnostics(): string;
}

type TransportFactory = (spec: TransportSpec, deps: TransportDeps) => Result<McpTransport, TransportError>;

interface McpCallOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

type ServerRequestHandler = (params: unknown, signal: AbortSignal) => Promise<Result<unknown, JsonRpcError>>;

/** Klient MCP nad dowolnym transportem: korelacja identyfikatorów, limity, powiadomienia, żądania serwera. */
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
