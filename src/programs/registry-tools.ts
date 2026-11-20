// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzia modelu do rejestru i łączników MCP: wyszukiwanie serwerów, wykaz i propozycje
// łączników oraz odświeżanie i oczekiwanie na ustalenie się połączeń. Dane dostarcza wstrzyknięty
// runtime, więc narzędzia nie zależą od żadnego serwera podczas testów.

import { markdown, viewModel } from "../view/index.ts";
import type { Result } from "../shared/index.ts";
import type { JsonSchemaObject, JsonSchemaProperty, ToolDefinition, ToolResult } from "../tools/tool.ts";

interface ConnectorInfo {
  name: string;
  kind: "proxy" | "builtin" | "server";
  description?: string;
}

interface McpRegistryEntry {
  name: string;
  description?: string;
  url?: string;
}

interface McpToolsRuntime {
  connectors(): ConnectorInfo[];
  searchRegistry(query: string, signal?: AbortSignal): Promise<Result<McpRegistryEntry[], string>>;
  refresh(signal?: AbortSignal): Promise<Result<string[], string>>;
  waitForSettled(signal?: AbortSignal): Promise<void>;
}

function flatSchema(properties: Record<string, JsonSchemaProperty>, required: string[] = []): JsonSchemaObject {
  return { type: "object", properties, required, additionalProperties: false };
}

function stringArgument(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  return typeof value === "string" ? value : "";
}

function renderRegistry(entries: McpRegistryEntry[]): string {
  if (entries.length === 0) return "No MCP registry servers matched the query.";
  return entries.map((entry) => `- ${entry.name}${entry.url !== undefined ? ` (${entry.url})` : ""}${entry.description !== undefined ? ` — ${entry.description}` : ""}`).join("\n");
}

function renderConnectors(connectors: ConnectorInfo[]): string {
  if (connectors.length === 0) return "No connectors are available.";
  return connectors.map((connector) => `- ${connector.name} [${connector.kind}]${connector.description !== undefined ? ` — ${connector.description}` : ""}`).join("\n");
}

function matchesTask(connector: ConnectorInfo, words: string[]): boolean {
  if (words.length === 0) return true;
  const haystack = `${connector.name} ${connector.description ?? ""}`.toLowerCase();
  return words.some((word) => haystack.includes(word));
}

function taskWords(task: string): string[] {
  return task.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 1);
}

function searchRegistryTool(runtime: McpToolsRuntime): ToolDefinition {
  return {
    name: "SearchMcpRegistry",
    title: "Search the MCP registry",
    description: "Searches the MCP server registry for servers matching a query and returns their name, URL and description.\n\nExample: query \"github\".",
    inputSchema: flatSchema({ query: { type: "string", description: "Search text matched against registry server names and descriptions." } }, ["query"]),
    sideEffects: "network",
    annotations: { readOnlyHint: true, openWorldHint: true },
    async run(input, context) {
      const query = stringArgument(input, "query");
      const found = await runtime.searchRegistry(query, context.signal);
      if (!found.ok) return { view: viewModel(markdown(found.error)), text: found.error, isError: true };
      const text = renderRegistry(found.value);
      return { view: viewModel(markdown(text)), data: { query, entries: found.value }, text };
    },
  };
}

function listConnectorsTool(runtime: McpToolsRuntime): ToolDefinition {
  return {
    name: "ListConnectors",
    title: "List MCP connectors",
    description: "Lists the available MCP connectors (proxy connectors and built-in servers) with their kind and description.",
    inputSchema: flatSchema({}),
    sideEffects: "read",
    annotations: { readOnlyHint: true },
    async run() {
      const connectors = runtime.connectors();
      const text = renderConnectors(connectors);
      return { view: viewModel(markdown(text)), data: { connectors }, text };
    },
  };
}

function suggestConnectorsTool(runtime: McpToolsRuntime): ToolDefinition {
  return {
    name: "SuggestConnectors",
    title: "Suggest MCP connectors",
    description: "Suggests connectors matching a task description by keyword; with no task it lists every connector.\n\nExample: task \"browse a web page\".",
    inputSchema: flatSchema({ task: { type: "string", description: "Short description of the task to match connectors against." } }),
    sideEffects: "read",
    annotations: { readOnlyHint: true },
    async run(input) {
      const words = taskWords(stringArgument(input, "task"));
      const matches = runtime.connectors().filter((connector) => matchesTask(connector, words));
      const text = renderConnectors(matches);
      return { view: viewModel(markdown(text)), data: { connectors: matches }, text };
    },
  };
}

function refreshMcpToolsTool(runtime: McpToolsRuntime): ToolDefinition {
  return {
    name: "RefreshMcpTools",
    title: "Refresh MCP tools",
    description: "Forces a fresh fetch of the tool list from connected MCP servers and returns the registered tool names.",
    inputSchema: flatSchema({}),
    sideEffects: "exec",
    annotations: { readOnlyHint: false, idempotentHint: true },
    async run(_input, context): Promise<ToolResult> {
      const refreshed = await runtime.refresh(context.signal);
      if (!refreshed.ok) return { view: viewModel(markdown(refreshed.error)), text: refreshed.error, isError: true };
      const text = refreshed.value.length > 0 ? `Refreshed ${refreshed.value.length} MCP tool(s).` : "No MCP tools were registered.";
      return { view: viewModel(markdown(text)), data: { tools: refreshed.value }, text };
    },
  };
}

function waitForMcpServersTool(runtime: McpToolsRuntime): ToolDefinition {
  return {
    name: "WaitForMcpServers",
    title: "Wait for MCP servers",
    description: "Waits until MCP connections and any in-flight tool-list refreshes have settled, then returns.",
    inputSchema: flatSchema({}),
    sideEffects: "read",
    annotations: { readOnlyHint: true },
    async run(_input, context): Promise<ToolResult> {
      await runtime.waitForSettled(context.signal);
      const text = "MCP servers have settled.";
      return { view: viewModel(markdown(text)), data: { settled: true }, text };
    },
  };
}

/** Składa komplet narzędzi modelu dla rejestru i łączników MCP. */
function registryTools(runtime: McpToolsRuntime): ToolDefinition[] {
  return [
    searchRegistryTool(runtime),
    listConnectorsTool(runtime),
    suggestConnectorsTool(runtime),
    refreshMcpToolsTool(runtime),
    waitForMcpServersTool(runtime),
  ];
}

export {
  listConnectorsTool,
  refreshMcpToolsTool,
  registryTools,
  searchRegistryTool,
  suggestConnectorsTool,
  waitForMcpServersTool,
};
export type { ConnectorInfo, McpRegistryEntry, McpToolsRuntime };
