// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Transport MCP po WebSocket: jedna wiadomość JSON-RPC na ramkę, podtrzymanie łącza pingiem oraz
// wznowienie połączenia po zerwaniu. Obsługuje warianty `ws` i `ws-ide` (tryb integracji z IDE);
// różnicę hosta pętli zwrotnej egzekwuje fabryka transportu IDE.

import { backoff, err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import {
  closedError,
  describeError,
  exceedsLimit,
  parseJsonRpcBatch,
  parseUrl,
  utf8Bytes,
} from "./transport-sse.ts";
import type {
  JsonRpcMessage,
  McpTransport,
  NetworkTransportSpec,
  TransportClosed,
  TransportDeps,
  TransportError,
  TransportHandlers,
  TransportKind,
  WebSocketPort,
} from "./transport-types.ts";

/** Podprotokół WebSocket zgłaszany serwerom MCP. */
const WS_SUBPROTOCOLS: readonly string[] = ["mcp"];
const WS_SCHEMES: readonly string[] = ["ws:", "wss:"];
const WS_MAX_RECONNECTS = 5;
const WS_RECONNECT_BASE_MS = 500;
const WS_RECONNECT_CAP_MS = 10_000;
const WS_KEEPALIVE_MS = 30_000;
const DIAG_NOTES = 8;

type ConnectOutcome =
  | { kind: "timeout" }
  | { kind: "done"; result: Result<WebSocketPort, TransportError> };

/** Ściga nawiązanie połączenia z limitem czasu; po przekroczeniu zwraca znacznik przekroczenia. */
function raceConnect(promise: Promise<Result<WebSocketPort, TransportError>>, clock: TransportDeps["clock"], ms: number): Promise<ConnectOutcome> {
  const settled = promise.then(
    (result): ConnectOutcome => ({ kind: "done", result }),
    (error: unknown): ConnectOutcome => ({ kind: "done", result: err({ code: "network", message: describeError(error) }) }),
  );
  if (ms <= 0) return settled;
  return new Promise((resolve) => {
    let timedOut = false;
    const stop = clock.setTimeout(() => {
      timedOut = true;
      resolve({ kind: "timeout" });
    }, ms);
    void settled.then((outcome) => {
      stop();
      if (!timedOut) {
        resolve(outcome);
        return;
      }
      if (outcome.kind === "done" && outcome.result.ok) closeQuietly(outcome.result.value);
    });
  });
}

/** Zamyka gniazdo nawiązane po przekroczeniu limitu czasu, aby nie pozostawało otwarte i nieużywane. */
function closeQuietly(socket: WebSocketPort): void {
  try {
    socket.close(1000, "przekroczono limit czasu połączenia");
  } catch {
    // Błąd zamykania nieużywanego gniazda nie ma znaczenia dla wyniku połączenia.
  }
}

/**
 * Transport WebSocket. Ramkuje po jednej wiadomości JSON-RPC, podtrzymuje łącze pingiem, a po
 * nieoczekiwanym zerwaniu łączy się ponownie z wykładniczym odstępem. Port `WebSocketPort` nie
 * udostępnia ramek ping protokołu, dlatego podtrzymanie wysyła powiadomienie `ping` warstwy MCP.
 */
class WsTransport implements McpTransport {
  readonly kind: TransportKind;
  readonly #deps: TransportDeps;
  readonly #headers: Record<string, string>;
  readonly #baseUrl: URL;
  readonly #notes: string[] = [];
  #handlers: TransportHandlers | undefined;
  #socket: WebSocketPort | undefined;
  #keepAliveStop: (() => void) | undefined;
  #lastActivity = 0;
  #reconnects = 0;
  #cancelReconnect: (() => void) | undefined;
  #opened = false;
  #closed = false;

  constructor(baseUrl: URL, spec: NetworkTransportSpec, deps: TransportDeps, ide: boolean) {
    this.kind = ide ? "ws-ide" : "ws";
    this.#baseUrl = baseUrl;
    this.#deps = deps;
    this.#headers = { ...(spec.headers ?? {}) };
  }

  get closed(): boolean {
    return this.#closed;
  }

  open(handlers: TransportHandlers): Promise<Result<void, TransportError>> {
    if (this.#closed) return Promise.resolve(err(closedError()));
    if (this.#opened) return Promise.resolve(err({ code: "config", message: "transport już otwarty" }));
    this.#opened = true;
    this.#handlers = handlers;
    return this.#connect();
  }

  send(message: JsonRpcMessage): Promise<Result<void, TransportError>> {
    if (this.#closed) return Promise.resolve(err(closedError()));
    const socket = this.#socket;
    if (socket === undefined) return Promise.resolve(err({ code: "closed", message: "WebSocket nie jest połączony" }));
    try {
      socket.send(JSON.stringify(message));
      this.#touch();
      return Promise.resolve(ok(undefined));
    } catch (error) {
      return Promise.resolve(err({ code: "network", message: `wysyłka WebSocket nie powiodła się: ${describeError(error)}` }));
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#cancelReconnect?.();
    this.#stopKeepAlive();
    try {
      this.#socket?.close(1000, "klient zamyka połączenie");
    } catch {
      // Błąd zamykania gniazda nie ma znaczenia przy zamknięciu z inicjatywy klienta.
    }
    this.#socket = undefined;
    this.#note("zamknięte przez klienta");
  }

  diagnostics(): string {
    return JSON.stringify({
      kind: this.kind,
      url: this.#baseUrl.href,
      connected: this.#socket !== undefined,
      reconnects: this.#reconnects,
      closed: this.#closed,
      notes: this.#notes,
    });
  }

  #note(text: string): void {
    this.#notes.push(text);
    if (this.#notes.length > DIAG_NOTES) this.#notes.shift();
  }

  #touch(): void {
    this.#lastActivity = this.#deps.clock.monotonicNow();
  }

  async #connect(): Promise<Result<void, TransportError>> {
    const connecting = this.#deps.network.connectWebSocket(this.#baseUrl.href, [...WS_SUBPROTOCOLS], this.#headers);
    const outcome = await raceConnect(connecting, this.#deps.clock, this.#deps.limits.connectTimeoutMs);
    if (outcome.kind === "timeout") return err({ code: "connect_timeout", message: "przekroczono limit czasu połączenia WebSocket" });
    if (!outcome.result.ok) return outcome.result;
    this.#attach(outcome.result.value);
    return ok(undefined);
  }

  #attach(socket: WebSocketPort): void {
    this.#socket = socket;
    this.#reconnects = 0;
    this.#touch();
    socket.onMessage((data) => this.#onFrame(data));
    socket.onClose((event) => this.#onSocketClose(event));
    this.#startKeepAlive();
    this.#note("połączono");
  }

  #onFrame(data: string): void {
    this.#touch();
    if (exceedsLimit(utf8Bytes(data), this.#deps.limits.maxOutputBytes)) {
      this.#note("odrzucono zbyt dużą ramkę");
      return;
    }
    for (const message of parseJsonRpcBatch(data)) this.#handlers?.message(message);
  }

  #onSocketClose(event: TransportClosed): void {
    this.#stopKeepAlive();
    this.#socket = undefined;
    if (this.#closed) return;
    this.#afterDisconnect(event.reason !== "" ? event.reason : "gniazdo zamknięte");
  }

  #afterDisconnect(reason: string): void {
    if (this.#closed) return;
    if (this.#reconnects >= WS_MAX_RECONNECTS) {
      this.#fail(reason);
      return;
    }
    this.#reconnects += 1;
    const delay = backoff({ attempt: this.#reconnects, baseMs: WS_RECONNECT_BASE_MS, capMs: WS_RECONNECT_CAP_MS });
    this.#note(`ponowne łączenie za ${Math.round(delay)} ms`);
    this.#cancelReconnect = this.#deps.clock.setTimeout(() => {
      this.#cancelReconnect = undefined;
      void this.#reconnect();
    }, delay);
  }

  async #reconnect(): Promise<void> {
    if (this.#closed) return;
    const result = await this.#connect();
    if (!result.ok) this.#afterDisconnect(result.error.message);
  }

  #fail(reason: string): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#cancelReconnect?.();
    this.#note(`zerwane: ${reason}`);
    this.#handlers?.closed({ reason });
  }

  #startKeepAlive(): void {
    if (WS_KEEPALIVE_MS <= 0) return;
    const tick = (): void => {
      if (this.#closed || this.#socket === undefined) return;
      const idle = this.#deps.clock.monotonicNow() - this.#lastActivity;
      if (idle >= WS_KEEPALIVE_MS) this.#ping();
      this.#keepAliveStop = this.#deps.clock.setTimeout(tick, WS_KEEPALIVE_MS);
    };
    this.#keepAliveStop = this.#deps.clock.setTimeout(tick, WS_KEEPALIVE_MS);
  }

  #ping(): void {
    try {
      this.#socket?.send(JSON.stringify({ jsonrpc: "2.0", method: "ping" }));
      this.#touch();
      this.#note("ping podtrzymania");
    } catch {
      // Niepowodzenie pingu ujawni się jako zdarzenie zamknięcia gniazda.
    }
  }

  #stopKeepAlive(): void {
    this.#keepAliveStop?.();
    this.#keepAliveStop = undefined;
  }
}

/** Buduje transport WebSocket dla serwera sieciowego (`kind: "ws"`). */
function createWsTransport(spec: NetworkTransportSpec, deps: TransportDeps): Result<McpTransport, TransportError> {
  const url = parseUrl(spec.url, WS_SCHEMES);
  if (!url.ok) return url;
  return ok(new WsTransport(url.value, spec, deps, false));
}

export { WsTransport, createWsTransport };
