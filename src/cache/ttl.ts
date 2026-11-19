// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wybór TTL znacznika według oczekiwanej wartości odczytów.

import type { CostModel } from "./cost-model.ts";
import type { Ttl } from "./keys.ts";

interface TtlOptions {
  ttlShort: Ttl;
  ttlLong: Ttl;
  readsInShort: number;
  readsInLong: number;
}

interface TtlChoice {
  ttl: Ttl;
  shortValue: number;
  longValue: number;
}

function chooseTtl(tokens: number, cost: CostModel, options: TtlOptions): TtlChoice {
  const saving = cost.savingPerRead(tokens);
  const shortValue = options.readsInShort * saving - cost.writeCost(tokens, options.ttlShort);
  const longValue = options.readsInLong * saving - cost.writeCost(tokens, options.ttlLong);
  return { ttl: longValue > shortValue ? options.ttlLong : options.ttlShort, shortValue, longValue };
}

export { chooseTtl };
export type { TtlChoice, TtlOptions };
