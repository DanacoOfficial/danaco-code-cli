// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyceny żądań. Odpowiada za przeliczenie zużycia tokenów na koszt w USD według cennika
// modelu: taryfa podstawowa, taryfa long-prompt powyżej progu, podział zapisu cache na 5m/1h,
// mnożnik geograficzny, koszt wyszukiwania sieciowego i nadpisania cennika organizacji.

// --- Kształt cennika i zużycia przyjmowanego z drutu ---
/**
 * Taryfa za milion tokenów: wejście, wyjście, zapis cache 5m i opcjonalnie 1h, odczyt cache, oraz
 * koszt jednego wyszukiwania sieciowego.
 */
interface PricingTier {
  readonly inputPerM: number;
  readonly outputPerM: number;
  readonly cacheWrite5mPerM: number;
  readonly cacheWrite1hPerM?: number;
  readonly cacheReadPerM: number;
  readonly webSearchPerRequest: number;
}

/**
 * Cennik modelu: taryfa podstawowa i opcjonalna taryfa long-prompt obowiązująca powyżej progu
 * tokenów wejścia.
 */
interface ModelPricing extends PricingTier {
  readonly longPrompt?: PricingTier & { readonly abovePromptTokens: number };
}

/**
 * Zużycie z drutu, bez przetwarzania: tokeny wejścia i wyjścia, odczyt i zapis cache (z podziałem
 * na 5m/1h), poziom usługi, wyszukiwania, iteracje, tokeny myślenia i region wnioskowania.
 */
interface Usage {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_creation_input_tokens: number | null;
  readonly cache_read_input_tokens: number | null;
  readonly cache_creation?: { readonly ephemeral_5m_input_tokens: number; readonly ephemeral_1h_input_tokens: number };
  readonly service_tier?: string;
  readonly server_tool_use?: { readonly web_search_requests: number };
  readonly iterations?: number | null;
  readonly output_tokens_details?: { readonly thinking_tokens?: number };
  readonly inference_geo?: string | null;
}

/**
 * Źródło cennika użytego do wyceny: nadpisanie organizacji, katalog albo cennik domyślny.
 */
type PricingBasis = "configured" | "catalog" | "default";

/**
 * Rozbicie kosztu jednego żądania na składniki wraz z mnożnikami i podstawą cennika; `priced` jest
 * fałszywe, gdy modelu nie dało się wycenić.
 */
interface CostBreakdown {
  readonly inputUsd: number;
  readonly outputUsd: number;
  readonly cacheReadUsd: number;
  readonly cacheWrite5mUsd: number;
  readonly cacheWrite1hUsd: number;
  readonly webSearchUsd: number;
  readonly geoMultiplier: number;
  readonly orgMultiplier: number;
  readonly totalUsd: number;
  readonly basis: PricingBasis;
  readonly priced: boolean;
  readonly unknownModel: boolean;
}

// --- Cennik domyślny i stałe wyceny przeniesione z pierwowzoru ---
/**
 * Cennik domyślny z pierwowzoru używany dla modeli spoza katalogu, gdy rezolwer na to pozwala.
 */
const DEFAULT_PRICING: ModelPricing = {
  inputPerM: 5,
  outputPerM: 25,
  cacheWrite5mPerM: 6.25,
  cacheWrite1hPerM: 10,
  cacheReadPerM: 0.5,
  webSearchPerRequest: 0.01,
};

/**
 * Mnożnik zamieniający liczbę tokenów na miliony.
 */
const PER_MILLION = 1e-6;
/**
 * Mnożnik kosztu tokenów dla wnioskowania w regionie `us`.
 */
const US_GEO_MULTIPLIER = 1.1;

// --- Nadpisania cennika organizacji: wiersze dokładne, wiersze dla modeli wbudowanych, mnożnik ---
/**
 * Skompilowane nadpisania cennika organizacji: wiersze po dokładnej nazwie, wiersze po nazwie
 * kanonicznej modelu wbudowanego oraz mnożnik całości.
 */
interface OrgPricing {
  readonly multiplier: number;
  readonly exact: ReadonlyMap<string, ModelPricing>;
  readonly builtin: ReadonlyMap<string, ModelPricing>;
}

