// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/messages.ts
// Responsibility:   moduł udostępnia zasób wiadomości nad transportem, obejmujący utworzenie wiadomości, zliczenie tokenów żądania oraz strumień zdarzeń. Treść żądania jest składana w stałej, kanonicznej kolejności, flagi beta są umieszczane w nagłówku, a zdarzenia strumienia otrzymują kopertę z jednym identyfikatorem żądania. Limit czasu żądania niestrumieniowego jest wyliczany na podstawie zadeklarowanej liczby tokenów.
// Dependencies:     moduł korzysta z sektora współdzielonego, typów oraz serializacji drutu, transportu, dziennika, parsera zdarzeń SSE, akumulatora wiadomości, koperty zdarzeń, hierarchii błędów, modułu gateway oraz kontraktu uwierzytelnienia.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError, newId } from "@danaco-code-cli/shared/index.ts";
import type { SectorKeys } from "./keys.ts";
import type { Message, MessageCreateParams } from "./types.ts";
import { serializeBody } from "./wire.ts";
import type { Transport, RequestOptions } from "./transport.ts";
import type { Logger } from "./log.ts";
import { noopLogger } from "./log.ts";
import { iterateSse } from "./sse.ts";
import { isStreamEventType } from "./stream-events.ts";
import type { StreamEvent } from "./stream-events.ts";
import { MessageAccumulator } from "./message-accumulator.ts";
import { envelope } from "./envelope.ts";
import type { EnvelopedEvent } from "./envelope.ts";
import { ApiError } from "./errors.ts";
import { mergeBetas, resolveWireModel, upstreamModelFor } from "./gateway.ts";
import { ensureSanctionedIdentity, forbiddenFieldFor } from "./auth-contract.ts";
import { ToolRunner } from "./tool-runner.ts";
import type { ToolRunnerParams } from "./tool-runner.ts";
import type { AuthPathKind } from "./auth-contract.ts";

/** To opcje jednego wywołania zasobu: limit czasu, ponowienia, sygnał i metadane sesji. */
interface CallOptions {
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
  requestId?: string;
  parentSession?: string;
  headers?: Record<string, string | null>;
  modelOutputLimit?: number;
}

/** To ścieżka tworzenia wiadomości. */
const MESSAGES_PATH = "/v1/messages";

/** To ścieżka zliczania tokenów. */
const COUNT_TOKENS_PATH = "/v1/messages/count_tokens";

/** Modele, dla których tryb myślenia `enabled` jest przestarzały (ostrzeżenie w dzienniku). */
const ADAPTIVE_THINKING_MODELS: ReadonlySet<string> = new Set(["claude-mythos-preview", "claude-opus-4-6"]);

/** Komunikat błędu, gdy żądanie niestrumieniowe mogłoby trwać dłużej niż limit. */
const STREAMING_REQUIRED_MESSAGE =
  "Streaming is required for operations that may take longer than 10 minutes.";

/** Limit czasu żądania bez strumienia; przy zbyt długim generowaniu zgłasza STREAMING_REQUIRED. */
function calculateNonstreamingTimeoutMs(maxTokens: number, keys: SectorKeys, modelOutputLimit?: number): number {
  const defaultMs = keys.requestTimeoutSeconds * 1000;
  const expectedMs = (3600000 * maxTokens) / keys.nonstreamingTokensPerHour;
  if (expectedMs > defaultMs || (modelOutputLimit !== undefined && maxTokens > modelOutputLimit))
    throw new DanacoError("STREAMING_REQUIRED", STREAMING_REQUIRED_MESSAGE);
  return defaultMs;
}

/** To wynik zliczenia tokenów żądania: liczba tokenów wejścia dla wskazanego modelu. */
interface TokenCount {
  input_tokens: number;
}

/** To strumień zdarzeń opakowanych wraz z dostępem do finalnej wiadomości po zakończeniu. */
interface MessageStreamResult extends AsyncIterable<EnvelopedEvent> {
  finalMessage(): Promise<Message>;
  requestId: string;
}

