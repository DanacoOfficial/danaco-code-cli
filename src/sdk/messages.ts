// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zasobu wiadomości. Odpowiada za trzy operacje potoku: utworzenie wiadomości, zliczenie
// tokenów i strumień zdarzeń. Składa treść drutu w stałej kolejności, przenosi flagi beta do
// nagłówka, wylicza limit czasu dla żądania niestrumieniowego i opakowuje zdarzenia strumienia
// w kopertę z jednym identyfikatorem żądania.

import { DanacoError, newId } from "../shared/index.ts";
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
import { mergeBetas, upstreamModelFor } from "./gateway.ts";

// --- Opcje wywołania i stałe zasobu ---
/** Opcje jednego wywołania zasobu: limit czasu, ponowienia, sygnał i metadane sesji. */
interface CallOptions {
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
  requestId?: string;
  parentSession?: string;
  headers?: Record<string, string | null>;
  modelOutputLimit?: number;
}

/** Ścieżka tworzenia wiadomości. */
const MESSAGES_PATH = "/v1/messages";

/** Ścieżka zliczania tokenów. */
const COUNT_TOKENS_PATH = "/v1/messages/count_tokens";

/** Modele, dla których tryb myślenia `enabled` jest przestarzały (ostrzeżenie w dzienniku). */
const ADAPTIVE_THINKING_MODELS: ReadonlySet<string> = new Set(["claude-mythos-preview", "claude-opus-4-6"]);

/** Komunikat błędu, gdy żądanie niestrumieniowe mogłoby trwać dłużej niż limit. */
const STREAMING_REQUIRED_MESSAGE =
  "Streaming is required for operations that may take longer than 10 minutes.";

// --- Limit czasu żądania niestrumieniowego ---
/**
 * Wylicza limit czasu dla żądania bez strumienia: gdy przewidywany czas generowania
 * (max_tokens w tempie tokenów na godzinę z ustawień) przekracza limit domyślny albo max_tokens
 * przekracza limit modelu, zgłasza błąd z dosłownym komunikatem; inaczej zwraca limit domyślny.
 */
function calculateNonstreamingTimeoutMs(maxTokens: number, keys: SectorKeys, modelOutputLimit?: number): number {
  const defaultMs = keys.requestTimeoutSeconds * 1000;
  const expectedMs = (3600000 * maxTokens) / keys.nonstreamingTokensPerHour;
  if (expectedMs > defaultMs || (modelOutputLimit !== undefined && maxTokens > modelOutputLimit))
    throw new DanacoError("STREAMING_REQUIRED", STREAMING_REQUIRED_MESSAGE);
  return defaultMs;
}

// --- Zasób wiadomości ---
/** Strumień zdarzeń opakowanych wraz z dostępem do finalnej wiadomości po zakończeniu. */
interface MessageStreamResult extends AsyncIterable<EnvelopedEvent> {
  finalMessage(): Promise<Message>;
  requestId: string;
}

/**
 * Pole `output_format` jest wycofane, ale nadal przyjmowane: pierwowzór przenosi je do
 * `output_config.format` i odrzuca żądanie, w którym podano oba pola naraz.
 */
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

/**
 * Zasób wiadomości nad transportem. Treść drutu zawsze powstaje z kanonicznej serializacji, a
 * flagi beta z parametrów i ustawień trafiają do nagłówka bez duplikatów.
 */
class Messages {
  readonly #transport: Transport;
  readonly #keys: SectorKeys;
  readonly #logger: Logger;
  constructor(transport: Transport, keys: SectorKeys, logger: Logger = noopLogger) {
    this.#transport = transport;
    this.#keys = keys;
    this.#logger = logger;
  }

  /**
   * Tworzy wiadomość bez strumienia. Limit czasu: jawny z opcji, inaczej wyliczony z max_tokens.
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

  /** Zlicza tokeny żądania; bez wyliczania limitu czasu, z tymi samymi nagłówkami co tworzenie. */
  async countTokens(params: Omit<MessageCreateParams, "max_tokens" | "stream"> & { max_tokens?: number }, options: CallOptions = {}): Promise<unknown> {
    const body = { ...params, max_tokens: params.max_tokens ?? 0 } as MessageCreateParams;
    const request = this.#requestFor(body, options, options.timeoutMs ?? this.#keys.requestTimeoutSeconds * 1000, COUNT_TOKENS_PATH);
    const { data } = await this.#transport.request(request);
    return data;
  }

  /**
   * Otwiera strumień zdarzeń z jednym żądaniem: iteracja i `finalMessage()` dzielą to samo
   * połączenie (bez iteracji `finalMessage()` samo zużywa strumień). Każde zdarzenie jest w
   * kopercie z jednym identyfikatorem żądania i numerem próby; nieznane typy są pomijane, a
   * zdarzenie błędu kończy strumień błędem API.
   */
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

  /** Składa opcje żądania transportu dla treści wiadomości i podanej ścieżki. */
  #requestFor(params: MessageCreateParams, options: CallOptions, timeoutMs: number, path: string): RequestOptions {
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

  /** Ostrzega o przestarzałym `thinking.type = "enabled"` dla modeli z listy. */
  #warnDeprecatedThinking(params: MessageCreateParams): void {
    const upstream = upstreamModelFor(params.model, this.#keys);
    if (ADAPTIVE_THINKING_MODELS.has(upstream) && params.thinking?.type === "enabled")
      this.#logger.warn(
        `Using ${params.model} with 'thinking.type=enabled' is deprecated. Use 'thinking.type=adaptive' instead.`,
      );
  }
}

export type { CallOptions, MessageStreamResult };
export { Messages, calculateNonstreamingTimeoutMs, normalizeOutputFormat, MESSAGES_PATH, COUNT_TOKENS_PATH, STREAMING_REQUIRED_MESSAGE, ADAPTIVE_THINKING_MODELS };
