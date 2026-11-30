// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: pricing (sektor core Danaco Code).
// Odpowiedzialność: moduł wycenia zużycie tokenów. Przechowuje cenniki modeli oraz warstwę
//   długiego promptu, dzieli koszt zapisu prefiksu pamięci podręcznej na okna pięciominutowe i
//   godzinne, uwzględnia mnożniki organizacji oraz regionu, a także rozstrzyga cennik właściwy dla
//   wskazanego modelu.
// Zależności: procedury `creationSplit` oraz `creationTotal` z modułu pamięci podręcznej
//   odpowiedzialne za normalizację danych zużycia prefiksu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { creationSplit, creationTotal } from "../cache/usage.ts";

/**
 * Warstwa cennika modelu. Pola określają cenę za milion tokenów wejścia i wyjścia, cenę zapisu
 * prefiksu pamięci podręcznej w oknie pięciominutowym i opcjonalnie godzinnym, cenę odczytu
 * prefiksu oraz cenę pojedynczego żądania wyszukiwania sieciowego.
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
 * Cennik modelu rozszerzający warstwę podstawową o opcjonalną warstwę długiego promptu. Pole
 * `longPrompt` zawiera warstwę stosowaną po przekroczeniu progu `abovePromptTokens` tokenów promptu.
 */
interface ModelPricing extends PricingTier {
  readonly longPrompt?: PricingTier & { readonly abovePromptTokens: number };
}

/**
 * Dane zużycia tokenów pojedynczego wywołania modelu. Obejmują liczby tokenów wejścia i wyjścia,
 * tokenów zapisu i odczytu prefiksu pamięci podręcznej, podział zapisu na okna czasowe, warstwę
 * usługi, liczbę żądań wyszukiwania sieciowego oraz region wnioskowania.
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
 * Podstawa wyceny: `configured` cennik skonfigurowany dla organizacji, `catalog` cennik z katalogu
 * modeli, `default` cennik domyślny stosowany dla modelu spoza katalogu.
 */
type PricingBasis = "configured" | "catalog" | "default";

/**
 * Szczegółowy rozkład kosztu wywołania modelu w dolarach amerykańskich. Zawiera koszty składowe
 * wejścia, wyjścia, odczytu oraz zapisu prefiksu pamięci podręcznej w obu oknach, koszt
 * wyszukiwania sieciowego, zastosowane mnożniki regionu i organizacji, koszt całkowity, podstawę
 * wyceny oraz znaczniki wyceny i nieznanego modelu.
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

/** Cennik domyślny stosowany dla modeli spoza katalogu, o ile procedura rozstrzygania na to pozwala. */
const DEFAULT_PRICING: ModelPricing = {
  inputPerM: 5,
  outputPerM: 25,
  cacheWrite5mPerM: 6.25,
  cacheWrite1hPerM: 10,
  cacheReadPerM: 0.5,
  webSearchPerRequest: 0.01,
};

/** Współczynnik przeliczający cenę za milion tokenów na cenę za pojedynczy token. */
const PER_MILLION = 1e-6;
/** Mnożnik ceny stosowany dla regionu wnioskowania Stanów Zjednoczonych. */
const US_GEO_MULTIPLIER = 1.1;

/**
 * Skompilowany cennik organizacji. Pole `multiplier` zawiera mnożnik ceny organizacji, pole
 * `exact` cenniki przypisane dokładnym nazwom modeli, a pole `builtin` cenniki przypisane nazwom
 * kanonicznym modeli.
 */
interface OrgPricing {
  readonly multiplier: number;
  readonly exact: ReadonlyMap<string, ModelPricing>;
  readonly builtin: ReadonlyMap<string, ModelPricing>;
}

/**
 * Dane wejściowe cennika organizacji. Pole `multiplier` zawiera opcjonalny mnożnik ceny, a pole
 * `overrides` nadpisania cen dla poszczególnych modeli.
 */
interface OrgPricingInput {
  readonly multiplier?: number;
  readonly overrides?: Readonly<Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h?: number }>>;
}

/**
 * Kompiluje cennik organizacji z nadpisań cen oraz mnożnika.
 *
 * @param input Dane wejściowe cennika organizacji.
 * @param canonical Procedura wyznaczająca nazwę kanoniczną modelu.
 * @returns Skompilowany cennik organizacji albo wartość `undefined`, gdy brak nadpisań oraz
 *   mnożnik jest równy jeden.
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
 * Wyszukuje cennik organizacji właściwy dla modelu, najpierw po nazwie dokładnej, a następnie po
 * nazwie kanonicznej.
 *
 * @param org Skompilowany cennik organizacji.
 * @param model Nazwa modelu.
 * @param canonical Procedura wyznaczająca nazwę kanoniczną modelu.
 * @returns Cennik organizacji dla modelu albo wartość `undefined`, gdy nie ma nadpisania.
 */
