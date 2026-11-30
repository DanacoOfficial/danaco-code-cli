// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: tryb serwera MCP (`mcp serve`) udostępniający narzędzia Danaco Code.
// Odpowiedzialność: moduł wystawia rejestr narzędzi jako serwer MCP po protokole JSON-RPC 2.0 z ograniczeniem
// do ramek rozdzielanych znakiem nowego wiersza (transport wejścia i wyjścia standardowego). Obsługuje
// uzgodnienie wersji protokołu (`initialize`), powiadomienie o gotowości, `ping`, wykaz narzędzi
// (`tools/list`) oraz wywołanie narzędzia (`tools/call`) z walidacją wejścia i anulowaniem żądania
// (`notifications/cancelled`). Zgoda na skutki uboczne narzędzi jest rozstrzygana przez kontekst dostarczony
// przez integratora i sprawdzana przed każdym wywołaniem narzędzia na poziomie serwera, niezależnie od
// tego, czy samo narzędzie zgłasza prośbę o zgodę; funkcja `permissionFor` udostępnia politykę opartą na
// liście dozwolonych skutków.
// Zależności: moduł korzysta z typu ToolRegistry i typów narzędzi modułu tools oraz z typów JSON-RPC
// modułu transport-types.

import type { PermissionDecision, PermissionRequest, SideEffects, ToolContext, ToolDefinition, ToolRegistry } from "../tools/tool.ts";
import type { JsonRpcError, JsonRpcId } from "./transport-types.ts";

/** Błąd JSON-RPC: niepoprawne żądanie, nieznana metoda, niepoprawne parametry i błąd serwera. */
const RPC = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, notInitialized: -32002 } as const;

/** Identyfikacja serwera zgłaszana w odpowiedzi `initialize`. */
interface McpServerInfo {
  name: string;
  version: string;
}

/** Opcje serwera: rejestr narzędzi, fabryka kontekstu, identyfikacja, wersje protokołu, filtr i opis dla klienta. */
interface McpServeOptions {
  registry: ToolRegistry;
  createContext(signal: AbortSignal): ToolContext;
  serverInfo: McpServerInfo;
  /** Wersja protokołu zgłaszana, gdy klient żąda wersji nieobsługiwanej. */
  protocolVersion: string;
  /** Wersje protokołu przyjmowane od klienta; domyślnie wyłącznie `protocolVersion`. */
  supportedVersions?: readonly string[];
  /** Filtr narzędzi wystawianych klientowi; domyślnie wystawiane są wszystkie. */
  expose?: (tool: ToolDefinition) => boolean;
  instructions?: string;
}

/** Odpowiedź JSON-RPC serwera; identyfikator jest pusty, gdy nie udało się go odczytać z żądania. */
interface ServeResponse {
  jsonrpc: "2.0";
  id: JsonRpcId | null;
  result?: unknown;
  error?: JsonRpcError;
}

/** Serwer MCP: obsługa jednej wiadomości oraz anulowanie wszystkich trwających żądań. */
interface McpServer {
  handle(message: unknown): Promise<ServeResponse | ServeResponse[] | undefined>;
  cancelAll(): void;
}

