// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/sdk-mcp-tools (sektor service Danaco Code).
// Odpowiedzialność: moduł rejestruje narzędzia serwerów MCP hostowanych przez klienta w rejestrze
//   narzędzi Code CLI, tak aby model wywoływał je identycznie jak narzędzia wbudowane, pod nazwą
//   w postaci `mcp__<serwer>__<narzędzie>`.
// Zależności: typy `JsonSchemaObject`, `ToolDefinition` oraz `ToolRegistry` z modułu narzędzi; funkcje
//   `markdown` i `viewModel` z modułu widoku; typ `SdkMcpClient` z modułu `service/sdk-mcp`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { JsonSchemaObject, ToolDefinition, ToolRegistry } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import type { SdkMcpClient } from "./sdk-mcp.ts";

/**
 * Opis narzędzia zgłoszonego przez serwer MCP. Pole `name` zawiera nazwę narzędzia, pole
 * `description` opis, pole `inputSchema` schemat danych wejściowych, a pole `annotations` adnotacje,
 * w tym wskazówkę o braku efektów ubocznych.
 */
interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
}

/**
 * Wynik wywołania narzędzia serwera MCP. Pole `content` zawiera bloki treści wyniku, a pole `isError`
 * wskazuje, czy wywołanie zakończyło się błędem.
 */
interface McpCallResult {
  content?: { type: string; text?: string }[];
  isError?: boolean;
}

/**
 * Składa nazwę narzędzia rejestrowanego dla serwera MCP.
 *
 * @param server Nazwa serwera MCP.
 * @param tool Nazwa narzędzia zgłoszona przez serwer.
 * @returns Nazwa narzędzia w postaci `mcp__<serwer>__<narzędzie>`.
 */
function toolName(server: string, tool: string): string {
  return `mcp__${server}__${tool}`;
}

/**
 * Składa tekst wyniku wywołania narzędzia z bloków treści.
 *
 * Bloki typu tekstowego dostarczają swój tekst, a bloki innego typu są reprezentowane oznaczeniem
 * typu w nawiasach kwadratowych. Bloki są łączone znakiem nowego wiersza.
 *
 * @param result Wynik wywołania narzędzia serwera MCP.
 * @returns Tekst wyniku złożony z bloków treści.
 */
function resultText(result: McpCallResult): string {
  return (result.content ?? [])
    .map((block) => (block.type === "text" ? (block.text ?? "") : `[${block.type}]`))
    .join("\n");
}

/**
 * Tworzy definicję narzędzia Code CLI pośredniczącego w wywołaniu narzędzia serwera MCP.
 *
 * Rejestr narzędzi nie pozwala wyrejestrować narzędzia, dlatego narzędzie serwera usuniętego
 * żądaniem `mcp_set_servers` pozostaje w rejestrze, lecz jego wywołanie kończy się błędem, gdy
 * serwer nie jest połączony. Narzędzie oznaczone wskazówką `readOnlyHint` otrzymuje klasyfikację
 * efektów ubocznych `read`, a pozostałe klasyfikację `exec`.
 *
 * @param server Nazwa serwera MCP, do którego należy narzędzie.
 * @param info Opis narzędzia zgłoszony przez serwer.
 * @param client Klient serwerów MCP realizujący wywołanie.
 * @param connected Predykat sprawdzający, czy serwer jest obecnie połączony.
 * @returns Definicja narzędzia gotowa do rejestracji w rejestrze narzędzi.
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

/**
 * Pobiera listę narzędzi serwera MCP i rejestruje je w rejestrze narzędzi Code CLI.
 *
 * Pomijane są wpisy bez poprawnej nazwy; rejestrowane są wyłącznie narzędzia przyjęte przez rejestr.
 *
 * @param registry Rejestr narzędzi, do którego dodawane są narzędzia serwera.
 * @param client Klient serwerów MCP realizujący pobranie listy oraz wywołania.
 * @param server Nazwa serwera MCP, którego narzędzia są rejestrowane.
 * @param connected Predykat sprawdzający, czy serwer jest obecnie połączony.
 * @returns Obietnica listy nazw narzędzi dodanych do rejestru.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