/** Przenosi wycofane `output_format` do `output_config.format`; oba naraz to błąd. */
function normalizeOutputFormat(params: MessageCreateParams): MessageCreateParams {
  if (params.output_format === undefined) return params;
  if (params.output_config?.format !== undefined)
    throw new DanacoError(
      "OUTPUT_FORMAT_CONFLICT",
      "Both output_format and output_config.format were provided. Please use only output_config.format (output_format is deprecated).",
    );
  const { output_format: format, ...rest } = params;
  return { ...rest, output_config: { ...(params.output_config ?? {}), format } };
}

/** To tor klienta i przełącznik wstrzykiwania tożsamości. */
interface IdentityGate {
  pathKind: AuthPathKind | undefined;
  identityGateEnabled: boolean;
}

/** Odrzuca pola zakazane pod wersją ścisłą API dosłownym błędem walidacji. */
function assertVersionContract(params: MessageCreateParams, apiVersion: string): void {
  const field = forbiddenFieldFor(apiVersion, params as unknown as Record<string, unknown>);
  if (field !== undefined)
    throw new DanacoError("FORBIDDEN_FIELD", `${field}: this field is not supported with anthropic-version ${apiVersion}`);
}

/** To zasób wiadomości nad transportem; treść drutu z kanonicznej serializacji, bety w nagłówku. */
class Messages {
  readonly #transport: Transport;
  readonly #keys: SectorKeys;
  readonly #logger: Logger;
  readonly #gate: IdentityGate;
  constructor(transport: Transport, keys: SectorKeys, logger: Logger = noopLogger, gate: Partial<IdentityGate> = {}) {
    this.#transport = transport;
    this.#keys = keys;
    this.#logger = logger;
    this.#gate = { pathKind: gate.pathKind, identityGateEnabled: gate.identityGateEnabled ?? false };
  }