/** Wejście i wyjście pętli serwera: strumień fragmentów tekstu, zapis wiersza oraz opcjonalny sygnał zakończenia. */
interface ServeIo {
  input: AsyncIterable<string>;
  write(line: string): void;
  signal?: AbortSignal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(id: JsonRpcId | null, code: number, message: string): ServeResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function isId(value: unknown): value is JsonRpcId {
  return typeof value === "number" || typeof value === "string";
}

function idKey(id: JsonRpcId): string {
  return `${typeof id}:${String(id)}`;
}

/**
 * Tworzy funkcję zgody dla kontekstu narzędzia: narzędzie ze skutkiem ubocznym z listy dozwolonych jest
 * dopuszczane, a pozostałe są odrzucane z powodem; pytanie do operatora nie jest możliwe w trybie serwera.
 *
 * @param allowed Lista skutków ubocznych dopuszczonych bez pytania.
 * @returns Funkcja zgody zgodna z kontekstem narzędzia.
 */
function permissionFor(allowed: readonly SideEffects[]): (request: PermissionRequest) => Promise<PermissionDecision> {
  return async (request) =>
    allowed.includes(request.sideEffects)
      ? { behavior: "allow" }
      : { behavior: "deny", reason: `side effect "${request.sideEffects}" is not allowed in MCP server mode` };
}

function describeTool(tool: ToolDefinition): Record<string, unknown> {
  const annotations: Record<string, unknown> = { ...(tool.annotations ?? {}), readOnlyHint: tool.sideEffects === "read" };
  if (tool.title !== undefined) annotations["title"] = tool.title;
  return {
    name: tool.name,
    ...(tool.title !== undefined ? { title: tool.title } : {}),
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations,
  };
}

/**
 * Tworzy serwer MCP nad rejestrem narzędzi. Serwer przechowuje stan uzgodnienia oraz kontrolery
 * przerwania trwających żądań i nie wykonuje operacji wejścia i wyjścia samodzielnie.
 *
 * @param options Opcje serwera: rejestr, fabryka kontekstu, identyfikacja oraz wersje protokołu.
 * @returns Serwer MCP obsługujący pojedyncze wiadomości.
 */
function createMcpServer(options: McpServeOptions): McpServer {
  const supported = options.supportedVersions ?? [options.protocolVersion];
  const exposed = options.expose ?? (() => true);
  const running = new Map<string, AbortController>();
  let initialized = false;

  const callTool = async (id: JsonRpcId, params: unknown): Promise<ServeResponse> => {
    if (!isRecord(params) || typeof params["name"] !== "string") return failure(id, RPC.invalidParams, "tools/call requires a tool name");
    const name = params["name"];
    const tool = options.registry.get(name);
    if (tool === undefined || !exposed(tool)) return failure(id, RPC.invalidParams, `unknown tool: ${name}`);
    const args = params["arguments"] ?? {};
    const controller = new AbortController();
    running.set(idKey(id), controller);
    try {
      const context = options.createContext(controller.signal);
      const gate = await context.permission({ tool: name, sideEffects: tool.sideEffects, input: isRecord(args) ? args : {} });
      if (gate.behavior !== "allow") {
        const reason = gate.reason ?? `side effect "${tool.sideEffects}" requires an approval that MCP server mode cannot request`;
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `permission: ${reason}` }], isError: true } };
      }
      const outcome = await options.registry.call(name, args, context);
      if (!outcome.ok) {
        const text = [`${outcome.error.code}: ${outcome.error.message}`, outcome.error.hint].filter((part) => part !== "").join("\n");
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: true } };
      }
      const value = outcome.value;
      const text = value.text ?? (value.data !== undefined ? JSON.stringify(value.data) : "");
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text }],
          ...(isRecord(value.data) ? { structuredContent: value.data } : {}),
          isError: value.isError === true,
        },
      };
    } finally {
      running.delete(idKey(id));
    }
  };

  const request = async (id: JsonRpcId, method: string, params: unknown): Promise<ServeResponse> => {
    if (method === "initialize") {
      const requested = isRecord(params) ? params["protocolVersion"] : undefined;
      initialized = true;
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: typeof requested === "string" && supported.includes(requested) ? requested : options.protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: options.serverInfo,
          ...(options.instructions !== undefined ? { instructions: options.instructions } : {}),
        },
      };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (!initialized) return failure(id, RPC.notInitialized, "server is not initialized");
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: options.registry.list().filter(exposed).map(describeTool) } };
    if (method === "tools/call") return callTool(id, params);
    return failure(id, RPC.methodNotFound, `method not found: ${method}`);
  };

  const notification = (method: string, params: unknown): void => {
    if (method !== "notifications/cancelled" || !isRecord(params) || !isId(params["requestId"])) return;
    running.get(idKey(params["requestId"]))?.abort();
  };

  const single = async (message: unknown): Promise<ServeResponse | undefined> => {
    if (!isRecord(message) || message["jsonrpc"] !== "2.0") return failure(null, RPC.invalidRequest, "message is not a JSON-RPC 2.0 object");
    const method = message["method"];
    if (typeof method !== "string") return undefined;
    const id = message["id"];
    if (id === undefined) {
      notification(method, message["params"]);
      return undefined;
    }
    if (!isId(id)) return failure(null, RPC.invalidRequest, "request identifier must be a string or a number");
    return request(id, method, message["params"]);
  };

  return {
    async handle(message) {
      if (!Array.isArray(message)) return single(message);
      if (message.length === 0) return failure(null, RPC.invalidRequest, "empty batch");
      const answers = (await Promise.all(message.map(single))).filter((answer): answer is ServeResponse => answer !== undefined);
      return answers.length > 0 ? answers : undefined;
    },
    cancelAll() {
      for (const controller of running.values()) controller.abort();
    },
  };
}

/**
 * Uruchamia pętlę serwera na wejściu rozdzielanym znakiem nowego wiersza: każdy niepusty wiersz jest
 * wiadomością JSON-RPC obsługiwaną współbieżnie, a odpowiedź jest zapisywana jako pojedynczy wiersz.
 * Pętla kończy się po zamknięciu wejścia albo po sygnale zakończenia, po czym oczekuje na trwające żądania.
 *
 * @param server Serwer MCP obsługujący wiadomości.
 * @param io Wejście, zapis wiersza oraz opcjonalny sygnał zakończenia.
 * @returns Liczba obsłużonych wiadomości.
 */
async function serveLines(server: McpServer, io: ServeIo): Promise<number> {
  const pending = new Set<Promise<void>>();
  let handled = 0;
  const dispatch = (line: string): void => {
    handled += 1;
    const task = (async (): Promise<void> => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        io.write(JSON.stringify(failure(null, RPC.parse, "invalid JSON")));
        return;
      }
      const answer = await server.handle(parsed);
      if (answer !== undefined) io.write(JSON.stringify(answer));
    })().finally(() => pending.delete(task));
    pending.add(task);
  };
  const onAbort = (): void => server.cancelAll();
  io.signal?.addEventListener("abort", onAbort, { once: true });
  let buffer = "";
  try {
    for await (const chunk of io.input) {
      if (io.signal?.aborted === true) break;
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line !== "") dispatch(line);
        newline = buffer.indexOf("\n");
      }
    }
    if (buffer.trim() !== "" && io.signal?.aborted !== true) dispatch(buffer.trim());
    await Promise.all(pending);
  } finally {
    io.signal?.removeEventListener("abort", onAbort);
  }
  return handled;
}

export { RPC, createMcpServer, permissionFor, serveLines };
export type { McpServeOptions, McpServer, McpServerInfo, ServeIo, ServeResponse };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
