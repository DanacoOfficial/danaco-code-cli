// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/resources.ts
// Responsibility:   moduł obsługuje zasoby serwera, obejmując stronicowany wykaz zasobów oraz szablonów zasobów, odczyt treści pojedynczego zasobu oraz odbiór powiadomienia o zmianie wykazu. Moduł udostępnia także narzędzia modelu do wykazu zasobów, odczytu pojedynczego zasobu oraz odczytu kolekcji zasobów według przedrostka identyfikatora URI.
// Dependencies:     moduł korzysta z funkcji err i ok oraz typu Result modułu shared, z typów protokołu połączenia, z typów zasobów modelu połączenia, z typów definicji i wyniku narzędzia oraz z funkcji markdown i viewModel modułu view.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { McpCallOptions, McpClient, TransportError } from "./transport-types.ts";
import type {
  ListResourcesResult,
  ListResourceTemplatesResult,
  ReadResourceResult,
  Resource,
  ResourceContents,
  ResourceTemplate,
} from "./mcp-types.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";

/**
 * Dostawca podłączonych klientów połączenia z programem, udostępniający wykaz nazw serwerów oraz odczyt
 * klienta po nazwie serwera.
 */
interface McpClientProvider {
  serverNames(): string[];
  getClient(serverName: string): McpClient | undefined;
}

/** Zasób uzupełniony o nazwę serwera, z którego pochodzi. */
interface ListedResource extends Resource {
  server: string;
}

