// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Fasada sektora cache dla potoku sesji: plan z realnym kontekstem, degradacja znaczników i usage.

import type { MessageCreateParams } from "../sdk/types.ts";
import type { CachePort, PipelineContext, PlacementFacts } from "../engine/pipeline-ports.ts";
import type { CacheKeys } from "./keys.ts";
import type { PlannedRequest } from "./planner.ts";
import type { RequestHookResult } from "./request-hook.ts";
import { applyRequestPlan } from "./request-hook.ts";
import { cachingDisabledForModel } from "./ttl-policy.ts";
import { MarkerDegradation, classifyWireError } from "./wire-errors.ts";
import { mergeUsageFrame, normalizeUsage } from "./usage.ts";

/** Fakty rozmieszczenia z planu: wejście maszyny degradacji. */
function placementFactsOf(plan: PlannedRequest): PlacementFacts {
  const { markerIndices, lastMarkerIndex } = plan.placement;
  const apiSystem = new Set(plan.apiSystemIndices);
  return {
    systemMarkedBeforeLast: [...markerIndices].some((index) => index < lastMarkerIndex && apiSystem.has(index)),
    apiSystemTailMarked: lastMarkerIndex >= 0 && apiSystem.has(lastMarkerIndex),
    hasSecondMarker: markerIndices.size > 1,
  };
}

function createCachePort(keys: CacheKeys): CachePort {
  const degradation = new MarkerDegradation();

  const prepare = (params: MessageCreateParams, context: PipelineContext): RequestHookResult =>
    applyRequestPlan(params, keys, {
      querySource: context.querySource,
      ttl: {
        subscriber: context.subscriber,
        usingOverage: context.usingOverage,
        cachingDisabledForModel: cachingDisabledForModel(params.model, keys),
      },
      placement: {
        canMarkApiSystem: degradation.canMarkApiSystem(),
        requestLevelMarker: degradation.endMarkState !== "idle",
      },
    });

  return {
    prepare,
    onWireError(status, message, facts) {
      const kind = classifyWireError(status, message);
      if (kind === "prompt_too_long" || kind === "mid_conv_system") return undefined;
      return degradation.onError(status, message, facts);
    },
    onRetrySucceeded() {
      degradation.onRetrySucceeded();
    },
    placementFactsOf,
    normalizeUsage,
    mergeUsageFrame,
  };
}

export { createCachePort, placementFactsOf };
