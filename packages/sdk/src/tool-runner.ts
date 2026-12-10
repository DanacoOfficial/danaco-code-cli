// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/tool-runner.ts
// Responsibility:   Pętla narzędzi SDK: wysyła wiadomość z definicjami narzędzi, wykonuje wywołania narzędzi z funkcją `run`, dokłada wyniki do rozmowy i powtarza do odpowiedzi bez wywołań albo do limitu iteracji.
// Dependencies:     moduły messages, types.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { CallOptions } from "./messages.ts";
import type { ContentBlock, ContentBlockParam, ImageBlockParam, Message, MessageCreateParams, MessageParam, TextBlockParam, ToolDefinition, ToolResultBlockParam, ToolUseBlock } from "./types.ts";

/** Wynik funkcji narzędzia: tekst albo bloki tekstu i obrazu przekazywane modelowi jako wynik wywołania. */
type ToolRunOutput = string | Array<TextBlockParam | ImageBlockParam>;

/** Kontekst wywołania narzędzia: sygnał przerwania pętli i blok wywołania z odpowiedzi modelu. */
interface ToolRunContext {
  signal?: AbortSignal;
  call: ToolUseBlock;
}

/** Narzędzie wykonywane przez pętlę: definicja przekazywana modelowi oraz funkcja `run` wykonująca wywołanie. */
interface RunnableTool<I extends Record<string, unknown> = Record<string, unknown>> extends ToolDefinition {
  run(input: I, context: ToolRunContext): ToolRunOutput | Promise<ToolRunOutput>;
}

/** Parametry pętli: parametry wiadomości z narzędziami wykonywanymi albo samymi definicjami oraz limit iteracji. */
interface ToolRunnerParams extends Omit<MessageCreateParams, "tools" | "stream"> {
  tools: Array<RunnableTool | ToolDefinition>;
  /** Największa liczba żądań do modelu; domyślnie 10. */
  max_iterations?: number;
}

/** Zasób tworzenia wiadomości używany przez pętlę; testy podstawiają własną implementację. */
interface MessageCreator {
  create(params: MessageCreateParams, options?: CallOptions): Promise<Message>;
}

/** Domyślny limit żądań do modelu w jednej pętli. */
const DEFAULT_MAX_ITERATIONS = 10;

/** Tworzy narzędzie wykonywane z definicją typowaną parametrem wejścia. */
function defineTool<I extends Record<string, unknown>>(tool: RunnableTool<I>): RunnableTool<I> {
  return tool;
}

function isRunnable(tool: RunnableTool | ToolDefinition): tool is RunnableTool {
  return typeof (tool as Partial<RunnableTool>).run === "function";
}

/** Usuwa funkcję `run`, aby na drut trafiła wyłącznie definicja narzędzia. */
function definitionOf(tool: RunnableTool | ToolDefinition): ToolDefinition {
  const { name, description, input_schema, cache_control } = tool;
  return { name, input_schema, ...(description === undefined ? {} : { description }), ...(cache_control === undefined ? {} : { cache_control }) };
}

/** Zwraca nazwy pól wymaganych przez schemat, których brakuje w danych wejściowych wywołania. */
function missingRequired(schema: Record<string, unknown>, input: Record<string, unknown>): string[] {
  const required = Array.isArray(schema["required"]) ? schema["required"].filter((name): name is string => typeof name === "string") : [];
  return required.filter((name) => !(name in input));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Wykonuje jedno wywołanie; błąd narzędzia, brak narzędzia i brak pola wymaganego stają się wynikiem z `is_error`. */
async function runCall(call: ToolUseBlock, tools: ReadonlyMap<string, RunnableTool>, signal: AbortSignal | undefined): Promise<ToolResultBlockParam> {
  const tool = tools.get(call.name);
  if (tool === undefined) return { type: "tool_result", tool_use_id: call.id, content: `No runner for tool ${call.name}.`, is_error: true };
  const missing = missingRequired(tool.input_schema, call.input);
  if (missing.length > 0) return { type: "tool_result", tool_use_id: call.id, content: `Missing required input: ${missing.join(", ")}.`, is_error: true };
  try {
    const content = await tool.run(call.input, signal === undefined ? { call } : { signal, call });
    return { type: "tool_result", tool_use_id: call.id, content };
  } catch (error) {
    return { type: "tool_result", tool_use_id: call.id, content: errorText(error), is_error: true };
  }
}

/** Zamienia blok odpowiedzi modelu na blok parametrów wiadomości; cytowania bloku tekstu nie wracają na drut. */
function blockParam(block: ContentBlock): ContentBlockParam {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "tool_use":
      return { type: "tool_use", id: block.id, name: block.name, input: block.input };
    case "thinking":
      return { type: "thinking", thinking: block.thinking, signature: block.signature };
    case "redacted_thinking":
      return { type: "redacted_thinking", data: block.data };
  }
}

