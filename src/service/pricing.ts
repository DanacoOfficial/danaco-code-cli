// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyceny i granic modeli trybu usługi. Odpowiada za złożenie cennika i katalogu modeli z
// rdzenia (sektor 4): wycenę zużycia jednej odpowiedzi modelu w USD oraz okno kontekstu i limit
// odpowiedzi modelu podawane w wierszach wyniku i w odpowiedzi na zapytanie o kontekst.

import { ModelCatalog, catalogDefaults, resolveCoreConfig, resolveCost } from "../core/index.ts";
import type { PricingResolver } from "../core/index.ts";
import type { EnvSource } from "../config/index.ts";
import type { Usage } from "../sdk/types.ts";
import type { ModelLimits } from "./results.ts";

// --- Miernik kosztu ---
/** Miernik kosztu: wycena zużycia odpowiedzi i granice modelu. */
interface CostMeter {
  cost(model: string, usage: Usage): number;
  limits(model: string): ModelLimits;
}

/** Zamienia zużycie z odpowiedzi API na kształt zużycia przyjmowany przez cennik rdzenia. */
function pricingUsage(usage: Usage) {
  const created = usage.cache_creation;
  const split = created
    ? {
        cache_creation: {
          ephemeral_5m_input_tokens: created.ephemeral_5m_input_tokens,
          ephemeral_1h_input_tokens: created.ephemeral_1h_input_tokens,
        },
      }
    : {};
  const searches = usage.server_tool_use
    ? { server_tool_use: { web_search_requests: usage.server_tool_use.web_search_requests } }
    : {};
  return {
    input_tokens: usage.input_tokens,
    output_tokens: usage.output_tokens,
    cache_creation_input_tokens: usage.cache_creation_input_tokens,
    cache_read_input_tokens: usage.cache_read_input_tokens,
    ...split,
    ...searches,
  };
}

/**
 * Tworzy miernik z katalogu modeli. Model spoza katalogu jest wyceniany cennikiem zastępczym
 * rdzenia, a jego okno kontekstu i limit odpowiedzi biorą się z wartości domyślnych grupy MODEL.
 */
function createCostMeter(catalog: ModelCatalog): CostMeter {
  const resolver: PricingResolver = {
    catalog: (model) => catalog.pricingOf(model),
    canonical: (model) => catalog.canonical(model),
  };
  return {
    cost: (model, usage) => resolveCost(resolver, model, pricingUsage(usage)).totalUsd,
    limits: (model) => ({
      contextWindow: catalog.contextWindowOf(model),
      maxOutputTokens: catalog.maxOutputOf(model).default,
    }),
  };
}

/**
 * Wczytuje katalog modeli wskazany w grupie MODEL i tworzy miernik. Brak ścieżki albo błąd odczytu
 * daje pusty katalog, w którym każdy model jest wyceniany cennikiem zastępczym.
 */
async function loadCostMeter(env: EnvSource): Promise<CostMeter> {
  const config = resolveCoreConfig(env);
  const defaults = catalogDefaults(config);
  const path = config.modelCatalogPath;
  if (path) {
    const loaded = await ModelCatalog.load(path, defaults);
    if (loaded.ok) return createCostMeter(loaded.value);
  }
  return createCostMeter(new ModelCatalog([], defaults));
}

export { createCostMeter, loadCostMeter };
export type { CostMeter };
