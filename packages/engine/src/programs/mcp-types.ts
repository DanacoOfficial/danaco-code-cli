// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/mcp-types.ts
// Responsibility:   moduł definiuje kształty danych protokołu połączenia z programem w jednej wersji, obejmujące możliwości klienta i serwera, bloki treści, narzędzia, zasoby, prompty, próbkowanie, elicitację, katalogi robocze oraz żądania kierowane przez serwer do klienta. Typy te są współdzielone przez moduły transportu i obsługi możliwości połączenia.
// Dependencies:     moduł nie korzysta z żadnego innego modułu i definiuje wyłącznie typy oraz stałą metod żądań serwera.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Dane klienta: nazwa oraz wersja zgłaszane serwerowi. */
interface ClientInfo {
  name: string;
  version: string;
}

/** To możliwości klienta: obsługa katalogów roboczych, próbkowania oraz elicitacji. */
interface ClientCapabilities {
  roots?: { listChanged?: boolean };
  sampling?: Record<string, never>;
  elicitation?: Record<string, never>;
}

/** To możliwości serwera: narzędzia, zasoby, prompty, rejestrowanie oraz uzupełnienia. */
interface ServerCapabilities {
  tools?: { listChanged?: boolean };
  resources?: { subscribe?: boolean; listChanged?: boolean };
  prompts?: { listChanged?: boolean };
  logging?: Record<string, never>;
  completions?: Record<string, never>;
}

/** To wynik inicjalizacji: wersja protokołu, możliwości serwera, dane serwera oraz opcjonalne instrukcje. */
interface InitializeResult {
  protocolVersion: string;
  capabilities: ServerCapabilities;
  serverInfo: { name: string; version: string };
  instructions?: string;
}

/** To blok treści tekstowej: rodzaj oraz tekst. */
interface TextContent {
  type: "text";
  text: string;
}

/** To blok treści obrazowej: rodzaj, dane oraz typ nośnika. */
interface ImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

/** To blok treści dźwiękowej: rodzaj, dane oraz typ nośnika. */
interface AudioContent {
  type: "audio";
  data: string;
  mimeType: string;
}

/** To blok treści będący odnośnikiem do zasobu: rodzaj, identyfikator URI oraz opcjonalna nazwa, tytuł i typ nośnika. */
interface ResourceLinkContent {
  type: "resource_link";
  uri: string;
  name?: string;
  title?: string;
  mimeType?: string;
}

/** To blok treści z osadzonym zasobem: rodzaj oraz zawartość zasobu. */
interface EmbeddedResourceContent {
  type: "resource";
  resource: ResourceContents;
}

/** Każdy blok treści MCP; pętla Code CLI mapuje go na tekst albo krótką wzmiankę. */
type ContentBlock = TextContent | ImageContent | AudioContent | ResourceLinkContent | EmbeddedResourceContent;

/** To adnotacje narzędzia serwera: tytuł oraz wskazówki dotyczące właściwości narzędzia. */
interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** To specyfikacja narzędzia serwera: nazwa, opcjonalny tytuł i opis, schemat wejścia oraz opcjonalne adnotacje. */
interface McpToolSpec {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: McpToolAnnotations;
}

/** To wynik wykazu narzędzi: lista narzędzi oraz opcjonalny kursor następnej strony. */
interface ListToolsResult {
  tools: McpToolSpec[];
  nextCursor?: string;
}

/** To wynik wywołania narzędzia: bloki treści, opcjonalna treść ustrukturyzowana oraz znacznik błędu. */
interface CallToolResult {
  content: ContentBlock[];
  structuredContent?: unknown;
  isError?: boolean;
}

/** To adnotacje zasobu: odbiorcy oraz priorytet. */
interface ResourceAnnotations {
  audience?: ("user" | "assistant")[];
  priority?: number;
}

/** To zasób serwera: identyfikator URI, nazwa oraz opcjonalny tytuł, opis, typ nośnika, rozmiar i adnotacje. */
interface Resource {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  size?: number;
  annotations?: ResourceAnnotations;
}