  /**
   * Tworzy wiadomość bez strumienia. Limit czasu pochodzi z opcji, a gdy jej brak, jest wyliczany z max_tokens.
   * Ostrzega w dzienniku o przestarzałym trybie myślenia dla wskazanych modeli.
   */
  async create(raw: MessageCreateParams, options: CallOptions = {}): Promise<Message> {
    const params = normalizeOutputFormat(raw);
    this.#warnDeprecatedThinking(params);
    const timeoutMs = options.timeoutMs ?? calculateNonstreamingTimeoutMs(params.max_tokens, this.#keys, options.modelOutputLimit);
    const { data } = await this.#transport.request(this.#requestFor({ ...params, stream: false }, options, timeoutMs, MESSAGES_PATH));
    const message = data as Omit<Message, "model_upstream">;
    return { ...message, model_upstream: upstreamModelFor(message.model, this.#keys) };
  }

  /**
   * Zlicza tokeny żądania; bez wyliczania limitu czasu, z tymi samymi nagłówkami co tworzenie.
   */
  async countTokens(params: Omit<MessageCreateParams, "max_tokens" | "stream"> & { max_tokens?: number }, options: CallOptions = {}): Promise<TokenCount> {
    const body = { ...params, max_tokens: params.max_tokens ?? 0 } as MessageCreateParams;
    const request = this.#requestFor(body, options, options.timeoutMs ?? this.#keys.requestTimeoutSeconds * 1000, COUNT_TOKENS_PATH);
    const { data } = await this.#transport.request(request);
    const count = (data as Partial<TokenCount> | null)?.input_tokens;
    if (typeof count !== "number") throw new DanacoError("COUNT_TOKENS_RESPONSE", "The token count response has no input_tokens number.");
    return { input_tokens: count };
  }

  /**
   * Tworzy pętlę narzędzi nad tym zasobem: wywołania narzędzi z funkcją `run` są wykonywane, a wyniki wracają
   * do modelu do odpowiedzi bez wywołań albo do limitu `max_iterations`.
   */
  toolRunner(params: ToolRunnerParams, options: CallOptions = {}): ToolRunner {
    return new ToolRunner(this, params, options);
  }

  /** Otwiera strumień zdarzeń w kopertach z jednym identyfikatorem żądania; `finalMessage()` dzieli połączenie. */
  stream(raw: MessageCreateParams, options: CallOptions = {}): MessageStreamResult {
    const params = normalizeOutputFormat(raw);
    this.#warnDeprecatedThinking(params);
    const requestId = options.requestId ?? newId("req-");
    const keys = this.#keys;
    const transport = this.#transport;
    const request = this.#requestFor({ ...params, stream: true }, { ...options, requestId }, options.timeoutMs ?? keys.requestTimeoutSeconds * 1000, MESSAGES_PATH);
    request.stream = true;
    if (options.maxRetries === undefined) request.maxRetries = keys.streamRetries;
    const accumulator = new MessageAccumulator((model) => upstreamModelFor(model, keys));
    let settle: { resolve: () => void; reject: (error: unknown) => void } = { resolve() {}, reject() {} };
    const done = new Promise<void>((resolve, reject) => {
      settle = { resolve, reject };
    });
    done.catch(() => {});
    let consuming = false;
    const source = (async function* (): AsyncGenerator<EnvelopedEvent> {
      try {
        const result = await transport.makeRequest(request, null, undefined);
        const body = result.response.body;
        if (!body) throw new DanacoError("STREAM_NO_BODY", "Attempted to iterate over a response with no body");
        const context = { requestId, model: params.model, modelUpstream: upstreamModelFor(params.model, keys), attempt: result.attempt };
        for await (const sse of iterateSse(body, options.signal)) {
          if (sse.event === "ping") continue;
          if (sse.event === "error") {
            let parsed: unknown = sse.data;
            try {
              parsed = JSON.parse(sse.data);
            } catch {}
            throw new ApiError(null, parsed, result.response.headers, false);
          }
          if (!isStreamEventType(sse.event)) continue;
          const event = JSON.parse(sse.data) as StreamEvent;
          accumulator.push(event);
          yield envelope(context, event);
        }
        settle.resolve();
      } catch (error) {
        settle.reject(error);
        throw error;
      }
    })();
    const finalMessage = async (): Promise<Message> => {
      if (!consuming) {
        consuming = true;
        for await (const _event of source) void _event;
      }
      await done;
      return accumulator.finalMessage();
    };
    return {
      requestId,
      [Symbol.asyncIterator]: () => {
        consuming = true;
        return source;
      },
      finalMessage,
    };
  }

  #requestFor(input: MessageCreateParams, options: CallOptions, timeoutMs: number, path: string): RequestOptions {
    assertVersionContract(input, this.#keys.apiVersion);
    const params = { ...this.withIdentity(input), model: resolveWireModel(input.model, this.#keys, this.#transport.viaGateway) };
    const request: RequestOptions = {
      method: "post",
      path,
      body: serializeBody(params),
      betas: mergeBetas(params.betas, this.#keys.apiBetas),
      timeoutMs,
    };
    if (options.maxRetries !== undefined) request.maxRetries = options.maxRetries;
    if (options.signal !== undefined) request.signal = options.signal;
    if (options.requestId !== undefined) request.requestId = options.requestId;
    if (options.parentSession !== undefined) request.parentSession = options.parentSession;
    if (options.headers !== undefined) request.headers = options.headers;
    return request;
  }

  /**
   * Na torze subskrypcyjnym wstawia literał tożsamości jako blok[0] `system` (bez mutacji wejścia);
   * wynik ma `system` wysyłany na drut, a ponowne wywołanie go nie zmienia.
   */
  withIdentity(params: MessageCreateParams): MessageCreateParams {
    if (!this.#gate.identityGateEnabled || this.#gate.pathKind !== "subscription") return params;
    return { ...params, system: ensureSanctionedIdentity(params.system, this.#keys.identityLiteral) };
  }

  /** Ostrzega o przestarzałym `thinking.type = "enabled"` dla modeli z listy. */
  #warnDeprecatedThinking(params: MessageCreateParams): void {
    const upstream = upstreamModelFor(params.model, this.#keys);
    if (ADAPTIVE_THINKING_MODELS.has(upstream) && params.thinking?.type === "enabled")
      this.#logger.warn(
        `Using ${params.model} with 'thinking.type=enabled' is deprecated. Use 'thinking.type=adaptive' instead.`,
      );
  }
}

export type { CallOptions, IdentityGate, MessageStreamResult, TokenCount };
export { Messages, assertVersionContract, calculateNonstreamingTimeoutMs, normalizeOutputFormat, MESSAGES_PATH, COUNT_TOKENS_PATH, STREAMING_REQUIRED_MESSAGE, ADAPTIVE_THINKING_MODELS };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
