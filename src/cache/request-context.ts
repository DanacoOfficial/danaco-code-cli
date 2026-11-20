// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontekst żądania cache sesji Code CLI: nakłada plan cache z TTL wyznaczonym z danych sesji,
// dokłada wariant evict_on_complete i zapisuje decyzję zdarzeniem `cache.planned`.

import type { AppendOnlyJournal } from "../core/journal.ts";
import type { MessageStreamResult } from "../sdk/messages.ts";
import type { MessageCreateParams } from "../sdk/types.ts";
import { EvictOnComplete, sendWithEvict } from "./evict.ts";
import type { OpenStream } from "./evict.ts";
import { applyRequestPlan } from "./request-hook.ts";
import type { RequestHookOptions } from "./request-hook.ts";
import { resolveMessagesTtl } from "./ttl-policy.ts";
import { wireTtl } from "./system-blocks.ts";
import type { TtlContext } from "./ttl-policy.ts";
import { createTtlSource, isSubagent } from "./ttl-source.ts";
import type { TtlSourceOptions } from "./ttl-source.ts";
import type { PlannedRequest } from "./planner.ts";

interface JournalPort {
  journal: AppendOnlyJournal;
  sessionId: string;
}

interface CacheRequestOptions extends TtlSourceOptions {
  resumed: boolean;
  journal(): JournalPort;
  selectMarkers?: RequestHookOptions["selectMarkers"];
}

/** Wskazówka pętli: źródło `compact`, pominięcie zapisu przy kompaktacji i stan degradacji sesji. */
type PrepareHint = Pick<RequestHookOptions, "querySource" | "skipCacheWrite" | "canMarkApiSystem" | "scopeRefused">;

interface CacheRequestContext {
  prepare(params: MessageCreateParams, hint?: PrepareHint): MessageCreateParams;
  send(params: MessageCreateParams, open: OpenStream): MessageStreamResult;
}

/** Wariant evict obejmuje podagenta uruchomionego od nowa, jak w pierwowzorze (bez wznowienia). */
function evictEnabled(options: CacheRequestOptions): boolean {
  return options.keys.subagentEvict && isSubagent(options.env) && !options.resumed;
}

function plannedPayload(ttl: TtlContext, plan: PlannedRequest, params: MessageCreateParams): Record<string, unknown> {
  return {
    querySource: ttl.querySource,
    systemTtl: plan.systemTtl.ttl,
    messagesTtl: plan.messagesTtl ?? null,
    reason: plan.systemTtl.reason,
    subscriber: ttl.subscriber,
    usingOverage: ttl.usingOverage,
    betas: params.betas ?? [],
    evictOnComplete: params.cache_control?.evict_on_complete === true,
  };
}

function createCacheRequestContext(options: CacheRequestOptions): CacheRequestContext {
  const source = createTtlSource(options);
  const evict = new EvictOnComplete(evictEnabled(options));
  const record = (payload: Record<string, unknown>): void => {
    const { journal, sessionId } = options.journal();
    const now = Date.now();
    journal.append({ seq: journal.lastSeq + 1, logicalTs: now, wallTs: now, sessionId, type: "cache.planned", actor: "system", payload });
  };
  return {
    prepare: (params, hint = {}) => {
      const querySource = hint.querySource ?? source.querySource;
      const ttl: TtlContext = { ...source.context(params.model), querySource };
      const caching = ttl.cachingDisabledForModel !== true && !source.keys.simulateProxy;
      const hookOptions: RequestHookOptions & { requestLevelMarker: boolean } = {
        ...hint,
        querySource,
        ttl,
        requestLevelMarker: evict.active && caching,
        ...(options.selectMarkers !== undefined ? { selectMarkers: options.selectMarkers } : {}),
      };
      const { params: planned, plan } = applyRequestPlan(params, source.keys, hookOptions);
      const next = evict.apply(planned, wireTtl(resolveMessagesTtl(source.keys, plan.systemTtl.ttl, true)), caching);
      record(plannedPayload(ttl, plan, next));
      return next;
    },
    send: (params, open) => sendWithEvict(evict, params, open),
  };
}

export { createCacheRequestContext };
export type { CacheRequestContext, CacheRequestOptions, JournalPort, PrepareHint };
