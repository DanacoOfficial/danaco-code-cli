// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Transport MCP dla serwera w tym samym procesie: ten sam model wiadomości JSON-RPC co transporty
// sieciowe, lecz bez serializacji i podprocesu; serwery in-process odnajdywane w rejestrze po nazwie.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type {
  InProcessRegistry,
  InProcessServer,
  JsonRpcMessage,
  McpTransport,
  SdkTransportSpec,
  TransportDeps,
  TransportError,
  TransportHandlers,
  TransportKind,
} from "./transport-types.ts";

/** Opis serwera in-process budowanego z pojedynczej funkcji obsługi wiadomości klienta. */
interface InProcessServerOptions {
  name: string;
  onMessage(message: JsonRpcMessage, reply: (message: JsonRpcMessage) => void): void;
  onClose?: () => void;
}

function configError(message: string): TransportError {
  return { code: "config", message };
}

function closedError(message: string): TransportError {
  return { code: "closed", message };
}

class SdkTransport implements McpTransport {
  readonly kind: TransportKind = "sdk";
  readonly #server: InProcessServer;
  #handlers: TransportHandlers | undefined;
  #opened = false;
  #closed = false;

  constructor(server: InProcessServer) {
    this.#server = server;
  }

  async open(handlers: TransportHandlers): Promise<Result<void, TransportError>> {
    if (this.#closed) return err(closedError("sdk transport is closed"));
    if (this.#opened) return err(configError("sdk transport is already open"));
    const connected = this.#server.connect((message) => this.#onServerMessage(message));
    if (!connected.ok) return connected;
    this.#opened = true;
    this.#handlers = handlers;
    return ok(undefined);
  }

  #onServerMessage(message: JsonRpcMessage): void {
    if (this.#closed) return;
    this.#handlers?.message(message);
  }

  async send(message: JsonRpcMessage): Promise<Result<void, TransportError>> {
    if (this.#closed) return err(closedError("sdk transport is closed"));
    if (!this.#opened) return err(configError("sdk transport sends before open"));
    try {
      this.#server.deliver(message);
      return ok(undefined);
    } catch (error) {
      return err({ code: "protocol", message: `sdk server rejected a message: ${String(error)}` });
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#server.close();
    } catch {
      // Błąd zamknięcia serwera in-process nie przerywa zamykania transportu.
    }
    this.#handlers?.closed({ reason: "client closed the sdk transport" });
  }

  get closed(): boolean {
    return this.#closed;
  }

  diagnostics(): string {
    return `sdk transport server=${this.#server.name} opened=${this.#opened} closed=${this.#closed}`;
  }
}

/** Buduje transport sdk; brak rejestru in-process albo nieznany serwer to błąd konfiguracji. */
function createSdkTransport(spec: SdkTransportSpec, deps: TransportDeps): Result<McpTransport, TransportError> {
  if (spec.kind !== "sdk") return err(configError("transport spec is not an sdk spec"));
  const registry = deps.inProcess;
  if (registry === undefined) return err(configError("no in-process registry was provided for the sdk transport"));
  const server = registry.get(spec.serverId);
  if (server === undefined) return err(configError(`in-process server "${spec.serverId}" is not registered`));
  return ok(new SdkTransport(server));
}

/** Rejestr serwerów in-process: odnajdywanie po nazwie i rejestracja z odrzuceniem duplikatu. */
function createInProcessRegistry(): InProcessRegistry {
  const servers = new Map<string, InProcessServer>();
  return {
    get(serverId: string): InProcessServer | undefined {
      return servers.get(serverId);
    },
    register(server: InProcessServer): Result<void, TransportError> {
      if (servers.has(server.name)) return err(configError(`in-process server "${server.name}" is already registered`));
      servers.set(server.name, server);
      return ok(undefined);
    },
    names(): string[] {
      return [...servers.keys()];
    },
  };
}

/** Buduje serwer in-process z jednej funkcji obsługi; przyjmuje jedno połączenie i nie dostarcza wiadomości po zamknięciu. */
function createInProcessServer(options: InProcessServerOptions): InProcessServer {
  let toClient: ((message: JsonRpcMessage) => void) | undefined;
  let closed = false;
  return {
    name: options.name,
    connect(sink: (message: JsonRpcMessage) => void): Result<void, TransportError> {
      if (closed) return err(closedError(`in-process server "${options.name}" is closed`));
      if (toClient !== undefined) return err(configError(`in-process server "${options.name}" already has a connection`));
      toClient = sink;
      return ok(undefined);
    },
    deliver(message: JsonRpcMessage): void {
      if (closed || toClient === undefined) return;
      options.onMessage(message, toClient);
    },
    close(): void {
      if (closed) return;
      closed = true;
      toClient = undefined;
      options.onClose?.();
    },
  };
}

export { createSdkTransport, createInProcessRegistry, createInProcessServer };
export type { InProcessServerOptions };
