// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: model-catalog (sektor core Danaco Code).
// Odpowiedzialność: moduł implementuje katalog modeli. Waliduje i wczytuje rekordy modeli,
//   rozstrzyga aliasy na nazwy kanoniczne, wyznacza okna kontekstu oraz limity wyjścia i podejmuje
//   rozstrzygnięcia o pamięci podręcznej promptu. Dla modelu spoza katalogu stosowana jest wbudowana tabela
//   rodzin modeli.
// Zależności: procedura `readFile` z modułu `node:fs/promises`, konstruktory wyniku `err` i `ok`
//   oraz typ `Result` z sektora współdzielonego, typ `EnvSource`, typ `ModelPricing`, procedura
//   `resolveCoreConfig` oraz typ `CoreConfig`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFile } from "node:fs/promises";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { EnvSource } from "../config/index.ts";
import type { ModelPricing } from "./pricing.ts";
import { resolveCoreConfig } from "./keys.ts";
import type { CoreConfig } from "./keys.ts";

/**
 * Zbiór zdolności modelu. Pola określają obsługę rozumowania, rozumowania przeplatanego, okna
 * rozszerzonego kontekstu, wyjścia strukturalnego, poziomu wysiłku, godzinnego prefiksu pamięci
 * podręcznej oraz opcjonalnego znacznika dostępności pamięci podręcznej promptu.
 */
interface ModelCaps {
  readonly thinking: boolean;
  readonly interleavedThinking: boolean;
  readonly context1m: boolean;
  readonly structuredOutputs: boolean;
  readonly effort: boolean;
  readonly cache1h: boolean;
  readonly promptCache?: boolean;
}

/**
 * Opis okna kontekstu modelu. Pole `window` zawiera okno podstawowe, opcjonalne pole
 * `maximumWindow` okno maksymalne, a opcjonalne pole `clampLongContextWithoutBeta` wskazuje, czy
 * okno należy ograniczyć do podstawowego przy braku zgody na długi kontekst.
 */
interface ModelWindow {
  readonly window: number;
  readonly maximumWindow?: number;
  readonly clampLongContextWithoutBeta?: boolean;
}

/**
 * Limit tokenów wyjścia modelu. Pole `default` zawiera wartość domyślną, a pole `upper` wartość
 * maksymalną, której żądanie nie może przekroczyć.
 */
interface MaxOutput {
  readonly default: number;
  readonly upper: number;
}

/** Status rekordu modelu: `active` aktywny, `deprecated` wycofany, `preview` w zapowiedzi. */
type ModelStatus = "active" | "deprecated" | "preview";

/**
 * Rekord modelu w katalogu. Obejmuje identyfikator, rodzinę, okno kontekstu, limit wyjścia, zbiór
 * zdolności, cennik, status oraz opcjonalną listę aliasów.
 */
interface ModelRecord {
  readonly id: string;
  readonly family: string;
  readonly contextWindow: ModelWindow;
  readonly maxOutput: MaxOutput;
  readonly caps: ModelCaps;
  readonly pricing: ModelPricing;
  readonly status: ModelStatus;
  readonly aliases?: readonly string[];
}

/**
 * Grupa dawnych modeli o jednym limicie wyjścia. Modele są dopasowywane po dokładnej nazwie
 * kanonicznej. Pole `models` zawiera listę nazw, a pole `tokens` wspólny limit wyjścia.
 */
interface LegacyOutputGroup {
  readonly models: readonly string[];
  readonly tokens: number;
}

/**
 * Wartości domyślne katalogu stosowane dla modeli spoza rekordów. Obejmują okno modelu
 * nierozpoznanego, okno standardowe, domyślny i maksymalny limit wyjścia, dolną granicę limitu
 * wyjścia oraz grupy dawnych modeli.
 */
interface CatalogDefaults {
  readonly unknownWindow: number;
  readonly standardWindow: number;
  readonly outputDefault: number;
  readonly outputUpper: number;
  readonly outputFloor: number;
  readonly legacyOutputs: readonly LegacyOutputGroup[];
}

/**
 * Limity rodziny modeli stosowane, gdy katalog nie zawiera rekordu modelu. Pole `family` zawiera
 * nazwę rodziny, pole `window` okno kontekstu, opcjonalne pole `native1m` znacznik natywnego okna
 * rozszerzonego, a pole `output` limit wyjścia rodziny.
 */
