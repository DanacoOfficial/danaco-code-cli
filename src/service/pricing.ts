// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/pricing (sektor service Danaco Code).
// Odpowiedzialność: moduł wyznacza koszt oraz granice modeli w trybie usługi, korzystając z cennika
//   i katalogu modeli sektora core; wylicza koszt zużycia jednej odpowiedzi w dolarach amerykańskich
//   oraz udostępnia okno kontekstu i maksymalną długość odpowiedzi prezentowane w wierszach wyniku
//   i w odpowiedzi na zapytanie o kontekst.
// Zależności: funkcje `loadModelCatalog` oraz `resolveCost` i typy `ModelCatalog`, `PricingResolver`
//   z sektora core; typ `EnvSource` z modułu konfiguracji; typ `Usage` z sektora SDK; typ `ModelLimits`
//   z modułu wyników sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { loadModelCatalog, resolveCost } from "../core/index.ts";
import type { ModelCatalog } from "../core/index.ts";
import type { PricingResolver } from "../core/index.ts";
import type { EnvSource } from "../config/index.ts";
import type { Usage } from "../sdk/types.ts";
import type { ModelLimits } from "./results.ts";

/**
 * Miernik kosztu i granic modelu. Metoda `cost` zwraca koszt pojedynczej odpowiedzi wyrażony w
 * dolarach amerykańskich dla wskazanego modelu i jego zużycia, a metoda `limits` zwraca okno
 * kontekstu oraz maksymalną długość odpowiedzi tego modelu.
 */
interface CostMeter {
  cost(model: string, usage: Usage): number;
  limits(model: string): ModelLimits;
}

/**
 * Przekształca rekord zużycia odpowiedzi do kształtu oczekiwanego przez funkcję wyceny, zachowując
 * wyłącznie pola istotne dla kalkulacji kosztu oraz dołączając warstwy tworzenia pamięci podręcznej
 * i zapytań wyszukiwania tylko wtedy, gdy występują w danych wejściowych.
 *
 * @param usage Rekord zużycia tokensów jednej odpowiedzi modelu.
 * @returns Rekord zużycia w kształcie przyjmowanym przez funkcję `resolveCost`.
 */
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
 * Tworzy miernik kosztu i granic na podstawie katalogu modeli.
 *
 * @param catalog Katalog modeli dostarczający cennik, postać kanoniczną nazwy modelu, okno kontekstu
 *   oraz maksymalną długość odpowiedzi.
 * @returns Miernik kosztu obliczający koszt odpowiedzi oraz zwracający granice modelu.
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
 * Wczytuje katalog modeli ze wskazanego źródła środowiska i tworzy na jego podstawie miernik kosztu.
 *
 * @param env Źródło zmiennych środowiskowych wykorzystywane przy wczytywaniu katalogu modeli.
 * @returns Obietnica miernika kosztu i granic modeli.
 */
async function loadCostMeter(env: EnvSource): Promise<CostMeter> {
  return createCostMeter((await loadModelCatalog(env)).catalog);
}

export { createCostMeter, loadCostMeter };
export type { CostMeter };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
