// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: kształty danych protokołu połączenia z programem.
// Odpowiedzialność: moduł definiuje kształty danych protokołu połączenia z programem w jednej wersji,
// obejmujące możliwości klienta i serwera, bloki treści, narzędzia, zasoby, prompty, próbkowanie, elicitację,
// katalogi robocze oraz żądania kierowane przez serwer do klienta. Typy te są współdzielone przez moduły
// transportu i obsługi możliwości połączenia.
// Zależności: moduł nie korzysta z żadnego innego modułu i definiuje wyłącznie typy oraz stałą metod żądań serwera.

/** Dane klienta: nazwa oraz wersja zgłaszane serwerowi. */
interface ClientInfo {
  name: string;
  version: string;
}

/** Możliwości klienta: obsługa katalogów roboczych, próbkowania oraz elicitacji. */
interface ClientCapabilities {
  roots?: { listChanged?: boolean };
  sampling?: Record<string, never>;
  elicitation?: Record<string, never>;
}

/** Możliwości serwera: narzędzia, zasoby, prompty, rejestrowanie oraz uzupełnienia. */
interface ServerCapabilities {
  tools?: { listChanged?: boolean };
  resources?: { subscribe?: boolean; listChanged?: boolean };
  prompts?: { listChanged?: boolean };
  logging?: Record<string, never>;
  completions?: Record<string, never>;
}

/** Wynik inicjalizacji: wersja protokołu, możliwości serwera, dane serwera oraz opcjonalne instrukcje. */
interface InitializeResult {
  protocolVersion: string;
  capabilities: ServerCapabilities;
  serverInfo: { name: string; version: string };
  instructions?: string;
}

/** Blok treści tekstowej: rodzaj oraz tekst. */
interface TextContent {
  type: "text";
  text: string;
}

/** Blok treści obrazowej: rodzaj, dane oraz typ nośnika. */
interface ImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

/** Blok treści dźwiękowej: rodzaj, dane oraz typ nośnika. */
interface AudioContent {
  type: "audio";
  data: string;
  mimeType: string;
}

/** Blok treści będący odnośnikiem do zasobu: rodzaj, identyfikator URI oraz opcjonalna nazwa, tytuł i typ nośnika. */
interface ResourceLinkContent {
  type: "resource_link";
  uri: string;
  name?: string;
  title?: string;
  mimeType?: string;
}

/** Blok treści z osadzonym zasobem: rodzaj oraz zawartość zasobu. */
interface EmbeddedResourceContent {
  type: "resource";
  resource: ResourceContents;
}

/** Każdy blok treści MCP; pętla Code CLI mapuje go na tekst albo krótką wzmiankę. */
type ContentBlock = TextContent | ImageContent | AudioContent | ResourceLinkContent | EmbeddedResourceContent;

/** Adnotacje narzędzia serwera: tytuł oraz wskazówki dotyczące właściwości narzędzia. */
interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** Specyfikacja narzędzia serwera: nazwa, opcjonalny tytuł i opis, schemat wejścia oraz opcjonalne adnotacje. */
interface McpToolSpec {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: McpToolAnnotations;
}

/** Wynik wykazu narzędzi: lista narzędzi oraz opcjonalny kursor następnej strony. */
interface ListToolsResult {
  tools: McpToolSpec[];
  nextCursor?: string;
}

/** Wynik wywołania narzędzia: bloki treści, opcjonalna treść ustrukturyzowana oraz znacznik błędu. */
interface CallToolResult {
  content: ContentBlock[];
  structuredContent?: unknown;
  isError?: boolean;
}

/** Adnotacje zasobu: odbiorcy oraz priorytet. */
interface ResourceAnnotations {
  audience?: ("user" | "assistant")[];
  priority?: number;
}

/** Zasób serwera: identyfikator URI, nazwa oraz opcjonalny tytuł, opis, typ nośnika, rozmiar i adnotacje. */
interface Resource {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  size?: number;
  annotations?: ResourceAnnotations;
}

/** Szablon zasobu: szablon identyfikatora URI, nazwa oraz opcjonalny tytuł, opis i typ nośnika. */
interface ResourceTemplate {
  uriTemplate: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

/** Zawartość zasobu: identyfikator URI oraz opcjonalny typ nośnika, treść tekstowa albo treść binarna. */
interface ResourceContents {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

/** Wynik wykazu zasobów: lista zasobów oraz opcjonalny kursor następnej strony. */
interface ListResourcesResult {
  resources: Resource[];
  nextCursor?: string;
}

/** Wynik wykazu szablonów zasobów: lista szablonów oraz opcjonalny kursor następnej strony. */
interface ListResourceTemplatesResult {
  resourceTemplates: ResourceTemplate[];
  nextCursor?: string;
}

/** Wynik odczytu zasobu: lista zawartości zasobu. */
interface ReadResourceResult {
  contents: ResourceContents[];
}

/** Argument promptu: nazwa oraz opcjonalny opis i znacznik wymagalności. */
interface PromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

/** Prompt serwera: nazwa oraz opcjonalny tytuł, opis i lista argumentów. */
interface Prompt {
  name: string;
  title?: string;
  description?: string;
  arguments?: PromptArgument[];
}

/** Wynik wykazu promptów: lista promptów oraz opcjonalny kursor następnej strony. */
interface ListPromptsResult {
  prompts: Prompt[];
  nextCursor?: string;
}

/** Wiadomość promptu: rola oraz blok treści. */
interface PromptMessage {
  role: "user" | "assistant";
  content: ContentBlock;
}

/** Wynik pobrania promptu: opcjonalny opis oraz lista wiadomości promptu. */
interface GetPromptResult {
  description?: string;
  messages: PromptMessage[];
}

/** Parametry żądania elicitacji: komunikat dla użytkownika oraz żądany schemat odpowiedzi. */
interface ElicitRequestParams {
  message: string;
  requestedSchema: Record<string, unknown>;
}

/** Działanie elicitacji: przyjęcie, odrzucenie albo anulowanie. */
type ElicitAction = "accept" | "decline" | "cancel";

/** Wynik elicitacji: działanie oraz opcjonalna treść odpowiedzi. */
interface ElicitResult {
  action: ElicitAction;
  content?: Record<string, unknown>;
}

/** Wiadomość próbkowania: rola oraz blok treści. */
interface SamplingMessage {
  role: "user" | "assistant";
  content: ContentBlock;
}

/** Preferencje modelu: wskazówki nazw oraz priorytety kosztu, szybkości i jakości. */
interface ModelPreferences {
  hints?: { name?: string }[];
  costPriority?: number;
  speedPriority?: number;
  intelligencePriority?: number;
}

/** Parametry żądania uzupełnienia: wiadomości, opcjonalny prompt systemowy, zakres kontekstu, limit tokenów oraz parametry generowania. */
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

/** Wynik uzupełnienia: rola, blok treści, nazwa modelu oraz opcjonalna przyczyna zatrzymania. */
interface CreateMessageResult {
  role: "assistant";
  content: ContentBlock;
  model: string;
  stopReason?: string;
}

/** Katalog roboczy: identyfikator URI oraz opcjonalna nazwa. */
interface Root {
  uri: string;
  name?: string;
}

/** Wynik wykazu katalogów roboczych: lista katalogów roboczych. */
interface ListRootsResult {
  roots: Root[];
}

/** Rodzaj żądania serwera do klienta rozpatrywanego przez zgodę operatora. */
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