interface FamilyLimits {
  readonly family: string;
  readonly window: ModelWindow;
  readonly native1m?: boolean;
  readonly output: MaxOutput;
}

/**
 * Wbudowana tabela limitów rodzin modeli. Dla każdej rodziny określa okno kontekstu wraz z oknem
 * maksymalnym i znacznikami długiego kontekstu oraz limit tokenów wyjścia. Tabela jest stosowana
 * dla modeli spoza katalogu rekordów.
 */
const FAMILY_LIMITS: readonly FamilyLimits[] = [
  { family: "claude-haiku-4-5", window: { window: 200000 }, output: { default: 32000, upper: 64000 } },
  { family: "claude-sonnet-4-5", window: { window: 200000, maximumWindow: 1000000, clampLongContextWithoutBeta: true }, output: { default: 32000, upper: 64000 } },
  { family: "claude-sonnet-4-6", window: { window: 200000, maximumWindow: 1000000 }, output: { default: 32000, upper: 128000 } },
  { family: "claude-opus-4-1", window: { window: 200000 }, output: { default: 32000, upper: 32000 } },
  { family: "claude-opus-4-8", window: { window: 1000000 }, native1m: true, output: { default: 64000, upper: 128000 } },
  { family: "claude-fable-5-2", window: { window: 1000000 }, native1m: true, output: { default: 128000, upper: 128000 } },
];

const DANACO_PREFIX = "danaco-";

/**
 * Wyszukuje limity rodziny właściwe dla nazwy modelu albo aliasu. Nazwa z przedrostkiem `danaco-`
 * odpowiada rodzinie `claude-`, a przyrostek daty nie zmienia dopasowania rodziny.
 *
 * @param idOrAlias Nazwa modelu albo alias.
 * @returns Limity rodziny albo wartość `undefined`, gdy nazwa nie pasuje do żadnej rodziny.
 */
function familyLimits(idOrAlias: string): FamilyLimits | undefined {
  const lower = idOrAlias.toLowerCase();
  const name = lower.startsWith(DANACO_PREFIX) ? "claude-" + lower.slice(DANACO_PREFIX.length) : lower;
  return FAMILY_LIMITS.find((entry) => name === entry.family || name.startsWith(entry.family + "-"));
}

/**
 * Buduje wartości domyślne katalogu na podstawie konfiguracji rdzenia.
 *
 * @param config Konfiguracja rdzenia dostarczająca okien, limitów oraz grup dawnych modeli.
 * @returns Wartości domyślne katalogu.
 */
function catalogDefaults(config: CoreConfig): CatalogDefaults {
  return {
    unknownWindow: config.modelUnknownWindowTokens,
    standardWindow: config.modelStandardWindowTokens,
    outputDefault: config.modelOutputDefaultTokens,
    outputUpper: config.modelOutputUpperTokens,
    outputFloor: config.modelOutputFloorTokens,
    legacyOutputs: [
      { models: config.modelLegacySmallOutputModels, tokens: config.modelLegacySmallOutputTokens },
      { models: config.modelLegacyMediumOutputModels, tokens: config.modelLegacyMediumOutputTokens },
    ],
  };
}

