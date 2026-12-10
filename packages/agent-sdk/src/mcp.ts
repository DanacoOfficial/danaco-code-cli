// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/agent-sdk/src/mcp.ts
// Responsibility:   Serwery MCP w procesie klienta: tool() buduje definicję narzędzia, createSdkMcpServer() składa serwer, a handleJsonRpc() obsługuje wywołania initialize, tools/list i tools/call przekazywane kanałem mcp_message.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Schemat wejścia narzędzia: obiekt JSON Schema z polami, wymaganiami i wyliczeniami. */
interface ToolInputSchema {
  type: "object";
  properties?: Record<string, SchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  [key: string]: unknown;
}

interface SchemaProperty {
  type?: "string" | "number" | "integer" | "boolean" | "array" | "object" | "null";
  description?: string;
  enum?: readonly unknown[];
  items?: SchemaProperty;
  [key: string]: unknown;
}

/** Blok treści zwracany przez narzędzie. */
type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string } | { type: "resource"; resource: Record<string, unknown> };

/** Wynik wywołania narzędzia w kształcie MCP. */
interface CallToolResult {
  content: ToolContent[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

/** Kontekst wywołania: sygnał przerwania silnika. */
interface ToolCallExtra {
  signal: AbortSignal;
}

/** Definicja narzędzia MCP serwera w procesie. */
interface SdkMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: ToolInputSchema;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean; title?: string };
  handler(args: Record<string, unknown>, extra: ToolCallExtra): Promise<CallToolResult> | CallToolResult;
}

/** Serwer MCP w procesie klienta. */
interface SdkMcpServer {
  type: "sdk";
  name: string;
  version: string;
  tools: readonly SdkMcpToolDefinition[];
  /** Obsługuje jedną wiadomość JSON-RPC; `undefined` oznacza powiadomienie bez odpowiedzi. */
  handle(message: JsonRpcMessage, extra: ToolCallExtra): Promise<JsonRpcResponse | undefined>;
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const PROTOCOL_VERSION = "2025-06-18";
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Buduje definicję narzędzia MCP.
 *
 * @param name Nazwa narzędzia: litery, cyfry, `_` i `-`, do 64 znaków.
 * @param description Opis dla modelu.
 * @param inputSchema Schemat wejścia (obiekt JSON Schema).
 * @param handler Funkcja wykonująca narzędzie na zwalidowanych argumentach.
 * @param annotations Wskazówki zachowania narzędzia.
 */
function tool(name: string, description: string, inputSchema: ToolInputSchema, handler: SdkMcpToolDefinition["handler"], annotations?: SdkMcpToolDefinition["annotations"]): SdkMcpToolDefinition {
  if (!TOOL_NAME.test(name)) throw new Error("Tool name must match [A-Za-z0-9_-]{1,64}: " + name + ".");
  if (inputSchema.type !== "object") throw new Error("Tool input schema must have type object.");
  return { name, description, inputSchema, handler, ...(annotations === undefined ? {} : { annotations }) };
}

function matches(value: unknown, type: NonNullable<SchemaProperty["type"]>): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "null":
      return value === null;
  }
}

/** Sprawdza argumenty względem schematu: pola wymagane, typy, wyliczenia i pola nieznane. Zwraca opis pierwszego naruszenia. */
function validateArguments(schema: ToolInputSchema, args: Record<string, unknown>): string | undefined {
  for (const field of schema.required ?? []) if (args[field] === undefined) return "missing required argument " + field;
  const properties = schema.properties ?? {};
  for (const [field, value] of Object.entries(args)) {
    const property = properties[field];
    if (property === undefined) {
      if (schema.additionalProperties === false) return "unknown argument " + field;
      continue;
    }
    if (property.type !== undefined && !matches(value, property.type)) return "argument " + field + " must be " + property.type;
    if (property.enum !== undefined && !property.enum.includes(value)) return "argument " + field + " must be one of " + property.enum.map(String).join(", ");
  }
  return undefined;
}

function failure(id: JsonRpcMessage["id"], code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

/**
 * Składa serwer MCP działający w procesie klienta. Nazwy narzędzi w serwerze muszą być unikalne.
 *
 * @param options Nazwa, wersja i narzędzia serwera.
 */
function createSdkMcpServer(options: { name: string; version?: string; tools?: readonly SdkMcpToolDefinition[] }): SdkMcpServer {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(options.name)) throw new Error("Server name must match [A-Za-z0-9_-]{1,64}: " + options.name + ".");
  const tools = options.tools ?? [];
  const names = new Set<string>();
  for (const item of tools) {
    if (names.has(item.name)) throw new Error("Duplicate tool " + item.name + " in server " + options.name + ".");
    names.add(item.name);
  }
  const version = options.version ?? "1.0.0";
  return {
    type: "sdk",
    name: options.name,
    version,
    tools,
    async handle(message, extra) {
      const id = message.id;
      if (message.method === undefined) return failure(id, METHOD_NOT_FOUND, "Missing method.");
      if (message.method.startsWith("notifications/")) return undefined;
      switch (message.method) {
        case "initialize":
          return { jsonrpc: "2.0", id: id ?? null, result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: options.name, version } } };
        case "ping":
          return { jsonrpc: "2.0", id: id ?? null, result: {} };
        case "tools/list":
          return {
            jsonrpc: "2.0",
            id: id ?? null,
            result: { tools: tools.map((item) => ({ name: item.name, description: item.description, inputSchema: item.inputSchema, ...(item.annotations === undefined ? {} : { annotations: item.annotations }) })) },
          };
        case "tools/call": {
          const name = message.params?.["name"];
          const found = typeof name === "string" ? tools.find((item) => item.name === name) : undefined;
          if (found === undefined) return failure(id, INVALID_PARAMS, "Unknown tool " + String(name) + ".");
          const raw = message.params?.["arguments"] ?? {};
          if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return failure(id, INVALID_PARAMS, "arguments must be an object.");
          const args = raw as Record<string, unknown>;
          const problem = validateArguments(found.inputSchema, args);
          if (problem !== undefined) return { jsonrpc: "2.0", id: id ?? null, result: errorResult("Invalid arguments for " + found.name + ": " + problem + ".") };
          try {
            return { jsonrpc: "2.0", id: id ?? null, result: await found.handler(args, extra) };
          } catch (error) {
            return { jsonrpc: "2.0", id: id ?? null, result: errorResult(error instanceof Error ? error.message : String(error)) };
          }
        }
        default:
          return failure(id, METHOD_NOT_FOUND, "Method not found: " + message.method + ".");
      }
    },
  };
}

export { PROTOCOL_VERSION, createSdkMcpServer, tool, validateArguments };
export type { CallToolResult, JsonRpcMessage, JsonRpcResponse, SdkMcpServer, SdkMcpToolDefinition, ToolCallExtra, ToolContent, ToolInputSchema };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