/** Zamienia odpowiedź modelu na wiadomość asystenta w historii rozmowy. */
function assistantTurn(message: Message): MessageParam {
  return { role: "assistant", content: message.content.map(blockParam) };
}

/**
 * Pętla narzędzi: iteracja zwraca kolejne odpowiedzi modelu, `runToCompletion()` zwraca ostatnią.
 * Wywołania jednej odpowiedzi biegną równolegle; ich wyniki trafiają do jednej wiadomości użytkownika.
 */
class ToolRunner implements AsyncIterable<Message> {
  readonly #creator: MessageCreator;
  readonly #params: ToolRunnerParams;
  readonly #options: CallOptions;
  readonly #tools: ReadonlyMap<string, RunnableTool>;
  readonly #history: MessageParam[];
  #iterations = 0;
  #last: Message | undefined;
  #started = false;

  constructor(creator: MessageCreator, params: ToolRunnerParams, options: CallOptions = {}) {
    this.#creator = creator;
    this.#params = params;
    this.#options = options;
    this.#tools = new Map(params.tools.filter(isRunnable).map((tool) => [tool.name, tool]));
    this.#history = [...params.messages];
  }

  /** Historia rozmowy z odpowiedziami modelu i wynikami narzędzi. */
  get messages(): readonly MessageParam[] {
    return this.#history;
  }

  /** Liczba wykonanych żądań do modelu. */
  get iterations(): number {
    return this.#iterations;
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Message> {
    if (this.#started) throw new Error("The tool runner can be iterated only once.");
    this.#started = true;
    const limit = this.#params.max_iterations ?? DEFAULT_MAX_ITERATIONS;
    const { tools, max_iterations: _limit, ...request } = this.#params;
    const definitions = tools.map(definitionOf);
    while (this.#iterations < limit) {
      this.#options.signal?.throwIfAborted();
      const message = await this.#creator.create({ ...request, tools: definitions, messages: [...this.#history] }, this.#options);
      this.#iterations += 1;
      this.#last = message;
      this.#history.push(assistantTurn(message));
      yield message;
      const calls = message.content.filter((block): block is ToolUseBlock => block.type === "tool_use");
      if (message.stop_reason !== "tool_use" || calls.length === 0) return;
      const results = await Promise.all(calls.map((call) => runCall(call, this.#tools, this.#options.signal)));
      this.#history.push({ role: "user", content: results });
    }
  }

  /** Przechodzi pętlę do końca i zwraca ostatnią odpowiedź modelu. */
  async runToCompletion(): Promise<Message> {
    for await (const _message of this) void _message;
    if (this.#last === undefined) throw new Error("The tool runner made no request; max_iterations must be at least 1.");
    return this.#last;
  }
}

/** Tworzy pętlę narzędzi nad zasobem wiadomości. */
function toolRunner(creator: MessageCreator, params: ToolRunnerParams, options?: CallOptions): ToolRunner {
  return new ToolRunner(creator, params, options);
}

export { DEFAULT_MAX_ITERATIONS, ToolRunner, defineTool, definitionOf, missingRequired, toolRunner };
export type { MessageCreator, RunnableTool, ToolRunContext, ToolRunOutput, ToolRunnerParams };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
