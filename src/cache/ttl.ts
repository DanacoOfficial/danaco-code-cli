// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyboru TTL. Odpowiada za porównanie wartości zapisu 5m i 1h
// na podstawie oczekiwanych odczytów w oknie i kosztu zapisu.

import type { CostModel } from "./cost-model.ts";
import type { Ttl } from "./keys.ts";

// --- Opcje i wynik wyboru ---
/** Opcje wyboru TTL: oba TTL i oczekiwane odczyty w krótkim oraz długim oknie. */
interface TtlOptions {
  ttlShort: Ttl;
  ttlLong: Ttl;
  readsInShort: number;
  readsInLong: number;
}

/** Wynik wyboru TTL z wartościami obu wariantów do wyjaśnienia decyzji. */
interface TtlChoice {
  ttl: Ttl;
  shortValue: number;
  longValue: number;
}

// --- Wybór TTL dla jednego znacznika ---
/**
 * Wybiera TTL o większej wartości netto: odczyty razy oszczędność minus koszt zapisu; przy remisie
 * zostaje tańszy krótki TTL.
 */
function chooseTtl(tokens: number, cost: CostModel, options: TtlOptions): TtlChoice {
  const saving = cost.savingPerRead(tokens);
  const shortValue = options.readsInShort * saving - cost.writeCost(tokens, options.ttlShort);
  const longValue = options.readsInLong * saving - cost.writeCost(tokens, options.ttlLong);
  return { ttl: longValue > shortValue ? options.ttlLong : options.ttlShort, shortValue, longValue };
}

export { chooseTtl };
export type { TtlChoice, TtlOptions };
