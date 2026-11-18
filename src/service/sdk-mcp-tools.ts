// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzia serwerów MCP hostowanych przez klienta trafiają do rejestru narzędzi silnika, żeby
// model wywoływał je tak samo jak narzędzia wbudowane, pod nazwą `mcp__<serwer>__<narzędzie>`.

import type { JsonSchemaObject, ToolDefinition, ToolRegistry } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import type { SdkMcpClient } from "./sdk-mcp.ts";

interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
}

interface McpCallResult {
  content?: { type: string; text?: string }[];
  isError?: boolean;
}

function toolName(server: string, tool: string): string {
  return `mcp__${server}__${tool}`;
}

function resultText(result: McpCallResult): string {
  return (result.content ?? [])
    .map((block) => (block.type === "text" ? (block.text ?? "") : `[${block.type}]`))
    .join("\n");
}

/**
 * Rejestr narzędzi nie pozwala wyrejestrować narzędzia, dlatego narzędzie serwera usuniętego przez
 * `mcp_set_servers` zostaje w rejestrze, ale jego wywołanie kończy się błędem.
 */
function sdkTool(
  server: string,
  info: McpToolInfo,
  client: SdkMcpClient,
  connected: (server: string) => boolean,
): ToolDefinition {
  const given = info.inputSchema ?? {};
  const schema = { type: "object", properties: {}, ...given } as unknown as JsonSchemaObject;
  return {
    name: toolName(server, info.name),
    description: info.description ?? "",
    inputSchema: schema,
    sideEffects: info.annotations?.readOnlyHint === true ? "read" : "exec",
    async run(input) {
      if (!connected(server)) {
        const text = `MCP server ${server} is not connected`;
        return { view: viewModel(markdown(text)), text, isError: true };
      }
      const args = { name: info.name, arguments: input };
      const result = (await client.request(server, "tools/call", args)) as McpCallResult;
      const text = resultText(result ?? {});
      return { view: viewModel(markdown(text)), text, isError: result?.isError === true };
    },
  };
}

/** Zwraca nazwy dodanych narzędzi; narzędzia już zarejestrowane są pomijane. */
async function registerSdkMcpTools(
  registry: ToolRegistry,
  client: SdkMcpClient,
  server: string,
  connected: (server: string) => boolean,
): Promise<string[]> {
  const listed = (await client.request(server, "tools/list")) as { tools?: McpToolInfo[] };
  const added: string[] = [];
  for (const info of listed?.tools ?? []) {
    if (typeof info?.name !== "string") continue;
    if (registry.register(sdkTool(server, info, client, connected)).ok) {
      added.push(toolName(server, info.name));
    }
  }
  return added;
}

export { toolName, resultText, registerSdkMcpTools };
export type { McpToolInfo, McpCallResult };