/**
 * Surowe nadpisania cennika z ustawień: mnożnik i wiersze z cenami wejścia, wyjścia, odczytu i
 * zapisu cache.
 */
interface OrgPricingInput {
  readonly multiplier?: number;
  readonly overrides?: Readonly<Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h?: number }>>;
}

/**
 * Kompiluje nadpisania organizacji. Powtórzony klucz jest pomijany (wygrywa pierwszy wiersz), nazwa
 * kanoniczna trafia do mapy modeli wbudowanych; brak wierszy i mnożnik 1 dają `undefined`.
 */
function compileOrgPricing(input: OrgPricingInput, canonical: (model: string) => string | undefined): OrgPricing | undefined {
  const exact = new Map<string, ModelPricing>();
  const builtin = new Map<string, ModelPricing>();
  for (const [model, row] of Object.entries(input.overrides ?? {})) {
    const key = model.toLowerCase();
    if (exact.has(key)) continue;
    const pricing: ModelPricing = {
      inputPerM: row.input,
      outputPerM: row.output,
      cacheReadPerM: row.cacheRead,
      cacheWrite5mPerM: row.cacheWrite,
      ...(row.cacheWrite1h !== undefined && { cacheWrite1hPerM: row.cacheWrite1h }),
      webSearchPerRequest: DEFAULT_PRICING.webSearchPerRequest,
    };
    exact.set(key, pricing);
    const canon = canonical(key);
    if (canon !== undefined && !builtin.has(canon)) builtin.set(canon, pricing);
  }
  const multiplier = input.multiplier ?? 1;
  if (exact.size === 0 && multiplier === 1) return undefined;
  return { multiplier, exact, builtin };
}

/**
 * Szuka cennika organizacji po dokładnej nazwie, a potem po nazwie kanonicznej (albo samej nazwie).
 */
function orgPricingFor(org: OrgPricing, model: string, canonical: (model: string) => string | undefined): ModelPricing | undefined {
  const exact = org.exact.get(model.toLowerCase());
  if (exact) return exact;
  return org.builtin.get(canonical(model) ?? model);
}

// --- Podział tokenów zapisu cache na okna 5m i 1h z klamrą do sumy zapisu ---
/**
 * Ogranicza wartość do przedziału `[low, high]`.
 */
function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/**
 * Dzieli tokeny zapisu cache na okna 5m i 1h z klamrą: 1h nie przekracza sumy zapisu, a 5m nie
 * przekracza reszty.
 */
function cacheWriteSplit(usage: Usage): { fiveMinute: number; oneHour: number } {
  const total = usage.cache_creation_input_tokens ?? 0;
  const oneHour = clamp(usage.cache_creation?.ephemeral_1h_input_tokens ?? 0, 0, total);
  const fiveMinute = clamp(usage.cache_creation?.ephemeral_5m_input_tokens ?? 0, 0, total - oneHour);
  return { fiveMinute, oneHour };
}

// --- Wybór taryfy: long-prompt gdy wejście przekracza próg, inaczej podstawowa ---
/**
 * Wybiera taryfę long-prompt, gdy tokeny wejścia z odczytem i zapisem cache przekraczają próg,
 * inaczej podstawową.
 */
function tierFor(pricing: ModelPricing, usage: Usage): PricingTier {
  const longPrompt = pricing.longPrompt;
  if (!longPrompt) return pricing;
  const promptTokens = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  return promptTokens > longPrompt.abovePromptTokens ? longPrompt : pricing;
}

/**
 * Mnożnik geograficzny: 1.1 dla regionu `us`, 1 w pozostałych przypadkach.
 */
function geoMultiplier(usage: Usage): number {
  return usage.inference_geo === "us" ? US_GEO_MULTIPLIER : 1;
}

// --- Wycena pojedynczego zużycia według wskazanej taryfy ---
/**
 * Wycenia zużycie według cennika: tokeny razy stawki za milion, zapis 1h osobno gdy taryfa ma
 * stawkę 1h, inaczej cały zapis po stawce 5m; mnożnik geo dotyczy tokenów, mnożnik organizacji
 * całości.
 */