function orgPricingFor(org: OrgPricing, model: string, canonical: (model: string) => string | undefined): ModelPricing | undefined {
  const exact = org.exact.get(model.toLowerCase());
  if (exact) return exact;
  return org.builtin.get(canonical(model) ?? model);
}

/**
 * Dzieli liczbę tokenów zapisu prefiksu pamięci podręcznej na okno pięciominutowe oraz godzinne,
 * korzystając z jednej normalizacji danych zużycia, także gdy podane są wyłącznie koszyki czasu życia.
 *
 * @param usage Dane zużycia tokenów.
 * @returns Liczby tokenów zapisu prefiksu w oknie pięciominutowym oraz godzinnym.
 */
function cacheWriteSplit(usage: Usage): { fiveMinute: number; oneHour: number } {
  return creationSplit(usage);
}

/**
 * Wybiera warstwę cennika właściwą dla zużycia, uwzględniając warstwę długiego promptu.
 *
 * @param pricing Cennik modelu.
 * @param usage Dane zużycia tokenów.
 * @returns Warstwa długiego promptu, gdy liczba tokenów promptu przekracza próg; w przeciwnym
 *   razie warstwa podstawowa.
 */
function tierFor(pricing: ModelPricing, usage: Usage): PricingTier {
  const longPrompt = pricing.longPrompt;
  if (!longPrompt) return pricing;
  const promptTokens = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + creationTotal(usage);
  return promptTokens > longPrompt.abovePromptTokens ? longPrompt : pricing;
}

/**
 * Wyznacza mnożnik ceny zależny od regionu wnioskowania.
 *
 * @param usage Dane zużycia tokenów zawierające region wnioskowania.
 * @returns Mnożnik regionu Stanów Zjednoczonych albo jeden dla pozostałych regionów.
 */
function geoMultiplier(usage: Usage): number {
  return usage.inference_geo === "us" ? US_GEO_MULTIPLIER : 1;
}

/**
 * Oblicza szczegółowy rozkład kosztu zużycia na podstawie cennika.
 *
 * @param pricing Cennik modelu.
 * @param usage Dane zużycia tokenów.
 * @param basis Podstawa wyceny zapisywana w wyniku.
 * @param orgMultiplier Mnożnik ceny organizacji; domyślnie jeden.
 * @param applyGeo Znacznik stosowania mnożnika regionu; domyślnie prawdziwy.
 * @returns Szczegółowy rozkład kosztu wywołania.
 */
function priceUsage(pricing: ModelPricing, usage: Usage, basis: PricingBasis, orgMultiplier = 1, applyGeo = true): CostBreakdown {
  const tier = tierFor(pricing, usage);
  const writes = cacheWriteSplit(usage);
  const total = creationTotal(usage);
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

/** Rozkład kosztu o zerowych składowych, zwracany dla wywołań niepodlegających wycenie. */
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

/**
 * Zestaw procedur rozstrzygających cennik modelu. Pola udostępniają odczyt cennika z katalogu,
 * wyznaczanie nazwy kanonicznej, opcjonalny cennik organizacji, nadpisania z flag, koszty
 * dodatkowe, cennik trybu szybkiego wraz z jego znacznikiem oraz model domyślny.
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
 * Rozstrzyga cennik modelu według kolejności źródeł określonej przez procedury rozstrzygania.
 *
 * @param resolver Zestaw procedur rozstrzygających cennik.
 * @param model Nazwa modelu.
 * @returns Cennik modelu wraz ze znacznikiem informującym, czy model był nieznany i zastosowano
 *   cennik zastępczy.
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
 * Oblicza koszt wywołania modelu, rozstrzygając cennik i stosując mnożnik organizacji.
 *
 * @param resolver Zestaw procedur rozstrzygających cennik.
 * @param model Nazwa modelu.
 * @param usage Dane zużycia tokenów.
 * @returns Szczegółowy rozkład kosztu wraz ze znacznikiem nieznanego modelu.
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
 * Szacuje koszt wywołania na potrzeby wyboru czasu życia prefiksu; model nie jest oznaczany jako
 * nieznany, a przy braku cennika stosowany jest cennik domyślny.
 *
 * @param resolver Zestaw procedur rozstrzygających cennik.
 * @param model Nazwa modelu.
 * @param usage Dane zużycia tokenów.
 * @returns Szczegółowy rozkład szacowanego kosztu wywołania.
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

/**
 * Szacuje koszt zapisu prefiksu pamięci podręcznej dla zadanej liczby tokenów oraz okna czasu życia.
 *
 * @param resolver Zestaw procedur rozstrzygających cennik.
 * @param model Nazwa modelu.
 * @param tokens Liczba tokenów zapisu prefiksu.
 * @param ttl Okno czasu życia prefiksu: pięciominutowe albo godzinne.
 * @returns Szacowany koszt zapisu prefiksu w dolarach amerykańskich, zaokrąglony do czterech
 *   miejsc po przecinku.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
