// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kosztu cache. Odpowiada za przeliczenie tokenów na jednostki kosztu
// według mnożników odczytu i zapisu 5m/1h.

import type { Ttl } from "./keys.ts";

// --- Mnożniki i kontrakt modelu kosztu ---
interface CostMultipliers {
  read: number;
  write5m: number;
  write1h: number;
}

interface CostModel {
  readCost(tokens: number): number;
  writeCost(tokens: number, ttl: Ttl): number;
  savingPerRead(tokens: number): number;
  multipliers(): CostMultipliers;
}

// --- Model kosztu na mnożnikach z rejestru ---
function createCostModel(multipliers: CostMultipliers): CostModel {
  return {
    readCost(tokens) {
      return tokens * multipliers.read;
    },
    writeCost(tokens, ttl) {
      return tokens * (ttl === "1h" ? multipliers.write1h : multipliers.write5m);
    },
    savingPerRead(tokens) {
      return tokens * (1 - multipliers.read);
    },
    multipliers() {
      return { ...multipliers };
    },
  };
}

export { createCostModel };
export type { CostModel, CostMultipliers };
