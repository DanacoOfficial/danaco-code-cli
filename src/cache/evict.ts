// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wariant znacznika żądania z `evict_on_complete` (pierwowzór §1.2). Odrzucenie 400 dotyczące
// wariantu wyłącza go do końca sesji, a żądanie jest ponawiane raz bez znacznika i bety.

import { ApiError } from "../sdk/errors.ts";
import type { EnvelopedEvent } from "../sdk/envelope.ts";
import type { MessageStreamResult } from "../sdk/messages.ts";
import type { MessageCreateParams } from "../sdk/types.ts";
import type { Ttl } from "./keys.ts";

const EVICT_BETA = "prompt-caching-evict-2026-05-12";

type OpenStream = (params: MessageCreateParams) => MessageStreamResult;

function evictRejected(error: unknown): boolean {
  return error instanceof ApiError && error.status === 400 && error.message.includes("evict_on_complete") && error.message.includes("beta");
}

function withoutEvict(params: MessageCreateParams): MessageCreateParams {
  const { cache_control: _marker, betas, ...rest } = params;
  const kept = (betas ?? []).filter((beta) => beta !== EVICT_BETA);
  return kept.length > 0 ? { ...rest, betas: kept } : rest;
}

class EvictOnComplete {
  #active: boolean;

  constructor(enabled: boolean) {
    this.#active = enabled;
  }

  get active(): boolean {
    return this.#active;
  }

  apply(params: MessageCreateParams, ttl: Ttl | undefined, caching: boolean): MessageCreateParams {
    if (!this.#active || !caching) return params;
    const betas = [...new Set([...(params.betas ?? []), EVICT_BETA])];
    return { ...params, betas, cache_control: { type: "ephemeral", ...(ttl !== undefined && { ttl }), evict_on_complete: true } };
  }

  reject(error: unknown, params: MessageCreateParams): MessageCreateParams | undefined {
    if (!this.#active || !evictRejected(error)) return undefined;
    this.#active = false;
    return withoutEvict(params);
  }
}

/** Ponowienie następuje tylko po błędzie sprzed pierwszego zdarzenia strumienia (status HTTP). */
function streamWithRetry(params: MessageCreateParams, open: OpenStream, retry: (error: unknown) => MessageCreateParams | undefined): MessageStreamResult {
  let active = open(params);
  let consuming = false;
  const source = (async function* (): AsyncGenerator<EnvelopedEvent> {
    try {
      yield* active;
    } catch (error) {
      const next = retry(error);
      if (next === undefined) throw error;
      active = open(next);
      yield* active;
    }
  })();
  return {
    get requestId() {
      return active.requestId;
    },
    [Symbol.asyncIterator]: () => {
      consuming = true;
      return source;
    },
    async finalMessage() {
      if (!consuming) {
        consuming = true;
        for await (const _event of source) void _event;
      }
      return active.finalMessage();
    },
  };
}

function sendWithEvict(evict: EvictOnComplete, params: MessageCreateParams, open: OpenStream): MessageStreamResult {
  if (params.cache_control?.evict_on_complete !== true) return open(params);
  return streamWithRetry(params, open, (error) => evict.reject(error, params));
}

export { EVICT_BETA, EvictOnComplete, sendWithEvict };
export type { OpenStream };