const PRICING_FIELDS: readonly (keyof ModelPricing)[] = ["inputPerM", "outputPerM", "cacheWrite5mPerM", "cacheReadPerM", "webSearchPerRequest"];
const CAP_FIELDS: readonly (keyof ModelCaps)[] = ["thinking", "interleavedThinking", "context1m", "structuredOutputs", "effort", "cache1h"];
const STATUSES: readonly ModelStatus[] = ["active", "deprecated", "preview"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Waliduje cennik modelu, sprawdzając obecność i poprawność wymaganych pól oraz opcjonalnej
 * warstwy długiego promptu.
 *
 * @param id Identyfikator modelu używany w komunikatach błędu.
 * @param value Wartość wejściowa oczekiwana jako cennik modelu.
 * @returns Wynik pomyślny z cennikiem albo wynik błędu z opisem naruszenia.
 */
function validatePricing(id: string, value: unknown): Result<ModelPricing, Error> {
  if (!isRecord(value)) return err(new Error(`${id}: pricing required`));
  for (const field of PRICING_FIELDS) if (!isNonNegativeNumber(value[field])) return err(new Error(`${id}: pricing.${field} must be a non-negative number`));
  if (value.cacheWrite1hPerM !== undefined && !isNonNegativeNumber(value.cacheWrite1hPerM)) return err(new Error(`${id}: pricing.cacheWrite1hPerM must be a non-negative number`));
  if (value.longPrompt !== undefined) {
    if (!isRecord(value.longPrompt) || !isNonNegativeNumber(value.longPrompt.abovePromptTokens)) return err(new Error(`${id}: pricing.longPrompt.abovePromptTokens required`));
    for (const field of PRICING_FIELDS) if (!isNonNegativeNumber(value.longPrompt[field])) return err(new Error(`${id}: pricing.longPrompt.${field} must be a non-negative number`));
  }
  return ok(value as unknown as ModelPricing);
}

/**
 * Waliduje rekord modelu, sprawdzając obecność i poprawność wszystkich wymaganych pól.
 *
 * @param value Wartość wejściowa oczekiwana jako rekord modelu.
 * @param index Indeks rekordu na liście używany w komunikatach błędu.
 * @returns Wynik pomyślny z rekordem albo wynik błędu z opisem naruszenia.
 */
function validateRecord(value: unknown, index: number): Result<ModelRecord, Error> {
  if (!isRecord(value)) return err(new Error(`models[${index}]: expected object`));
  if (typeof value.id !== "string" || value.id === "") return err(new Error(`models[${index}]: id required`));
  const id = value.id;
  if (typeof value.family !== "string") return err(new Error(`${id}: family required`));
  if (!isRecord(value.contextWindow) || !isNonNegativeNumber(value.contextWindow.window)) return err(new Error(`${id}: contextWindow.window required`));
  if (value.contextWindow.maximumWindow !== undefined && !isNonNegativeNumber(value.contextWindow.maximumWindow)) return err(new Error(`${id}: contextWindow.maximumWindow must be a number`));
  if (!isRecord(value.maxOutput) || !isNonNegativeNumber(value.maxOutput.default) || !isNonNegativeNumber(value.maxOutput.upper)) return err(new Error(`${id}: maxOutput.default and maxOutput.upper required`));
  if (value.maxOutput.default > value.maxOutput.upper) return err(new Error(`${id}: maxOutput.default exceeds maxOutput.upper`));
  if (!isRecord(value.caps)) return err(new Error(`${id}: caps required`));
  for (const field of CAP_FIELDS) if (typeof value.caps[field] !== "boolean") return err(new Error(`${id}: caps.${field} required`));
  if (value.caps.promptCache !== undefined && typeof value.caps.promptCache !== "boolean") return err(new Error(`${id}: caps.promptCache must be a boolean`));
  const pricing = validatePricing(id, value.pricing);
  if (!pricing.ok) return pricing;
  if (!STATUSES.includes(value.status as ModelStatus)) return err(new Error(`${id}: status must be one of ${STATUSES.join(", ")}`));
  if (value.aliases !== undefined && (!Array.isArray(value.aliases) || !value.aliases.every((alias) => typeof alias === "string"))) return err(new Error(`${id}: aliases must be an array of strings`));
  return ok(value as unknown as ModelRecord);
}

/**
 * Polityka pamięci podręcznej promptu. Nazwy rodzin oraz modeli są porównywane bez względu na
 * wielkość liter, a model spoza obu list pozostaje dozwolony. Pole `disabledFamilies` zawiera
 * rodziny z wyłączoną pamięcią podręczną, a pole `disabledModels` wyłączone modele.
 */
interface CachePolicy {
  readonly disabledFamilies: readonly string[];
  readonly disabledModels: readonly string[];
}

/**
 * Rozstrzygnięcie o pamięci podręcznej promptu. Pole `enabled` informuje o dopuszczeniu pamięci podręcznej,
 * pole `allow1h` o dopuszczeniu godzinnego prefiksu, a pole `reason` o przyczynie wyłączenia:
 * rekordzie modelu, rodzinie albo nazwie modelu.
 */
interface CacheDecision {
  readonly enabled: boolean;
  readonly allow1h: boolean;
  readonly reason: "record" | "family" | "model" | undefined;
}

/**
 * Opcje wyznaczania okna kontekstu. Pole `optIn1m` wyraża zgodę na okno rozszerzone, pole
 * `forcedWindow` wymusza konkretny rozmiar okna, a pole `disable1m` wyłącza okno rozszerzone.
 */
interface WindowOptions {
  readonly optIn1m?: boolean;
  readonly forcedWindow?: number;
  readonly disable1m?: boolean;
}

/**
 * Opcje wyznaczania limitu wyjścia. Pole `requested` zawiera żądaną wartość domyślną, a pole
 * `requestedUpper` żądaną wartość maksymalną.
 */
interface OutputOptions {
  readonly requested?: number;
  readonly requestedUpper?: number;
}

/**
 * Katalog modeli indeksujący rekordy modeli oraz ich aliasy. Udostępnia rozstrzyganie nazw
 * kanonicznych, wyznaczanie okien kontekstu i limitów wyjścia, rozstrzygnięcia o pamięci podręcznej oraz
 * wczytywanie katalogu z tekstu albo pliku.
 */
class ModelCatalog {
  readonly #records = new Map<string, ModelRecord>();
  readonly #aliases = new Map<string, string>();
  readonly #defaults: CatalogDefaults;

  /**
   * Tworzy katalog z zadanych rekordów oraz wartości domyślnych.
   *
   * @param records Rekordy modeli do zarejestrowania.
   * @param defaults Wartości domyślne katalogu.
   */
  constructor(records: readonly ModelRecord[], defaults: CatalogDefaults) {
    this.#defaults = defaults;
    for (const record of records) this.upsert(record);
  }

  /** Zwraca liczbę rekordów modeli zarejestrowanych w katalogu. */
  get size(): number {
    return this.#records.size;
  }

  /**
   * Dodaje albo zastępuje rekord modelu wraz z aktualizacją jego aliasów.
   *
   * @param record Rekord modelu do zarejestrowania.
   */
  upsert(record: ModelRecord): void {
    const previous = this.#records.get(record.id);
    if (previous?.aliases) for (const alias of previous.aliases) this.#aliases.delete(alias);
    this.#records.set(record.id, record);
    if (record.aliases) for (const alias of record.aliases) this.#aliases.set(alias, record.id);
  }

  /**
   * Usuwa rekord modelu oraz jego aliasy z katalogu.
   *
   * @param id Identyfikator rekordu do usunięcia.
   * @returns Wartość prawdziwa, gdy rekord istniał i został usunięty.
   */
  remove(id: string): boolean {
    const record = this.#records.get(id);
    if (!record) return false;
    if (record.aliases) for (const alias of record.aliases) this.#aliases.delete(alias);
    return this.#records.delete(id);
  }

  /**
   * Odczytuje rekord modelu po jego dokładnym identyfikatorze, bez rozstrzygania aliasów.
   *
   * @param id Identyfikator rekordu.
   * @returns Rekord modelu albo wartość `undefined`, gdy nie istnieje.
   */
  get(id: string): ModelRecord | undefined {
    return this.#records.get(id);
  }

  /**
   * Wyznacza nazwę kanoniczną modelu na podstawie identyfikatora albo aliasu.
   *
   * @param idOrAlias Identyfikator modelu albo alias.
   * @returns Nazwa kanoniczna albo wartość `undefined`, gdy nazwa nie jest znana.
   */
  canonical(idOrAlias: string): string | undefined {
    if (this.#records.has(idOrAlias)) return idOrAlias;
    return this.#aliases.get(idOrAlias);
  }

  /**
   * Rozstrzyga rekord modelu na podstawie identyfikatora albo aliasu.
   *
   * @param idOrAlias Identyfikator modelu albo alias.
   * @returns Rekord modelu albo wartość `undefined`, gdy modelu nie ma w katalogu.
   */
  resolve(idOrAlias: string): ModelRecord | undefined {
    const id = this.canonical(idOrAlias);
    return id === undefined ? undefined : this.#records.get(id);
  }

  /**
   * Zwraca cennik modelu rozstrzygniętego po identyfikatorze albo aliasie.
   *
   * @param idOrAlias Identyfikator modelu albo alias.
   * @returns Cennik modelu albo wartość `undefined`, gdy modelu nie ma w katalogu.
   */
  pricingOf(idOrAlias: string): ModelPricing | undefined {
    return this.resolve(idOrAlias)?.pricing;
  }

  /**
   * Rozstrzyga o pamięci podręcznej promptu dla modelu zgodnie z polityką.
   *
   * @param idOrAlias Identyfikator modelu albo alias.
   * @param policy Polityka pamięci podręcznej z listami wyłączonych rodzin i modeli.
   * @returns Rozstrzygnięcie o pamięci podręcznej wraz z przyczyną ewentualnego wyłączenia.
   */
  cacheDecision(idOrAlias: string, policy: CachePolicy): CacheDecision {
    const record = this.resolve(idOrAlias);
    const lower = (value: string) => value.toLowerCase();
    const names = new Set([lower(idOrAlias), ...(record ? [lower(record.id), ...(record.aliases ?? []).map(lower)] : [])]);
    if (record && record.caps.promptCache === false) return { enabled: false, allow1h: false, reason: "record" };
    if (record && policy.disabledFamilies.map(lower).includes(lower(record.family))) return { enabled: false, allow1h: false, reason: "family" };
    if (policy.disabledModels.map(lower).some((name) => names.has(name))) return { enabled: false, allow1h: false, reason: "model" };
    return { enabled: true, allow1h: record ? record.caps.cache1h : false, reason: undefined };
  }

  /**
   * Zwraca rekordy modeli, opcjonalnie ograniczone do wskazanego statusu.
   *
   * @param status Opcjonalny status filtrujący rekordy.
   * @returns Rekordy modeli; wszystkie, gdy status pominięto.
   */
  list(status?: ModelStatus): readonly ModelRecord[] {
    const all = [...this.#records.values()];
    return status ? all.filter((record) => record.status === status) : all;
  }

  /**
   * Buduje tabelę cenników modeli indeksowaną ich identyfikatorami.
   *
   * @returns Odwzorowanie identyfikatorów modeli na ich cenniki.
   */
  pricingTable(): Record<string, ModelPricing> {
    const table: Record<string, ModelPricing> = {};
    for (const record of this.#records.values()) table[record.id] = record.pricing;
    return table;
  }

  /**
   * Wyznacza rozmiar okna kontekstu dla modelu.
   *
   * Wymuszony rozmiar okna ma pierwszeństwo. Model spoza katalogu otrzymuje okno długie, a przy
   * wyłączonym oknie rozszerzonym okno standardowe. Okno maksymalne jest stosowane wyłącznie przy
   * zgodzie oraz wsparciu okna rozszerzonego przez model.
   *
   * @param idOrAlias Identyfikator modelu albo alias.
   * @param options Opcje wyznaczania okna.
   * @returns Rozmiar okna kontekstu wyrażony liczbą tokenów.
   */
  contextWindowOf(idOrAlias: string, options: WindowOptions = {}): number {
    if (options.forcedWindow !== undefined && options.forcedWindow > 0) return options.forcedWindow;
    const record = this.resolve(idOrAlias);
    if (!record) return this.#windowWithoutRecord(idOrAlias, options.disable1m === true);
    const { window, maximumWindow, clampLongContextWithoutBeta } = record.contextWindow;
    if (maximumWindow === undefined) return window;
    if (options.optIn1m && record.caps.context1m) return maximumWindow;
    return clampLongContextWithoutBeta ? window : Math.min(window, maximumWindow);
  }

  /**
   * Zwraca okno zadeklarowane dla modelu w rekordzie albo w tabeli rodzin.
   *
   * @param idOrAlias Identyfikator modelu albo alias.
   * @returns Zadeklarowane okno kontekstu albo wartość `undefined`, gdy brak deklaracji.
   */
  declaredWindow(idOrAlias: string): ModelWindow | undefined {
    return this.resolve(idOrAlias)?.contextWindow ?? familyLimits(idOrAlias)?.window;
  }

  /**
   * Wyznacza limit tokenów wyjścia dla modelu.
   *
   * Limit pochodzi z rekordu modelu, a dla modelu spoza katalogu z grupy dawnych modeli albo z
   * wartości domyślnych. Żądana wartość jest ograniczana od góry limitem maksymalnym.
   *
   * @param idOrAlias Identyfikator modelu albo alias.
   * @param options Opcje wyznaczania limitu wyjścia.
   * @returns Limit tokenów wyjścia z wartością domyślną i maksymalną.
   */
  maxOutputOf(idOrAlias: string, options: OutputOptions = {}): MaxOutput {
    const record = this.resolve(idOrAlias);
    const name = this.canonical(idOrAlias) ?? idOrAlias;
    const legacy = this.#defaults.legacyOutputs.find((group) => group.models.includes(name));
    const family = familyLimits(name)?.output;
    const fallback: MaxOutput = family ?? (legacy ? { default: legacy.tokens, upper: legacy.tokens } : { default: this.#defaults.outputDefault, upper: this.#defaults.outputUpper });
    let { default: value, upper } = record ? record.maxOutput : fallback;
    if (options.requestedUpper !== undefined && options.requestedUpper >= this.#defaults.outputFloor) {
      upper = options.requestedUpper;
      value = Math.min(value, upper);
    }
    if (options.requested !== undefined && options.requested > 0) value = Math.min(options.requested, upper);
    return { default: value, upper };
  }

  /**
   * Wyznacza okno kontekstu dla modelu bez rekordu w katalogu. Stosowane jest okno rodziny albo okno
   * modelu nierozpoznanego, a wyłączone okno rozszerzone ogranicza wynik do okna standardowego.
   *
   * @param idOrAlias Identyfikator modelu albo alias.
   * @param disable1m Znacznik wyłączenia okna rozszerzonego.
   * @returns Rozmiar okna kontekstu wyrażony liczbą tokenów.
   */
  #windowWithoutRecord(idOrAlias: string, disable1m: boolean): number {
    const window = familyLimits(idOrAlias)?.window.window ?? this.#defaults.unknownWindow;
    return disable1m ? Math.min(window, this.#defaults.standardWindow) : window;
  }

  /**
   * Parsuje katalog modeli z tekstu w formacie JSON. Przyjmuje tablicę rekordów albo obiekt z polem
   * `models`; powtórzone identyfikatory modeli są odrzucane jako błąd.
   *
   * @param text Tekst katalogu w formacie JSON.
   * @param defaults Wartości domyślne katalogu.
   * @returns Wynik pomyślny z katalogiem albo wynik błędu z opisem naruszenia.
   */
  static parse(text: string, defaults: CatalogDefaults): Result<ModelCatalog, Error> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (failure) {
      return err(new Error("Model catalog: invalid JSON", { cause: failure }));
    }
    const list = isRecord(parsed) && Array.isArray(parsed.models) ? parsed.models : parsed;
    if (!Array.isArray(list)) return err(new Error("Model catalog: expected an array or an object with a models array"));
    const records: ModelRecord[] = [];
    const seen = new Set<string>();
    for (const [index, value] of list.entries()) {
      const result = validateRecord(value, index);
      if (!result.ok) return result;
      if (seen.has(result.value.id)) return err(new Error(`Model catalog: duplicate model id ${result.value.id}`));
      seen.add(result.value.id);
      records.push(result.value);
    }
    return ok(new ModelCatalog(records, defaults));
  }

  /**
   * Wczytuje katalog modeli z pliku.
   *
   * @param path Ścieżka pliku katalogu; pusta ścieżka daje katalog pusty.
   * @param defaults Wartości domyślne katalogu.
   * @returns Obietnica wyniku pomyślnego z katalogiem albo wyniku błędu z opisem naruszenia.
   */
  static async load(path: string, defaults: CatalogDefaults): Promise<Result<ModelCatalog, Error>> {
    if (path === "") return ok(new ModelCatalog([], defaults));
    try {
      return ModelCatalog.parse(await readFile(path, "utf8"), defaults);
    } catch (failure) {
      return err(new Error(`Model catalog: cannot read ${path}`, { cause: failure }));
    }
  }
}

/**
 * Wczytuje katalog modeli sesji z pliku wskazanego zmienną `DANACO_MODEL_CATALOG_PATH`. Brak
 * ścieżki daje katalog pusty korzystający z tabeli rodzin, a plik nieczytelny lub błędny daje
 * katalog pusty wraz z opisem błędu.
 *
 * @param env Źródło zmiennych środowiskowych służące do ustalenia ścieżki katalogu.
 * @returns Obietnica obiektu z katalogiem oraz opcjonalnym błędem wczytania.
 */
async function loadModelCatalog(env: EnvSource): Promise<{ catalog: ModelCatalog; error: Error | undefined }> {
  const config = resolveCoreConfig(env);
  const defaults = catalogDefaults(config);
  const loaded = await ModelCatalog.load(config.modelCatalogPath, defaults);
  if (loaded.ok) return { catalog: loaded.value, error: undefined };
  return { catalog: new ModelCatalog([], defaults), error: loaded.error };
}

export { FAMILY_LIMITS, ModelCatalog, catalogDefaults, familyLimits, loadModelCatalog, validateRecord, validatePricing };
export type { FamilyLimits, LegacyOutputGroup, CatalogDefaults, ModelCaps, ModelWindow, MaxOutput, ModelStatus, ModelRecord, WindowOptions, OutputOptions, CachePolicy, CacheDecision };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
