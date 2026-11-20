// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Koszt cache.

import type { CacheKeys, Ttl } from "./keys.ts";

interface CostMultipliers {
  read: number;
  write5m: number;
  write1h: number;
}

interface CostModel {
  writeCost(tokens: number, ttl: Ttl): number;
  savingPerRead(tokens: number): number;
}

function createCostModel(multipliers: CostMultipliers): CostModel {
  return {
    writeCost(tokens, ttl) {
      return tokens * (ttl === "1h" ? multipliers.write1h : multipliers.write5m);
    },
    savingPerRead(tokens) {
      return tokens * (1 - multipliers.read);
    },
  };
}

function costModelFor(keys: CacheKeys): CostModel {
  return createCostModel({ read: keys.readMultiplier, write5m: keys.write5mMultiplier, write1h: keys.write1hMultiplier });
}

export { costModelFor, createCostModel };
export type { CostModel, CostMultipliers };