function priceUsage(pricing: ModelPricing, usage: Usage, basis: PricingBasis, orgMultiplier = 1, applyGeo = true): CostBreakdown {
  const tier = tierFor(pricing, usage);
  const writes = cacheWriteSplit(usage);
  const total = usage.cache_creation_input_tokens ?? 0;
  const write1hRate = tier.cacheWrite1hPerM;
  const inputUsd = usage.input_tokens * PER_MILLION * tier.inputPerM;
  const outputUsd = usage.output_tokens * PER_MILLION * tier.outputPerM;
  const cacheReadUsd = (usage.cache_read_input_tokens ?? 0) * PER_MILLION * tier.cacheReadPerM;
  const cacheWrite1hUsd = write1hRate !== undefined && writes.oneHour > 0 ? writes.oneHour * PER_MILLION * write1hRate : 0;
  const fiveMinuteTokens = write1hRate !== undefined && writes.oneHour > 0 ? total - writes.oneHour : total;
  const cacheWrite5mUsd = fiveMinuteTokens * PER_MILLION * tier.cacheWrite5mPerM;
  const webSearchUsd = (usage.server_tool_use?.web_search_requests ?? 0) * tier.webSearchPerRequest;
  const geo = applyGeo ? geoMultiplier(usage) : 1;
  const tokensUsd = (inputUsd + outputUsd + cacheReadUsd + cacheWrite5mUsd + cacheWrite1hUsd) * geo;
  return {
    inputUsd,
    outputUsd,
    cacheReadUsd,
    cacheWrite5mUsd,
    cacheWrite1hUsd,
    webSearchUsd,
    geoMultiplier: geo,
    orgMultiplier,
    totalUsd: (tokensUsd + webSearchUsd) * orgMultiplier,
    basis,
    priced: true,
    unknownModel: false,
  };
}

/**
 * Rozbicie zerowe zwracane wyłącznie przy braku jakiegokolwiek cennika; rozliczenie zgodne
 * z pierwowzorem zawsze wycenia (w ostateczności cennikiem domyślnym), więc służy tylko jako
 * wartość początkowa.
 */
const UNPRICED: CostBreakdown = {
  inputUsd: 0,
  outputUsd: 0,
  cacheReadUsd: 0,
  cacheWrite5mUsd: 0,
  cacheWrite1hUsd: 0,
  webSearchUsd: 0,
  geoMultiplier: 1,
  orgMultiplier: 1,
  totalUsd: 0,
  basis: "default",
  priced: false,
  unknownModel: false,
};

// --- Rezolwer wyceny w kolejności pierwowzoru ---
/**
 * Źródła cennika rezolwera: katalog (cenniki wbudowane i z katalogu modeli), nazwa kanoniczna,
 * nadpisanie cennika z flag (czasowe przypisanie modelu do innego cennika), dodatkowe koszty
 * modeli spoza katalogu, cenniki trybu fast, tryb fast żądania, model domyślny do wyceny modeli
 * nieznanych oraz cennik organizacji. Pola opcjonalne nieobecne oznaczają brak danego źródła.
 */
interface PricingResolver {
  readonly catalog: (model: string) => ModelPricing | undefined;
  readonly canonical: (model: string) => string | undefined;
  readonly org?: OrgPricing | undefined;
  readonly flagOverride?: (model: string) => ModelPricing | undefined;
  readonly additionalCosts?: (model: string) => ModelPricing | undefined;
  readonly fastPricing?: (canonicalModel: string) => ModelPricing | undefined;
  readonly fastMode?: boolean;
  readonly defaultModel?: string;
}

/**
 * Cennik dla modelu w kolejności pierwowzoru: nadpisanie z flag (poza trybem fast), dodatkowe
 * koszty
 * dla nazwy różnej od kanonicznej, cennik trybu fast, katalog dla nazwy kanonicznej, katalog dla
 * nazwy podanej, dodatkowe koszty; model nieznany jest oznaczany i wyceniany cennikiem modelu
 * domyślnego albo cennikiem domyślnym.
 */