// Ograniczenie liczby stron chroni przed serwerem, który wielokrotnie zwraca ten sam kursor paginacji.
const MAX_RESOURCE_PAGES = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function protocolError(message: string): TransportError {
  return { code: "protocol", message };
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normalizeResource(value: unknown): Resource | undefined {
  if (!isRecord(value)) return undefined;
  const uri = value["uri"];
  const name = value["name"];
  if (typeof uri !== "string" || uri === "" || typeof name !== "string") return undefined;
  const title = nonEmptyString(value["title"]);
  const description = typeof value["description"] === "string" ? value["description"] : undefined;
  const mimeType = nonEmptyString(value["mimeType"]);
  const size = typeof value["size"] === "number" ? value["size"] : undefined;
  return {
    uri,
    name,
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(mimeType !== undefined ? { mimeType } : {}),
    ...(size !== undefined ? { size } : {}),
  };
}

function normalizeTemplate(value: unknown): ResourceTemplate | undefined {
  if (!isRecord(value)) return undefined;
  const uriTemplate = value["uriTemplate"];
  const name = value["name"];
  if (typeof uriTemplate !== "string" || uriTemplate === "" || typeof name !== "string") return undefined;
  const title = nonEmptyString(value["title"]);
  const description = typeof value["description"] === "string" ? value["description"] : undefined;
  const mimeType = nonEmptyString(value["mimeType"]);
  return {
    uriTemplate,
    name,
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(mimeType !== undefined ? { mimeType } : {}),
  };
}

function normalizeContents(value: unknown): ResourceContents | undefined {
  if (!isRecord(value)) return undefined;
  const uri = value["uri"];
  if (typeof uri !== "string" || uri === "") return undefined;
  const mimeType = nonEmptyString(value["mimeType"]);
  const text = typeof value["text"] === "string" ? value["text"] : undefined;
  const blob = typeof value["blob"] === "string" ? value["blob"] : undefined;
  return {
    uri,
    ...(mimeType !== undefined ? { mimeType } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(blob !== undefined ? { blob } : {}),
  };
}

function asListResourcesResult(value: unknown): Result<ListResourcesResult, TransportError> {
  if (!isRecord(value)) return err(protocolError("resources/list returned a non-object result"));
  const rawResources = value["resources"];
  if (!Array.isArray(rawResources)) return err(protocolError("resources/list returned no resource array"));
  const resources = rawResources.map(normalizeResource).filter((item): item is Resource => item !== undefined);
  const nextCursor = nonEmptyString(value["nextCursor"]);
  return ok(nextCursor !== undefined ? { resources, nextCursor } : { resources });
}

/**
 * Pobiera jedną stronę wykazu zasobów (metoda `resources/list`) i normalizuje kształt odpowiedzi serwera.
 *
 * @param client Klient połączenia, przez który wysyłane jest żądanie.
 * @param params Opcjonalne parametry żądania obejmujące kursor strony.
 * @param options Opcjonalne parametry wywołania przekazywane do klienta.
 * @returns Wynik pomyślny ze znormalizowaną stroną wykazu zasobów albo wynik błędu transportu.
 */
async function listResources(
  client: McpClient,
  params?: { cursor?: string },
  options?: McpCallOptions,
): Promise<Result<ListResourcesResult, TransportError>> {
  const requestParams = params?.cursor !== undefined ? { cursor: params.cursor } : {};
  const result = await client.request("resources/list", requestParams, options);
  if (!result.ok) return result;
  return asListResourcesResult(result.value);
}

/**
 * Przechodzi wszystkie strony wykazu zasobów i zwraca połączony wykaz zasobów serwera. Powtórzenie kursora
 * albo przekroczenie limitu liczby stron jest traktowane jako brak zakończenia paginacji i zwraca błąd.
 *
 * @param client Klient połączenia, przez który wysyłane są żądania.
 * @param options Opcjonalne parametry wywołania przekazywane do klienta.
 * @returns Wynik pomyślny z połączonym wykazem zasobów albo wynik błędu transportu.
 */
async function listAllResources(client: McpClient, options?: McpCallOptions): Promise<Result<Resource[], TransportError>> {
  const all: Resource[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;
  for (;;) {
    const page = await listResources(client, cursor !== undefined ? { cursor } : undefined, options);
    if (!page.ok) return page;
    all.push(...page.value.resources);
    const next = page.value.nextCursor;
    if (next === undefined) return ok(all);
    if (seen.has(next) || pages >= MAX_RESOURCE_PAGES) return err(protocolError("resources/list pagination did not terminate"));
    seen.add(next);
    cursor = next;
    pages += 1;
  }
}

/**
 * Pobiera jedną stronę wykazu szablonów zasobów (metoda `resources/templates/list`) i normalizuje odpowiedź.
 *
 * @param client Klient połączenia, przez który wysyłane jest żądanie.
 * @param params Opcjonalne parametry żądania obejmujące kursor strony.
 * @param options Opcjonalne parametry wywołania przekazywane do klienta.
 * @returns Wynik pomyślny ze znormalizowaną stroną wykazu szablonów albo wynik błędu transportu.
 */
async function listResourceTemplates(
  client: McpClient,
  params?: { cursor?: string },
  options?: McpCallOptions,
): Promise<Result<ListResourceTemplatesResult, TransportError>> {
  const requestParams = params?.cursor !== undefined ? { cursor: params.cursor } : {};
  const result = await client.request("resources/templates/list", requestParams, options);
  if (!result.ok) return result;
  if (!isRecord(result.value)) return err(protocolError("resources/templates/list returned a non-object result"));
  const rawTemplates = result.value["resourceTemplates"];
  if (!Array.isArray(rawTemplates)) return err(protocolError("resources/templates/list returned no template array"));
  const resourceTemplates = rawTemplates.map(normalizeTemplate).filter((item): item is ResourceTemplate => item !== undefined);
  const nextCursor = nonEmptyString(result.value["nextCursor"]);
  return ok(nextCursor !== undefined ? { resourceTemplates, nextCursor } : { resourceTemplates });
}

/**
 * Odczytuje treść pojedynczego zasobu po identyfikatorze URI (metoda `resources/read`) i normalizuje odpowiedź.
 *
 * @param client Klient połączenia, przez który wysyłane jest żądanie.
 * @param uri Identyfikator URI zasobu, którego treść jest odczytywana.
 * @param options Opcjonalne parametry wywołania przekazywane do klienta.
 * @returns Wynik pomyślny ze znormalizowaną treścią zasobu albo wynik błędu transportu.
 */
async function readResource(client: McpClient, uri: string, options?: McpCallOptions): Promise<Result<ReadResourceResult, TransportError>> {
  const result = await client.request("resources/read", { uri }, options);
  if (!result.ok) return result;
  if (!isRecord(result.value)) return err(protocolError("resources/read returned a non-object result"));
  const rawContents = result.value["contents"];
  if (!Array.isArray(rawContents)) return err(protocolError("resources/read returned no contents array"));
  const contents = rawContents.map(normalizeContents).filter((item): item is ResourceContents => item !== undefined);
  return ok({ contents });
}

/**
 * Rejestruje odbiór powiadomienia o zmianie wykazu zasobów i wywołuje podaną procedurę przy jego nadejściu.
 *
 * @param client Klient połączenia, w którym rejestrowany jest odbiór powiadomienia.
 * @param handler Procedura wywoływana przy nadejściu powiadomienia o zmianie wykazu zasobów.
 * @returns Funkcja wyrejestrowująca odbiór powiadomienia po jej wywołaniu.
 */
function onResourcesListChanged(client: McpClient, handler: () => void): () => void {
  return client.onNotification("notifications/resources/list_changed", () => handler());
}

function contentsToText(contents: ResourceContents): string {
  if (contents.text !== undefined) return contents.text;
  if (contents.blob !== undefined) return `[binary ${contents.mimeType ?? "data"} ${contents.blob.length} base64 chars]`;
  return `[empty ${contents.uri}]`;
}

function errorResult(message: string): ToolResult {
  return { view: viewModel(markdown(message)), text: message, isError: true };
}

async function collectResources(
  provider: McpClientProvider,
  server: string,
  signal: AbortSignal,
): Promise<{ resources: ListedResource[]; error?: string }> {
  const client = provider.getClient(server);
  if (client === undefined) return { resources: [], error: `server ${server} is not connected` };
  const listed = await listAllResources(client, { signal });
  if (!listed.ok) return { resources: [], error: `${server}: ${listed.error.message}` };
  return { resources: listed.value.map((resource) => ({ ...resource, server })) };
}

function listMcpResourcesTool(provider: McpClientProvider): ToolDefinition {
  return {
    name: "ListMcpResources",
    description: "Lists resources exposed by connected MCP servers. Pass `server` to narrow to one server.",
    inputSchema: {
      type: "object",
      properties: { server: { type: "string", description: "Optional MCP server name to restrict the listing." } },
    },
    sideEffects: "read",
    annotations: { readOnlyHint: true },
    async run(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
      const server = nonEmptyString(input["server"]);
      const names = server !== undefined ? [server] : provider.serverNames();
      const resources: ListedResource[] = [];
      const errors: string[] = [];
      for (const name of names) {
        const collected = await collectResources(provider, name, context.signal);
        resources.push(...collected.resources);
        if (collected.error !== undefined) errors.push(collected.error);
      }
      const lines = resources.map((resource) => `- ${resource.server} · ${resource.uri} (${resource.name})`);
      const body = lines.length > 0 ? lines.join("\n") : "No MCP resources available.";
      const text = errors.length > 0 ? `${body}\n\nErrors:\n${errors.join("\n")}` : body;
      return {
        view: viewModel(markdown(text)),
        text,
        data: resources,
        ...(errors.length > 0 && resources.length === 0 ? { isError: true } : {}),
      };
    },
  };
}

function readMcpResourceTool(provider: McpClientProvider): ToolDefinition {
  return {
    name: "ReadMcpResource",
    description: "Reads the contents of a single MCP resource identified by `server` and `uri`.",
    inputSchema: {
      type: "object",
      properties: {
        server: { type: "string", description: "MCP server that owns the resource." },
        uri: { type: "string", description: "Resource URI to read." },
      },
      required: ["server", "uri"],
    },
    sideEffects: "read",
    annotations: { readOnlyHint: true },
    async run(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
      const server = asString(input["server"]);
      const uri = asString(input["uri"]);
      if (server === "" || uri === "") return errorResult("ReadMcpResource requires non-empty server and uri.");
      const client = provider.getClient(server);
      if (client === undefined) return errorResult(`MCP server ${server} is not connected.`);
      const result = await readResource(client, uri, { signal: context.signal });
      if (!result.ok) return errorResult(`resources/read failed: ${result.error.message}`);
      const text = result.value.contents.map(contentsToText).join("\n");
      return { view: viewModel(markdown(text || `Resource ${uri} has no textual content.`)), text, data: { contents: result.value.contents } };
    },
  };
}

function readMcpResourceDirTool(provider: McpClientProvider): ToolDefinition {
  return {
    name: "ReadMcpResourceDir",
    description: "Lists MCP resources of `server` whose URI falls under the `uri` prefix (directory read).",
    inputSchema: {
      type: "object",
      properties: {
        server: { type: "string", description: "MCP server that owns the collection." },
        uri: { type: "string", description: "Directory/collection URI prefix." },
      },
      required: ["server", "uri"],
    },
    sideEffects: "read",
    annotations: { readOnlyHint: true },
    async run(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
      const server = asString(input["server"]);
      const uri = asString(input["uri"]);
      if (server === "" || uri === "") return errorResult("ReadMcpResourceDir requires non-empty server and uri.");
      const client = provider.getClient(server);
      if (client === undefined) return errorResult(`MCP server ${server} is not connected.`);
      const listed = await listAllResources(client, { signal: context.signal });
      if (!listed.ok) return errorResult(`resources/list failed: ${listed.error.message}`);
      const under = listed.value.filter((resource) => resource.uri.startsWith(uri));
      const lines = under.map((resource) => `- ${resource.uri} (${resource.name})`);
      const text = lines.length > 0 ? lines.join("\n") : `No resources found under ${uri}.`;
      return { view: viewModel(markdown(text)), text, data: { resources: under } };
    },
  };
}

/**
 * Składa komplet narzędzi modelu dla zasobów: wykaz zasobów, odczyt pojedynczego zasobu oraz odczyt
 * kolekcji zasobów.
 *
 * @param provider Dostawca podłączonych klientów połączenia udostępniany poszczególnym narzędziom.
 * @returns Lista definicji narzędzi modelu dla zasobów.
 */
function resourceTools(provider: McpClientProvider): ToolDefinition[] {
  return [listMcpResourcesTool(provider), readMcpResourceTool(provider), readMcpResourceDirTool(provider)];
}

export { listResources, listAllResources, listResourceTemplates, readResource, onResourcesListChanged, resourceTools };
export type { McpClientProvider, ListedResource };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
