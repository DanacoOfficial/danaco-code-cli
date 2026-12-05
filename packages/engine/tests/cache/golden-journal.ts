// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/golden-journal.ts
// Responsibility:   Dane wzorcowe testów panelu cache: dziennik sesji ze zdarzeniami `usage.settled` i `cache.*` w kształcie kontraktu dziennika oraz żądanie z blokiem instrukcji projektu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { MAIN_LANE, createPromptCacheLedger } from "@danaco-code-cli/engine/cache/prompt-cache-ledger.ts";
import type { EnvelopedEvent } from "@danaco-code-cli/engine/core/event.ts";
import type { MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";

const keys = resolveCacheKeys({});

function journalEvent(seq: number, type: string, payload: unknown, wallTs = 1000 * seq): EnvelopedEvent {
  return { seq, logicalTs: wallTs, wallTs, sessionId: "s-1", type, payload };
}

function settled(requestId: string, outcome: string, summary: unknown, attribution?: unknown): Record<string, unknown> {
  return {
    requestId,
    lane: MAIN_LANE,
    querySource: "repl_main_thread",
    usage: {},
    outcome,
    ...(attribution === undefined ? {} : { attribution }),
    summary,
    markers: [{ where: "messages", index: 0, ttl: "5m" }],
    tail: { reason: "none", unexcusedTokens: 0 },
    planner: "prototype",
  };
}

/** Księga pierwowzoru daje podsumowania: zimny start, a potem chybienie po zmianie promptu systemowego. */
function goldenJournal(): EnvelopedEvent[] {
  const ledger = createPromptCacheLedger(keys);
  const cold = ledger.record(MAIN_LANE, { at: 1000, ttl: "5m", inputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 3000 });
  const first = ledger.summary(MAIN_LANE, 2000);
  ledger.attribute(MAIN_LANE, { causes: ["system_prompt_changed"], systemCharDelta: 120 });
  const miss = ledger.record(MAIN_LANE, { at: 5000, ttl: "5m", inputTokens: 40, cacheReadTokens: 200, cacheCreationTokens: 2900 });
  const second = ledger.summary(MAIN_LANE, 6000);
  return [
    journalEvent(1, "cache.planned", { querySource: "repl_main_thread", systemTtl: "1h", messagesTtl: "5m", reason: "subscriber", subscriber: true, usingOverage: false, betas: [], evictOnComplete: false }),
    journalEvent(2, "usage.settled", { requestId: "req-1", usage: { input_tokens: 40, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 3000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 3000 } } }),
    journalEvent(3, "cache.settled", settled("req-1", cold.outcome, first)),
    journalEvent(4, "usage.settled", { requestId: "req-2", usage: { input_tokens: 40, output_tokens: 5, cache_read_input_tokens: 200, cache_creation_input_tokens: 2900 } }),
    journalEvent(5, "cache.settled", settled("req-2", miss.outcome, second, { causes: ["system_prompt_changed"], systemCharDelta: 120 })),
    journalEvent(6, "cache.settled", { ...settled("req-x", "hit", first), lane: "agent:1" }),
    journalEvent(7, "cache.degraded", { requestId: "req-2", action: "retry:beta-rejected:prompt_caching_scope", state: { apiSystemDemoted: false, apiSystemUnsupported: false, scopeRefused: true } }),
    journalEvent(8, "cache.coverage", { verdict: { kind: "counted", consecutive: 1 } }),
  ];
}

/** Żądanie w kształcie drutu: narzędzia bez znacznika, blok statyczny global 1h, wiadomość 5m bez pola ttl i instrukcje projektu. */
function goldenRequest(project: string, extra: MessageCreateParams["messages"] = []): MessageCreateParams {
  return {
    model: "m",
    max_tokens: 100,
    tools: [
      { name: "Read", input_schema: { type: "object" } },
      { name: "Bash", input_schema: { type: "object" } },
    ],
    system: [
      { type: "text", text: "base prompt ".repeat(400), cache_control: { type: "ephemeral", ttl: "1h", scope: "global" } },
      { type: "text", text: "Project instructions:\n\n" + project },
    ],
    messages: [{ role: "user", content: [{ type: "text", text: "pierwsza", cache_control: { type: "ephemeral" } }] }, ...extra],
  };
}

export { goldenJournal, goldenRequest, journalEvent };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