function pricingFor(resolver: PricingResolver, model: string): { pricing: ModelPricing; unknownModel: boolean } {
  const canonical = resolver.canonical(model) ?? model;
  if (resolver.fastMode !== true) {
    const flagged = resolver.flagOverride?.(model);
    if (flagged) return { pricing: flagged, unknownModel: false };
  }
  if (canonical !== model) {
    const extra = resolver.additionalCosts?.(model);
    if (extra) return { pricing: extra, unknownModel: false };
  }
  if (resolver.fastMode === true) {
    const fast = resolver.fastPricing?.(canonical);
    if (fast) return { pricing: fast, unknownModel: false };
  }
  const known = resolver.catalog(canonical) ?? resolver.catalog(model) ?? resolver.additionalCosts?.(model) ?? resolver.additionalCosts?.(canonical);
  if (known) return { pricing: known, unknownModel: false };
  const fallbackModel = resolver.defaultModel;
  const fallback = fallbackModel === undefined ? undefined : (resolver.catalog(resolver.canonical(fallbackModel) ?? fallbackModel) ?? resolver.catalog(fallbackModel));
  return { pricing: fallback ?? DEFAULT_PRICING, unknownModel: true };
}

/**
 * Koszt rozliczany jak w pierwowzorze: wiersz organizacji (bez mnożnika geograficznego, podstawa
 * `configured`) albo cennik modelu; mnożnik organizacji mnoży oba warianty. Model nieznany jest
 * wyceniany cennikiem zastępczym z flagą `unknownModel`.
 */
function resolveCost(resolver: PricingResolver, model: string, usage: Usage): CostBreakdown {
  const org = resolver.org;
  const multiplier = org?.multiplier ?? 1;
  const configured = org ? orgPricingFor(org, model, resolver.canonical) : undefined;
  if (configured) return priceUsage(configured, usage, "configured", multiplier, false);
  const { pricing, unknownModel } = pricingFor(resolver, model);
  const basis: PricingBasis = unknownModel ? "default" : org && multiplier !== 1 ? "configured" : "catalog";
  return { ...priceUsage(pricing, usage, basis, multiplier), unknownModel };
}

/**
 * Szacunek kosztu jak w pierwowzorze (wybór TTL): wiersz organizacji, cennik z katalogu albo cennik
 * domyślny z podstawą `default`; bez oznaczania modelu jako nieznanego.
 */
function estimateCost(resolver: PricingResolver, model: string, usage: Usage): CostBreakdown {
  const org = resolver.org;
  const multiplier = org?.multiplier ?? 1;
  const configured = org ? orgPricingFor(org, model, resolver.canonical) : undefined;
  if (configured) return priceUsage(configured, usage, "configured", multiplier, false);
  const canonical = resolver.canonical(model) ?? model;
  const known = (resolver.fastMode !== true ? resolver.flagOverride?.(model) : undefined) ?? resolver.catalog(canonical) ?? resolver.catalog(model) ?? resolver.additionalCosts?.(model) ?? resolver.additionalCosts?.(canonical);
  if (known) return priceUsage(known, usage, multiplier !== 1 ? "configured" : "catalog", multiplier);
  return priceUsage(DEFAULT_PRICING, usage, "default", multiplier);
}

// --- Szacunek kosztu zapisu cache dla wyboru TTL, zaokrąglony do czterech miejsc ---
/**
 * Szacuje koszt zapisu cache danej liczby tokenów w oknie 5m albo 1h, zaokrąglony do czterech
 * miejsc po przecinku.
 */
function estimateCacheWriteUsd(resolver: PricingResolver, model: string, tokens: number, ttl: "5m" | "1h"): number {
  const usage: Usage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: tokens,
    cache_creation: { ephemeral_5m_input_tokens: ttl === "5m" ? tokens : 0, ephemeral_1h_input_tokens: ttl === "1h" ? tokens : 0 },
  };
  return Math.round(estimateCost(resolver, model, usage).totalUsd * 1e4) / 1e4;
}

export { DEFAULT_PRICING, US_GEO_MULTIPLIER, UNPRICED, compileOrgPricing, orgPricingFor, cacheWriteSplit, tierFor, priceUsage, pricingFor, resolveCost, estimateCost, estimateCacheWriteUsd };
export type { PricingTier, ModelPricing, Usage, PricingBasis, CostBreakdown, OrgPricing, OrgPricingInput, PricingResolver };
