// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Prompty MCP: wykaz z paginacją, pobranie promptu z argumentami i powiadomienie o zmianie wykazu.
// Prompty serwera są udostępniane jako polecenia „/” poprzez neutralny opis PromptCommand dla integratora.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { McpCallOptions, McpClient, TransportError } from "./transport-types.ts";
import type {
  ContentBlock,
  GetPromptResult,
  ListPromptsResult,
  Prompt,
  PromptArgument,
  PromptMessage,
} from "./mcp-types.ts";

// Ograniczenie liczby stron chroni przed serwerem, który wielokrotnie zwraca ten sam kursor paginacji.
const MAX_PROMPT_PAGES = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function protocolError(message: string): TransportError {
  return { code: "protocol", message };
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Normalizuje blok treści MCP; nieznany albo niepełny kształt sprowadza do krótkiej wzmianki tekstowej. */
function normalizeContentBlock(value: unknown): ContentBlock {
  if (!isRecord(value)) return { type: "text", text: "" };
  const type = value["type"];
  if (type === "text" && typeof value["text"] === "string") return { type: "text", text: value["text"] };
  if (type === "image" && typeof value["data"] === "string" && typeof value["mimeType"] === "string")
    return { type: "image", data: value["data"], mimeType: value["mimeType"] };
  if (type === "audio" && typeof value["data"] === "string" && typeof value["mimeType"] === "string")
    return { type: "audio", data: value["data"], mimeType: value["mimeType"] };
  if (type === "resource_link" && typeof value["uri"] === "string") {
    const name = nonEmptyString(value["name"]);
    return { type: "resource_link", uri: value["uri"], ...(name !== undefined ? { name } : {}) };
  }
  return { type: "text", text: typeof type === "string" ? `[${type}]` : "[content]" };
}

function normalizeArgument(value: unknown): PromptArgument | undefined {
  if (!isRecord(value) || typeof value["name"] !== "string" || value["name"] === "") return undefined;
  const description = typeof value["description"] === "string" ? value["description"] : undefined;
  const required = typeof value["required"] === "boolean" ? value["required"] : undefined;
  return {
    name: value["name"],
    ...(description !== undefined ? { description } : {}),
    ...(required !== undefined ? { required } : {}),
  };
}

function normalizePrompt(value: unknown): Prompt | undefined {
  if (!isRecord(value) || typeof value["name"] !== "string" || value["name"] === "") return undefined;
  const title = nonEmptyString(value["title"]);
  const description = typeof value["description"] === "string" ? value["description"] : undefined;
  const rawArguments = value["arguments"];
  const argumentList = Array.isArray(rawArguments)
    ? rawArguments.map(normalizeArgument).filter((item): item is PromptArgument => item !== undefined)
    : undefined;
  return {
    name: value["name"],
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(argumentList !== undefined ? { arguments: argumentList } : {}),
  };
}

function normalizeMessage(value: unknown): PromptMessage | undefined {
  if (!isRecord(value)) return undefined;
  const role = value["role"];
  if (role !== "user" && role !== "assistant") return undefined;
  return { role, content: normalizeContentBlock(value["content"]) };
}

function asListPromptsResult(value: unknown): Result<ListPromptsResult, TransportError> {
  if (!isRecord(value)) return err(protocolError("prompts/list returned a non-object result"));
  const rawPrompts = value["prompts"];
  if (!Array.isArray(rawPrompts)) return err(protocolError("prompts/list returned no prompt array"));
  const prompts = rawPrompts.map(normalizePrompt).filter((item): item is Prompt => item !== undefined);
  const nextCursor = nonEmptyString(value["nextCursor"]);
  return ok(nextCursor !== undefined ? { prompts, nextCursor } : { prompts });
}

function asGetPromptResult(value: unknown): Result<GetPromptResult, TransportError> {
  if (!isRecord(value)) return err(protocolError("prompts/get returned a non-object result"));
  const rawMessages = value["messages"];
  if (!Array.isArray(rawMessages)) return err(protocolError("prompts/get returned no messages array"));
  const messages = rawMessages.map(normalizeMessage).filter((item): item is PromptMessage => item !== undefined);
  const description = typeof value["description"] === "string" ? value["description"] : undefined;
  return ok(description !== undefined ? { description, messages } : { messages });
}

/** Pobiera jedną stronę promptów (`prompts/list`) i normalizuje odpowiedź serwera. */
async function listPrompts(
  client: McpClient,
  params?: { cursor?: string },
  options?: McpCallOptions,
): Promise<Result<ListPromptsResult, TransportError>> {
  const requestParams = params?.cursor !== undefined ? { cursor: params.cursor } : {};
  const result = await client.request("prompts/list", requestParams, options);
  if (!result.ok) return result;
  return asListPromptsResult(result.value);
}

/** Przechodzi wszystkie strony `prompts/list` i zwraca połączony wykaz promptów serwera. */
async function listAllPrompts(client: McpClient, options?: McpCallOptions): Promise<Result<Prompt[], TransportError>> {
  const all: Prompt[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;
  for (;;) {
    const page = await listPrompts(client, cursor !== undefined ? { cursor } : undefined, options);
    if (!page.ok) return page;
    all.push(...page.value.prompts);
    const next = page.value.nextCursor;
    if (next === undefined) return ok(all);
    if (seen.has(next) || pages >= MAX_PROMPT_PAGES) return err(protocolError("prompts/list pagination did not terminate"));
    seen.add(next);
    cursor = next;
    pages += 1;
  }
}

/** Pobiera treść promptu z podstawionymi argumentami (`prompts/get`). */
async function getPrompt(
  client: McpClient,
  name: string,
  args?: Record<string, string>,
  options?: McpCallOptions,
): Promise<Result<GetPromptResult, TransportError>> {
  const params = args !== undefined && Object.keys(args).length > 0 ? { name, arguments: args } : { name };
  const result = await client.request("prompts/get", params, options);
  if (!result.ok) return result;
  return asGetPromptResult(result.value);
}

/** Rejestruje odbiór powiadomienia `notifications/prompts/list_changed`; zwraca funkcję wypięcia. */
function onPromptsListChanged(client: McpClient, handler: () => void): () => void {
  return client.onNotification("notifications/prompts/list_changed", () => handler());
}

/** Polecenie „/” powstałe z promptu serwera; integrator wpina je do rejestru poleceń. */
interface PromptCommand {
  name: string;
  description: string;
  argumentHint: string;
  arguments: PromptArgument[];
  run(args: Record<string, string>, options?: McpCallOptions): Promise<Result<GetPromptResult, TransportError>>;
}

function argumentHint(args: readonly PromptArgument[]): string {
  return args.map((argument) => (argument.required === true ? `<${argument.name}>` : `[${argument.name}]`)).join(" ");
}

/** Mapuje jeden prompt serwera na polecenie „/” o nazwie `mcp__<serwer>__<prompt>`. */
function promptToCommand(server: string, prompt: Prompt, client: McpClient): PromptCommand {
  const args = prompt.arguments ?? [];
  return {
    name: `mcp__${server}__${prompt.name}`,
    description: prompt.description ?? "",
    argumentHint: argumentHint(args),
    arguments: args,
    run: (values, options) => getPrompt(client, prompt.name, values, options),
  };
}

/** Mapuje wykaz promptów serwera na polecenia „/”. */
function promptCommands(server: string, prompts: readonly Prompt[], client: McpClient): PromptCommand[] {
  return prompts.map((prompt) => promptToCommand(server, prompt, client));
}

export {
  listPrompts,
  listAllPrompts,
  getPrompt,
  onPromptsListChanged,
  promptToCommand,
  promptCommands,
  normalizeContentBlock,
};
export type { PromptCommand };
