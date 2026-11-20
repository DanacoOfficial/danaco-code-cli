// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kształty danych protokołu MCP w jednej wersji: zdolności, zasoby, prompty, narzędzia oraz
// żądania serwera do klienta. Moduły transportu i zdolności dzielą te typy.

interface ClientInfo {
  name: string;
  version: string;
}

interface ClientCapabilities {
  roots?: { listChanged?: boolean };
  sampling?: Record<string, never>;
  elicitation?: Record<string, never>;
}

interface ServerCapabilities {
  tools?: { listChanged?: boolean };
  resources?: { subscribe?: boolean; listChanged?: boolean };
  prompts?: { listChanged?: boolean };
  logging?: Record<string, never>;
  completions?: Record<string, never>;
}

interface InitializeResult {
  protocolVersion: string;
  capabilities: ServerCapabilities;
  serverInfo: { name: string; version: string };
  instructions?: string;
}

interface TextContent {
  type: "text";
  text: string;
}

interface ImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

interface AudioContent {
  type: "audio";
  data: string;
  mimeType: string;
}

interface ResourceLinkContent {
  type: "resource_link";
  uri: string;
  name?: string;
  title?: string;
  mimeType?: string;
}

interface EmbeddedResourceContent {
  type: "resource";
  resource: ResourceContents;
}

/** Każdy blok treści MCP; pętla Code CLI mapuje go na tekst albo krótką wzmiankę. */
type ContentBlock = TextContent | ImageContent | AudioContent | ResourceLinkContent | EmbeddedResourceContent;

interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

interface McpToolSpec {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: McpToolAnnotations;
}

interface ListToolsResult {
  tools: McpToolSpec[];
  nextCursor?: string;
}

interface CallToolResult {
  content: ContentBlock[];
  structuredContent?: unknown;
  isError?: boolean;
}

interface ResourceAnnotations {
  audience?: ("user" | "assistant")[];
  priority?: number;
}

interface Resource {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  size?: number;
  annotations?: ResourceAnnotations;
}

interface ResourceTemplate {
  uriTemplate: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

interface ResourceContents {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

interface ListResourcesResult {
  resources: Resource[];
  nextCursor?: string;
}

interface ListResourceTemplatesResult {
  resourceTemplates: ResourceTemplate[];
  nextCursor?: string;
}

interface ReadResourceResult {
  contents: ResourceContents[];
}

interface PromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

interface Prompt {
  name: string;
  title?: string;
  description?: string;
  arguments?: PromptArgument[];
}

interface ListPromptsResult {
  prompts: Prompt[];
  nextCursor?: string;
}

interface PromptMessage {
  role: "user" | "assistant";
  content: ContentBlock;
}

interface GetPromptResult {
  description?: string;
  messages: PromptMessage[];
}

interface ElicitRequestParams {
  message: string;
  requestedSchema: Record<string, unknown>;
}

type ElicitAction = "accept" | "decline" | "cancel";

interface ElicitResult {
  action: ElicitAction;
  content?: Record<string, unknown>;
}

interface SamplingMessage {
  role: "user" | "assistant";
  content: ContentBlock;
}

interface ModelPreferences {
  hints?: { name?: string }[];
  costPriority?: number;
  speedPriority?: number;
  intelligencePriority?: number;
}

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

interface CreateMessageResult {
  role: "assistant";
  content: ContentBlock;
  model: string;
  stopReason?: string;
}

interface Root {
  uri: string;
  name?: string;
}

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
