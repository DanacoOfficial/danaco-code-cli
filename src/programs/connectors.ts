// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Połączenie z serwerami MCP z pliku połączeń przy starcie i rejestracja ich narzędzi pod nazwą
// `mcp__<serwer>__<narzędzie>`, aby model wywoływał programy Danaco tak samo jak narzędzia
// wbudowane. Awaria jednego serwera nie zatrzymuje Code CLI; trafia do wykazu błędów połączeń.
// Serwer Danaco udostępnia narzędzia na żądanie, dlatego po powiadomieniu o zmianie wykazu
// rejestrowane są narzędzia, które się w nim pojawiły.

import { readFileSync } from "node:fs";
import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import type { JsonSchemaObject, ToolDefinition, ToolRegistry } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import { PROGRAMS } from "./keys.ts";
import { StdioMcpConnection } from "./stdio-client.ts";
import type { StdioServer } from "./stdio-client.ts";

interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; title?: string };
}

interface McpContent {
  type: string;
  text?: string;
  uri?: string;
  name?: string;
}

/**
 * Wynik połączenia: zarejestrowane narzędzia, błędy serwerów według nazwy, obietnica zakończenia
 * trwających odświeżeń wykazu narzędzi i zamknięcie połączeń.
 */
interface ProgramConnectors {
  tools: string[];
  failures: Record<string, string>;
  settled(): Promise<void>;
  close(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Format pliku jest ten sam co w ustawieniach serwerów MCP klienta: sekcja `mcpServers`, a w niej
// wpisy typu stdio z poleceniem, argumentami i zmiennymi środowiska. Wpisy innego typu są
// pomijane, ponieważ Code CLI nie ma jeszcze transportu sieciowego MCP.
function readServers(path: string): Record<string, StdioServer> {
  const data: unknown = JSON.parse(readFileSync(path, "utf8"));
  const section = isRecord(data) && isRecord(data["mcpServers"]) ? data["mcpServers"] : {};
  const servers: Record<string, StdioServer> = {};
  for (const [name, entry] of Object.entries(section)) {
    if (!isRecord(entry) || (entry["type"] !== undefined && entry["type"] !== "stdio") || typeof entry["command"] !== "string") continue;
    const args = Array.isArray(entry["args"]) ? entry["args"].filter((item): item is string => typeof item === "string") : [];
    const env = isRecord(entry["env"]) ? Object.fromEntries(Object.entries(entry["env"]).filter(([, value]) => typeof value === "string")) as Record<string, string> : {};
    servers[name] = { command: entry["command"], args, env, ...(typeof entry["cwd"] === "string" ? { cwd: entry["cwd"] } : {}) };
  }
  return servers;
}

// Bloki inne niż tekst (obraz, odnośnik do zasobu) są przekazywane modelowi jako krótka wzmianka,
// ponieważ wynik narzędzia jest odsyłany jako tekst.
function contentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .filter(isRecord)
    .map((block) => {
      const item = block as unknown as McpContent;
      if (item.type === "text") return item.text ?? "";
      if (item.type === "resource_link") return `[resource ${item.name ?? ""} ${item.uri ?? ""}]`.replace(/\s+\]/, "]");
      return `[${item.type}]`;
    })
    .join("\n");
}

function programTool(server: string, tool: McpTool, connection: StdioMcpConnection): ToolDefinition {
  const schema = { type: "object", properties: {}, ...(tool.inputSchema ?? {}) } as unknown as JsonSchemaObject;
  return {
    name: `mcp__${server}__${tool.name}`,
    ...(tool.annotations?.title !== undefined ? { title: tool.annotations.title } : {}),
    description: tool.description ?? "",
    inputSchema: schema,
    sideEffects: tool.annotations?.readOnlyHint === true ? "read" : "exec",
    async run(input) {
      if (connection.closed) {
        const text = `MCP server ${server} is not connected. ${connection.stderrTail()}`.trim();
        return { view: viewModel(markdown(text)), text, isError: true };
      }
      const result = await connection.request("tools/call", { name: tool.name, arguments: input });
      const record = isRecord(result) ? result : {};
      const text = contentText(record["content"]);
      return { view: viewModel(markdown(text)), text, isError: record["isError"] === true, ...(record["structuredContent"] !== undefined ? { data: record["structuredContent"] } : {}) };
    },
  };
}

/**
 * Łączy Code CLI z serwerami z pliku wskazanego zmienną `DANACO_PROGRAMS_CONFIG` i rejestruje ich
 * narzędzia; bez tej zmiennej nie robi nic. Narzędzie o nazwie już zajętej w rejestrze jest pomijane.
 */
async function connectPrograms(registry: ToolRegistry, env: EnvSource): Promise<ProgramConnectors> {
  const values = readGroup(PROGRAMS, env);
  const connections: StdioMcpConnection[] = [];
  const tools: string[] = [];
  const failures: Record<string, string> = {};
  let refreshing: Promise<void> = Promise.resolve();
  const servers = values.CONFIG ? readServers(values.CONFIG) : {};
  const info = { protocolVersion: values.PROTOCOL_VERSION, name: values.CLIENT_NAME, version: values.CLIENT_VERSION, callTimeoutMs: values.CALL_TIMEOUT_MS };
  await Promise.all(
    Object.entries(servers).map(async ([name, server]) => {
      let connection: StdioMcpConnection | undefined;
      try {
        connection = new StdioMcpConnection(server, env, info);
        connections.push(connection);
        const opened = connection;
        const register = async (): Promise<void> => {
          for (const tool of await opened.listTools()) {
            if (!isRecord(tool) || typeof tool["name"] !== "string") continue;
            const definition = programTool(name, tool as unknown as McpTool, opened);
            if (registry.get(definition.name) === undefined && registry.register(definition).ok) tools.push(definition.name);
          }
        };
        await opened.initialize(values.CONNECT_TIMEOUT_MS);
        await register();
        opened.onNotification = (method) => {
          if (method === "notifications/tools/list_changed") refreshing = refreshing.then(register).catch(() => undefined);
        };
      } catch (error) {
        failures[name] = error instanceof Error ? error.message : String(error);
        connection?.close();
      }
    }),
  );
  tools.sort();
  return { tools, failures, settled: () => refreshing, close: () => connections.forEach((connection) => connection.close()) };
}

export { connectPrograms, contentText, readServers };
export type { ProgramConnectors };