/** To szablon zasobu: szablon identyfikatora URI, nazwa oraz opcjonalny tytuł, opis i typ nośnika. */
interface ResourceTemplate {
  uriTemplate: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

/** To zawartość zasobu: identyfikator URI oraz opcjonalny typ nośnika, treść tekstowa albo treść binarna. */
interface ResourceContents {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

/** To wynik wykazu zasobów: lista zasobów oraz opcjonalny kursor następnej strony. */
interface ListResourcesResult {
  resources: Resource[];
  nextCursor?: string;
}

/** To wynik wykazu szablonów zasobów: lista szablonów oraz opcjonalny kursor następnej strony. */
interface ListResourceTemplatesResult {
  resourceTemplates: ResourceTemplate[];
  nextCursor?: string;
}

/** To wynik odczytu zasobu: lista zawartości zasobu. */
interface ReadResourceResult {
  contents: ResourceContents[];
}

/** To argument promptu: nazwa oraz opcjonalny opis i znacznik wymagalności. */
interface PromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

/** To prompt serwera: nazwa oraz opcjonalny tytuł, opis i lista argumentów. */
interface Prompt {
  name: string;
  title?: string;
  description?: string;
  arguments?: PromptArgument[];
}

/** To wynik wykazu promptów: lista promptów oraz opcjonalny kursor następnej strony. */
interface ListPromptsResult {
  prompts: Prompt[];
  nextCursor?: string;
}

/** To wiadomość promptu: rola oraz blok treści. */
interface PromptMessage {
  role: "user" | "assistant";
  content: ContentBlock;
}

/** To wynik pobrania promptu: opcjonalny opis oraz lista wiadomości promptu. */
interface GetPromptResult {
  description?: string;
  messages: PromptMessage[];
}

/** To parametry żądania elicitacji: komunikat dla użytkownika oraz żądany schemat odpowiedzi. */
interface ElicitRequestParams {
  message: string;
  requestedSchema: Record<string, unknown>;
}

/** To działanie elicitacji: przyjęcie, odrzucenie albo anulowanie. */
type ElicitAction = "accept" | "decline" | "cancel";

/** To wynik elicitacji: działanie oraz opcjonalna treść odpowiedzi. */
interface ElicitResult {
  action: ElicitAction;
  content?: Record<string, unknown>;
}

/** To wiadomość próbkowania: rola oraz blok treści. */
interface SamplingMessage {
  role: "user" | "assistant";
  content: ContentBlock;
}

/** To preferencje modelu: wskazówki nazw oraz priorytety kosztu, szybkości i jakości. */
interface ModelPreferences {
  hints?: { name?: string }[];
  costPriority?: number;
  speedPriority?: number;
  intelligencePriority?: number;
}

/** To parametry żądania uzupełnienia: wiadomości, opcjonalny prompt systemowy, zakres kontekstu, limit tokenów oraz parametry generowania. */
interface CreateMessageParams {
  messages: SamplingMessage[];
  systemPrompt?: string;
  includeContext?: "none" | "thisServer" | "allServers";
  maxTokens: number;
  temperature?: number;
  stopSequences?: string[];
  modelPreferences?: ModelPreferences;
  metadata?: unknown;
}

/** To wynik uzupełnienia: rola, blok treści, nazwa modelu oraz opcjonalna przyczyna zatrzymania. */
interface CreateMessageResult {
  role: "assistant";
  content: ContentBlock;
  model: string;
  stopReason?: string;
}

/** To katalog roboczy: identyfikator URI oraz opcjonalna nazwa. */
interface Root {
  uri: string;
  name?: string;
}

/** To wynik wykazu katalogów roboczych: lista katalogów roboczych. */
interface ListRootsResult {
  roots: Root[];
}

/** To rodzaj żądania serwera do klienta rozpatrywanego przez zgodę operatora. */
type ServerRequestKind = "elicitation" | "sampling" | "roots";

/**
 * Zgoda operatora na żądanie serwera: elicitation i sampling nie są wykonywane bez potwierdzenia,
 * dlatego serwer MCP nie uzyskuje dostępu do użytkownika ani do modelu bez wiedzy operatora.
 */
interface ServerRequestConsent {
  confirm(kind: ServerRequestKind, serverName: string, summary: string): Promise<boolean>;
}

/** Metody żądań kierowanych przez serwer do klienta; każda przechodzi przez zgodę operatora. */
const SERVER_REQUEST_METHODS: readonly ["elicitation/create", "sampling/createMessage", "roots/list"] = [
  "elicitation/create",
  "sampling/createMessage",
  "roots/list",
];

export { SERVER_REQUEST_METHODS };
export type {
  ClientInfo,
  ClientCapabilities,
  ServerCapabilities,
  InitializeResult,
  TextContent,
  ImageContent,
  AudioContent,
  ResourceLinkContent,
  EmbeddedResourceContent,
  ContentBlock,
  McpToolAnnotations,
  McpToolSpec,
  ListToolsResult,
  CallToolResult,
  ResourceAnnotations,
  Resource,
  ResourceTemplate,
  ResourceContents,
  ListResourcesResult,
  ListResourceTemplatesResult,
  ReadResourceResult,
  PromptArgument,
  Prompt,
  ListPromptsResult,
  PromptMessage,
  GetPromptResult,
  ElicitRequestParams,
  ElicitAction,
  ElicitResult,
  SamplingMessage,
  ModelPreferences,
  CreateMessageParams,
  CreateMessageResult,
  Root,
  ListRootsResult,
  ServerRequestKind,
  ServerRequestConsent,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
