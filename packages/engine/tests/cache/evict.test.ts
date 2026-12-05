// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/evict.test.ts
// Responsibility:   Testy wariantu evict_on_complete: znacznik żądania i beta, wyłączenie po odrzuceniu 400 oraz jedno ponowienie strumienia bez znacznika, także gdy wywołujący czyta wyłącznie `finalMessage()`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { EVICT_BETA, EvictOnComplete, sendWithEvict } from "@danaco-code-cli/engine/cache/evict.ts";
import { ApiError } from "@danaco-code-cli/sdk/errors.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { Message, MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";

const PARAMS: MessageCreateParams = { model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }], betas: ["other-beta"] };

function rejection(message: string): ApiError {
  return new ApiError(400, { type: "error", error: { type: "invalid_request_error", message } }, undefined, false);
}

/** Strumień z gotową wiadomością albo z błędem zgłaszanym przy pierwszym odczycie. */
function fakeStream(id: string, failure?: Error): MessageStreamResult {
  const message = { id } as unknown as Message;
  return {
    requestId: id,
    [Symbol.asyncIterator]: async function* () {
      if (failure !== undefined) throw failure;
    },
    finalMessage: async () => {
      if (failure !== undefined) throw failure;
      return message;
    },
  } as MessageStreamResult;
}

test("evict: an active variant adds the request marker with the messages ttl and the beta only when caching is on", () => {
  const evict = new EvictOnComplete(true);
  const marked = evict.apply(PARAMS, "1h", true);
  expect(marked.cache_control).toEqual({ type: "ephemeral", ttl: "1h", evict_on_complete: true });
  expect(marked.betas).toEqual(["other-beta", EVICT_BETA]);
  expect(evict.apply(PARAMS, "1h", false)).toBe(PARAMS);
  expect(new EvictOnComplete(false).apply(PARAMS, "5m", true)).toBe(PARAMS);
});

test("evict: a 400 naming evict_on_complete and the beta retries once without the marker and disables the variant", async () => {
  const evict = new EvictOnComplete(true);
  const sent: MessageCreateParams[] = [];
  const failure = rejection("cache_control.evict_on_complete: requires the prompt-caching-evict-2026-05-12 beta");
  const open = (params: MessageCreateParams): MessageStreamResult => {
    sent.push(params);
    return fakeStream("req-" + String(sent.length), sent.length === 1 ? failure : undefined);
  };
  const stream = sendWithEvict(evict, evict.apply(PARAMS, "5m", true), open);
  expect((await stream.finalMessage()).id).toBe("req-2");
  expect(stream.requestId).toBe("req-2");
  expect(sent[1]!.cache_control).toBeUndefined();
  expect(sent[1]!.betas).toEqual(["other-beta"]);
  expect(evict.active).toBe(false);
  expect(evict.apply(PARAMS, "5m", true)).toBe(PARAMS);
});

test("evict: other errors and requests without the marker pass through unchanged", async () => {
  const evict = new EvictOnComplete(true);
  const other = rejection("messages.0.content.0.cache_control: Extra inputs are not permitted");
  const failing = sendWithEvict(evict, evict.apply(PARAMS, "5m", true), () => fakeStream("req-1", other));
  await expect(failing.finalMessage()).rejects.toBe(other);
  expect(evict.active).toBe(true);
  const plain = fakeStream("req-plain");
  expect(sendWithEvict(evict, PARAMS, () => plain)).toBe(plain);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
