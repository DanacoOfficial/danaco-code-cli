// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Allocator składa segmentację, hash prefiksu, dobór znaczników i TTL w jeden plan cache
// wraz z uzasadnieniem każdej decyzji.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { DanacoError } from "../shared/index.ts";
import { classifyKind, orderedBySegment } from "./segments.ts";
import { blockHash, createHasher, prefixChain } from "./prefix.ts";
import { segmentStability, selectBreakpoints } from "./breakpoints.ts";
import { chooseTtl } from "./ttl.ts";
import { createCostModel } from "./cost-model.ts";
import type { Block, BlockInput } from "./block.ts";
import type { Estimator } from "./estimator.ts";
import type { Forecast } from "./forecast.ts";
import type { CacheKeys, PolicyMode, Ttl } from "./keys.ts";

interface Breakpoint {
  index: number;
  blockId: string;
  ttl: Ttl;
}

interface CachePlan {
  breakpoints: Breakpoint[];
  prefixHash: string;
  totalTokens: number;
  expectedGain: number;
  reasons: string[];
}

interface AllocatorInput {
  blocks: readonly BlockInput[];
  pins?: readonly string[];
  policy?: PolicyMode;
}

interface Allocator {
  prepare(input: readonly BlockInput[]): Block[];
  plan(input: AllocatorInput): Result<CachePlan, DanacoError>;
}

/** Limity znaczników: oszczędny dwa, zbalansowany trzy, agresywny pełny limit. */
function limitForPolicy(mode: PolicyMode, max: number): number {
  if (mode === "economical") return Math.min(max, 2);
  if (mode === "aggressive") return max;
  return Math.min(max, 3);
}

/** Zły porządek segmentów kończy się błędem cache.segment-order. */
function createAllocator(keys: CacheKeys, estimator: Estimator, forecast: Forecast): Allocator {
  const hasher = createHasher(keys.hash);
  const cost = createCostModel({ read: keys.readMultiplier, write5m: keys.write5mMultiplier, write1h: keys.write1hMultiplier });
  const stability = segmentStability(keys.stability);
  const prepare = (input: readonly BlockInput[]): Block[] =>
    input.map((item) => ({
      id: item.id,
      kind: item.kind,
      text: item.text,
      tokens: estimator.estimate(item.text),
      hash: blockHash(hasher, item.kind, item.text),
      segment: classifyKind(item.kind, item.age ?? 0, { t1MinAgeTurns: keys.t1MinAgeTurns }),
      pinned: item.pinned === true,
      age: item.age ?? 0,
    }));
  return {
    prepare,
    plan(input) {
      const blocks = prepare(input.blocks);
      if (!orderedBySegment(blocks)) return err(new DanacoError("cache.segment-order", "blocks must be ordered T0 -> T1 -> T2"));
      const mode = input.policy ?? keys.policy;
      const pinIds = new Set(input.pins ?? []);
      const pins = blocks.flatMap((block, index) => (index >= keys.protectLeadingBlocks && (block.pinned || pinIds.has(block.id)) ? [index] : []));
      const readsInShort = forecast.expectedReads(keys.ttlMs[keys.ttlShort] / 1000);
      const readsInLong = forecast.expectedReads(keys.ttlMs[keys.ttlLong] / 1000);
      const selected = selectBreakpoints(blocks, stability, cost, {
        maxBreakpoints: limitForPolicy(mode, keys.maxBreakpoints),
        expectedReads: Math.max(readsInShort, readsInLong),
        pins,
        writeTtl: keys.ttlShort,
        minPosition: keys.protectLeadingBlocks,
      });
      const chain = prefixChain(hasher, blocks);
      const reasons: string[] = [];
      let previous = -1;
      const breakpoints = selected.positions.map((index) => {
        const tokens = (chain[index]?.tokens ?? 0) - (previous >= 0 ? (chain[previous]?.tokens ?? 0) : 0);
        previous = index;
        const choice = chooseTtl(tokens, cost, { ttlShort: keys.ttlShort, ttlLong: keys.ttlLong, readsInShort, readsInLong });
        const block = blocks[index]!;
        if (keys.explain)
          reasons.push(block.id + ":" + block.segment + ":" + choice.ttl + ":" + Math.round(choice.longValue - choice.shortValue));
        return { index, blockId: block.id, ttl: choice.ttl };
      });
      return ok({
        breakpoints,
        prefixHash: chain.at(-1)?.prefixHash ?? "",
        totalTokens: chain.at(-1)?.tokens ?? 0,
        expectedGain: selected.expectedGain,
        reasons,
      });
    },
  };
}

export { createAllocator, limitForPolicy };
export type { Allocator, AllocatorInput, Breakpoint, CachePlan };
