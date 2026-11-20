// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Klient MCP nad dowolnym transportem z kontraktu: koreluje identyfikatory żądań, pilnuje limitu
// czasu i rozmiaru wyniku, rozsyła powiadomienia serwera i obsługuje żądania serwera przez
// zarejestrowane handlery. Treść serwera jest danymi, więc wynik ponad limit daje błąd too_large.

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

/** Dane klienta dołączane do żądania initialize jako tożsamość klienta MCP. */
interface McpClientInfo {
  protocolVersion: string;
  name: string;
  version: string;
}

const DEFAULT_CLIENT_INFO: McpClientInfo = {
  protocolVersion: "2025-06-18",
  name: "danaco-code",
  version: "1.1.0",
};

const JSON_RPC_INTERNAL_ERROR = -32603;

function clientError(code: TransportErrorCode, message: string): TransportError {
  return { code, message };
}

/** Liczy rozmiar wyniku w bajtach UTF-8; wartość pusta ma rozmiar zero. */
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

/** Klient korelujący żądania JSON-RPC jednego serwera MCP nad wstrzykniętym transportem. */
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

  notify(method: string, params?: unknown): void {
    void this.#transport.send({ jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) });
  }

  onNotification(method: string, handler: (params: unknown) => void): () => void {
    const handlers = this.#notifications.get(method) ?? new Set();
    handlers.add(handler);
    this.#notifications.set(method, handlers);
    return () => {
      handlers.delete(handler);
    };
  }

  handleServerRequest(method: string, handler: ServerRequestHandler): () => void {
    this.#serverHandlers.set(method, handler);
    return () => {
      if (this.#serverHandlers.get(method) === handler) this.#serverHandlers.delete(method);
    };
  }

  close(): void {
    this.#onClosed("the MCP client was closed locally");
    this.#transport.close();
  }

  diagnostics(): string {
    return this.#transport.diagnostics();
  }
}

/** Buduje klienta MCP korelującego żądania nad dowolnym transportem; zgodny z `McpClientFactory`. */
function createMcpClient(serverName: string, transport: McpTransport, deps: TransportDeps, info?: McpClientInfo): McpClient {
  return new StandardMcpClient(serverName, transport, deps, info ?? DEFAULT_CLIENT_INFO);
}

export { createMcpClient, StandardMcpClient, DEFAULT_CLIENT_INFO, byteLength };
export type { McpClientInfo };
