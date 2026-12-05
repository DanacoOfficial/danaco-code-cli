// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/prompts.ts
// Responsibility:   moduł obsługuje prompty serwera, obejmując stronicowany wykaz promptów, pobranie treści promptu z podstawionymi argumentami oraz odbiór powiadomienia o zmianie wykazu. Prompty serwera są udostępniane integratorowi jako polecenia poprzedzone ukośnikiem za pośrednictwem opisu PromptCommand.
// Dependencies:     moduł korzysta z funkcji err i ok oraz typu Result modułu shared, z typów protokołu połączenia oraz z typów promptów i bloków treści modelu połączenia z programem.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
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

/**
 * Normalizuje blok treści odebrany od serwera do rozpoznawanego kształtu. Blok tekstowy, obrazowy,
 * dźwiękowy albo odnośnik do zasobu jest zachowywany, a kształt nieznany lub niepełny jest sprowadzany
 * do krótkiej wzmianki tekstowej.
 *
 * @param value Wartość bloku treści odebrana od serwera.
 * @returns Znormalizowany blok treści w rozpoznawanym kształcie.
 */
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

/**
 * Pobiera jedną stronę wykazu promptów (metoda `prompts/list`) i normalizuje odpowiedź serwera.
 *
 * @param client Klient połączenia, przez który wysyłane jest żądanie.
 * @param params Opcjonalne parametry żądania obejmujące kursor strony.
 * @param options Opcjonalne parametry wywołania przekazywane do klienta.
 * @returns Wynik pomyślny ze znormalizowaną stroną wykazu promptów albo wynik błędu transportu.
 */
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

/**
 * Przechodzi wszystkie strony wykazu promptów i zwraca połączony wykaz promptów serwera. Powtórzenie
 * kursora albo przekroczenie limitu liczby stron jest traktowane jako brak zakończenia paginacji i
 * zwraca błąd transportu.
 *
 * @param client Klient połączenia, przez który wysyłane są żądania.
 * @param options Opcjonalne parametry wywołania przekazywane do klienta.
 * @returns Wynik pomyślny z połączonym wykazem promptów albo wynik błędu transportu.
 */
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

/**
 * Pobiera treść promptu z podstawionymi argumentami (metoda `prompts/get`) i normalizuje odpowiedź.
 *
 * @param client Klient połączenia, przez który wysyłane jest żądanie.
 * @param name Nazwa promptu, którego treść jest pobierana.
 * @param args Opcjonalne argumenty promptu podstawiane podczas pobierania treści.
 * @param options Opcjonalne parametry wywołania przekazywane do klienta.
 * @returns Wynik pomyślny ze znormalizowaną treścią promptu albo wynik błędu transportu.
 */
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

/**
 * Rejestruje odbiór powiadomienia o zmianie wykazu promptów i wywołuje podaną procedurę przy jego
 * nadejściu.
 *
 * @param client Klient połączenia, w którym rejestrowany jest odbiór powiadomienia.
 * @param handler Procedura wywoływana przy nadejściu powiadomienia o zmianie wykazu promptów.
 * @returns Funkcja wyrejestrowująca odbiór powiadomienia po jej wywołaniu.
 */
function onPromptsListChanged(client: McpClient, handler: () => void): () => void {
  return client.onNotification("notifications/prompts/list_changed", () => handler());
}

/**
 * Polecenie poprzedzone ukośnikiem powstałe z promptu serwera, które integrator wpina do rejestru
 * poleceń: nazwa, opis, podpowiedź argumentów, lista argumentów oraz procedura pobrania treści promptu.
 */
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

/**
 * Mapuje pojedynczy prompt serwera na polecenie poprzedzone ukośnikiem o nazwie złożonej z przedrostka
 * połączenia, nazwy serwera oraz nazwy promptu.
 *
 * @param server Nazwa serwera, z którego pochodzi prompt.
 * @param prompt Opis promptu serwera mapowanego na polecenie.
 * @param client Klient połączenia używany przez procedurę pobrania treści promptu.
 * @returns Polecenie powstałe z promptu serwera.
 */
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

/**
 * Mapuje wykaz promptów serwera na listę poleceń poprzedzonych ukośnikiem.
 *
 * @param server Nazwa serwera, z którego pochodzą prompty.
 * @param prompts Wykaz promptów serwera mapowanych na polecenia.
 * @param client Klient połączenia używany przez procedury pobrania treści promptów.
 * @returns Lista poleceń powstałych z promptów serwera.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
