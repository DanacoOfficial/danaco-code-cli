// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł autokompaktacji. Odpowiada za wierne odwzorowanie pierwowzoru: odczyt zmiennej okna
// autokompaktacji z komunikatem diagnostycznym, rozwiązanie okna w kolejności źródeł, progi
// kompaktacji, ostrzeżenia i blokady, decyzję o przygotowaniu kompaktacji z wyprzedzeniem oraz
// tabelę bufora precompute.

import { memberName } from "../config/index.ts";
import type { CoreConfig } from "./keys.ts";

// --- Odczyt liczby tokenów z tekstu: notacja naukowa, separatory tysięcy, liczba całkowita ---
/**
 * Wzorzec notacji naukowej, np. `2e5`; wynik niecałkowity jest odrzucany jako NaN.
 */
const SCIENTIFIC_NOTATION = /^[+-]?(\d+(\.\d*)?|\.\d+)[eE][+-]?\d+$/;

/**
 * Wzorzec liczby z jednolitym separatorem tysięcy (podkreślenie, przecinek, spacja, spacja twarda
 * albo wąska), np. `200_000` lub `1,000,000`.
 */
const GROUPED_THOUSANDS = /^[+-]?\d{1,3}([_,\u00A0\u202F ])\d{3}(?:\1\d{3})*$/;

/**
 * Wszystkie znaki separatorów tysięcy usuwane przed odczytem liczby zgrupowanej.
 */
const THOUSANDS_SEPARATORS = /[_,\u00A0\u202F ]/g;

/**
 * Maksymalna długość tekstu, dla którego rozpoznawane są notacja naukowa i separatory tysięcy.
 */
const STRICT_NUMBER_MAX_LENGTH = 32;

/**
 * Odczytuje liczbę w notacji naukowej albo z separatorami tysięcy; zwraca `undefined`, gdy tekst
 * nie pasuje do żadnej z tych postaci albo jest dłuższy niż 32 znaki.
 */
function parseStrictNumber(text: string): number | undefined {
  if (text.length > STRICT_NUMBER_MAX_LENGTH) return undefined;
  if (SCIENTIFIC_NOTATION.test(text)) {
    const value = Number(text);
    return Number.isInteger(value) ? value : Number.NaN;
  }
  if (GROUPED_THOUSANDS.test(text)) return Number.parseInt(text.replace(THOUSANDS_SEPARATORS, ""), 10);
  return undefined;
}

/**
 * Odczytuje liczbę całkowitą jak pierwowzór: najpierw postać ścisła, w przeciwnym razie
 * `parseInt` z bazą 10, który odczytuje wiodące cyfry i ignoruje resztę tekstu.
 */
function parseLooseInteger(raw: string): number {
  const text = raw.trim();
  return parseStrictNumber(text) ?? Number.parseInt(text, 10);
}

// --- Zmienna okna autokompaktacji: wynik odczytu i komunikat dla operatora ---
/**
 * Wynik odczytu rozmiaru okna: brak użytecznej wartości, poniżej minimum (z zaokrągloną liczbą
 * tokenów, najwyżej minimum minus jeden), powyżej maksimum albo w zakresie z informacją, czy podano
 * przyrostek `k`/`m`.
 */
type WindowSizeParse =
  | { readonly kind: "unusable" }
  | { readonly kind: "below_minimum"; readonly tokens: number }
  | { readonly kind: "above_maximum" }
  | { readonly kind: "in_range"; readonly tokens: number; readonly suffixed: boolean };

/**
 * Odczytuje rozmiar okna. Przyrostek `m` mnoży przez milion, `k` przez tysiąc; bez przyrostka
 * liczba jest czytana jak w pierwowzorze. W trybie `bareThousands` liczba bez przyrostka
 * w przedziale konfiguracji (domyślnie 100–1000) jest traktowana jako tysiące. Wartość NaN albo
 * mniejsza od 1 jest bezużyteczna.
 */
function parseWindowSize(raw: string, bareThousands: boolean, config: CoreConfig): WindowSizeParse {
  const text = raw.trim();
  const suffix = text.slice(-1).toLowerCase();
  const multiplier = suffix === "m" ? 1e6 : suffix === "k" ? 1000 : undefined;
  const parsed = multiplier === undefined ? parseLooseInteger(text) : Number.parseFloat(text) * multiplier;
  const value = bareThousands && multiplier === undefined && parsed >= config.bareThousandsMin && parsed <= config.bareThousandsMax ? parsed * 1000 : parsed;
  if (Number.isNaN(value) || value < 1) return { kind: "unusable" };
  if (value < config.windowMinTokens) return { kind: "below_minimum", tokens: Math.min(config.windowMinTokens - 1, Math.round(value)) };
  if (value > config.windowMaxTokens) return { kind: "above_maximum" };
  return { kind: "in_range", tokens: Math.round(value), suffixed: multiplier !== undefined };
}

/**
 * Okno ze zmiennej operatora: w zakresie liczba tokenów, poniżej minimum minimum, powyżej maksimum
 * maksimum; brak zmiennej albo wartość bezużyteczna dają `undefined`.
 */
function windowFromVariable(raw: string | undefined, config: CoreConfig): number | undefined {
  if (raw === undefined) return undefined;
  const parse = parseWindowSize(raw, false, config);
  switch (parse.kind) {
    case "in_range":
      return parse.tokens;
    case "below_minimum":
      return config.windowMinTokens;
    case "above_maximum":
      return config.windowMaxTokens;
    case "unusable":
      return undefined;
  }
}

/**
 * Przycina tekst do podanej liczby jednostek kodu, usuwając osieroconą połowę znaku
 * dwujednostkowego na końcu.
 */
function truncateUnits(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const last = head.charCodeAt(max - 1);
  return last >= 0xd800 && last <= 0xdbff ? head.slice(0, -1) : head;
}

/**
 * Znaki dozwolone w podglądzie wartości zmiennej; każdy ciąg innych znaków zamieniany jest na `?`.
 */
const PREVIEW_DISALLOWED = /[^\w.,+ $%{}=;-]+/g;

/**
 * Komunikat dla wartości spoza zakresu albo bezużytecznej, w brzmieniu pierwowzoru z nazwą
 * zmiennej Danaco: podgląd wartości w cudzysłowie (przycięty z wielokropkiem), skutek i wskazówka
 * zakresu. Dla wartości w zakresie zwraca `null`.
 */
function windowVariableNotice(raw: string | undefined, config: CoreConfig): string | null {
  if (raw === undefined) return null;
  const parse = parseWindowSize(raw, false, config);
  if (parse.kind === "in_range") return null;
  const name = memberName("CONTEXT", "AUTO_COMPACT_WINDOW");
  const preview = truncateUnits(raw, config.windowEnvPreviewChars).replace(PREVIEW_DISALLOWED, "?");
  const quoted = `${name}="${preview}${raw.length > config.windowEnvPreviewChars ? "…" : ""}"`;
  const minimum = `${config.windowMinTokens / 1000}k`;
  const maximum = `${config.windowMaxTokens / 1e6}M`;
  const hint = `Set it to a size from ${minimum} to ${maximum}, such as 200k or 200000, or unset it.`;
  switch (parse.kind) {
    case "below_minimum":
      return `${quoted} reads as ${parse.tokens.toLocaleString("en-US")} ${parse.tokens === 1 ? "token" : "tokens"}, so Danaco Code treats it as the ${minimum} minimum. ${hint}`;
    case "above_maximum":
      return `${quoted} is too large, so Danaco Code treats it as the ${maximum} maximum. ${hint}`;
    case "unusable":
      return `${quoted} isn't a usable size, so Danaco Code ignores it. ${hint}`;
  }
}

// --- Dane modelu i ustawienia potrzebne do rozwiązania okna ---
/**
 * Okno zadeklarowane przez serwer dla modelu i okno, w które silnik wierzy po korektach.
 */
interface ServedWindow {
  readonly declared: number;
  readonly believed: number;
}

/**
 * Okno z danych klienta (ustawiane zdalnie) i informacja, czy zastępuje ono domyślne okna modelu.
 */
interface ClientDataWindow {
  readonly window: number | null;
  readonly replacesDefault: boolean;
}

/**
 * Opis modelu dla rozwiązania okna: okno kontekstu, klucz ustawień, okna bez opcji 1M (z API i dla
 * długiego kontekstu), okno serwera, rozpoznanie modelu, honorowanie opcji 1M, okno z danych
 * klienta, wyniki eksperymentu i domyślnych powierzchni oraz blokada kredytów długiego kontekstu.
 * Pola opcjonalne nieobecne oznaczają brak danego źródła.
 */
interface ModelWindowInfo {
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly settingsKey: string;
  readonly apiContextWindowWithoutOptIn: number;
  readonly longContextWindowWithoutOptIn: number;
  readonly servedWindow?: ServedWindow;
  readonly recognized: boolean;
  readonly optIn1mHonored: boolean;
  readonly clientData?: ClientDataWindow;
  readonly experimentWindow?: number;
  readonly surfaceDefaultWindow?: number;
  readonly longContextCreditsBlocked?: boolean;
  readonly providerInferenceProfile?: boolean;
}

/**
 * Ustawienie okna: liczba, `auto`, mapa per model z wartością domyślną albo sufit nałożony na inne
 * ustawienie (np. z definicji agenta).
 */
type WindowSetting =
  | number
  | "auto"
  | { readonly byModel: Readonly<Record<string, number | "auto">>; readonly default?: number | "auto" }
  | { readonly ceiling: number; readonly inner: WindowSetting | undefined }
  | undefined;

/**
 * Źródło rozwiązanego okna w nazwach pierwowzoru.
 */
type WindowSource = "env" | "settings" | "clientdata" | "experiment" | "model-default" | "unknown-model" | "auto";

/**
 * Wynik rozwiązania: okno użyte (najwyżej okno modelu), wartość skonfigurowana i źródło.
 */
interface WindowResolution {
  readonly window: number;
  readonly configured: number;
  readonly source: WindowSource;
}

/**
 * Sprawdza, czy ustawienie jest sufitem nałożonym na inne ustawienie.
 */
function isCeiling(setting: WindowSetting): setting is { readonly ceiling: number; readonly inner: WindowSetting | undefined } {
  return typeof setting === "object" && setting !== null && "ceiling" in setting;
}

// --- Rozwiązanie okna autokompaktacji w kolejności źródeł pierwowzoru ---
/**
 * Rozwiązuje okno: sufit (ustawienie wewnętrzne, a gdy przekracza sufit, sufit ze źródłem
 * `settings`), zmienna operatora, ustawienie per model albo domyślne (pomijane, gdy `auto`),
 * a potem źródła domyślne modelu. `autocompactEnabled` odpowiada przełącznikowi autokompaktacji.
 */
function resolveAutoCompactWindow(model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig, autocompactEnabled: boolean = config.autoCompactEnabled): WindowResolution {
  const window = model.contextWindow;
  if (isCeiling(setting)) {
    const inner = resolveAutoCompactWindow(model, setting.inner, config, autocompactEnabled);
    if (inner.window <= setting.ceiling) return inner;
    return { window: Math.min(window, setting.ceiling), configured: setting.ceiling, source: "settings" };
  }
  const fromVariable = windowFromVariable(config.autoCompactWindow, config);
  if (fromVariable !== undefined) return { window: Math.min(window, fromVariable), configured: fromVariable, source: "env" };
  const configured = typeof setting !== "object" ? setting : Object.hasOwn(setting.byModel, model.settingsKey) ? setting.byModel[model.settingsKey] : setting.default;
  if (configured !== undefined && configured !== "auto") return { window: Math.min(window, configured), configured, source: "settings" };
  return resolveDefaultWindow(model, config, autocompactEnabled);
}

/**
 * Okna domyślne w kolejności pierwowzoru: dane klienta (gdy autokompaktacja włączona), eksperyment,
 * domyślne modelu przy wyłączonym 1M albo zablokowanych kredytach długiego kontekstu (tylko dla
 * okien poniżej długiego), domyślne powierzchni, okno mniejsze niż okno API bez opcji 1M, długi
 * kontekst bez opcji 1M, nierozpoznany model i na końcu `auto`.
 */
function resolveDefaultWindow(model: ModelWindowInfo, config: CoreConfig, enabled: boolean): WindowResolution {
  const window = model.contextWindow;
  const clientData = enabled ? (model.clientData ?? { window: null, replacesDefault: false }) : { window: null, replacesDefault: false };
  const capped = (value: number, source: WindowSource): WindowResolution => ({ window: Math.min(window, value), configured: value, source });
  if (clientData.window !== null) return capped(clientData.window, "clientdata");
  if (model.experimentWindow !== undefined) return capped(model.experimentWindow, "experiment");
  const servedDeclared = model.servedWindow?.declared ?? 0;
  const defaultCap =
    config.disable1mContext && Math.max(model.apiContextWindowWithoutOptIn, servedDeclared) > config.disabled1mWindowTokens
      ? config.disabled1mWindowTokens
      : model.longContextCreditsBlocked === true
        ? config.standardWindowTokens
        : undefined;
  if (defaultCap !== undefined && window < config.longWindowTokens) return capped(defaultCap, "model-default");
  const surfaceDefault = clientData.replacesDefault || !enabled ? undefined : model.surfaceDefaultWindow;
  if (surfaceDefault !== undefined) return capped(surfaceDefault, "model-default");
  const whole: (source: WindowSource) => WindowResolution = (source) => ({ window, configured: window, source });
  if (window < model.apiContextWindowWithoutOptIn) return whole("model-default");
  if (model.longContextWindowWithoutOptIn > 0 && window >= model.longContextWindowWithoutOptIn && !clientData.replacesDefault && enabled) return whole("model-default");
  if (enabled && !config.disableUnknownModelWindowEnforcement && isUnknownModelWindow(model)) return whole("unknown-model");
  return whole("auto");
}

/**
 * Okno nierozpoznanego modelu: opcja 1M nieuhonorowana, model nie jest profilem dostawcy, okno
 * serwera nieznane albo skorygowane i model nierozpoznany.
 */
function isUnknownModelWindow(model: ModelWindowInfo): boolean {
  return (
    !model.optIn1mHonored &&
    model.providerInferenceProfile !== true &&
    (model.servedWindow === undefined || model.servedWindow.believed !== model.servedWindow.declared) &&
    !model.recognized
  );
}

/**
 * Sprawdza, czy okno pochodzi ze źródła innego niż `auto` (ustawione jawnie albo domyślnie).
 */
function hasConfiguredWindow(model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig): boolean {
  return resolveAutoCompactWindow(model, setting, config).source !== "auto";
}

// --- Opcje progów: włączenie, bufor precompute i nadpisania testowe ---
/**
 * Opcje progów w kształcie pierwowzoru: włączenie autokompaktacji, ułamek bufora precompute,
 * procentowe nadpisanie progu i bezwzględne nadpisanie progu blokady.
 */
interface ThresholdOptions {
  readonly enabled: boolean;
  readonly precomputeBufferFraction: number;
  readonly testPctOverride: number | undefined;
  readonly testBlockingOverride: number | undefined;
}

/**
 * Wiersz tabeli bufora precompute: okno i ułamki dla trybu interaktywnego oraz SDK.
 */
interface PrecomputeTableRow {
  readonly windowSize: number;
  readonly repl: number;
  readonly sdk: number;
}

/**
 * Tabela bufora precompute: wiersze dla konkretnych okien i wiersz domyślny.
 */
interface PrecomputeTable {
  readonly entries: readonly PrecomputeTableRow[];
  readonly defaultEntry: { readonly repl: number; readonly sdk: number } | null;
}

/**
 * Wynik wyboru ułamka bufora i jego źródło: wartość skalarna, tabela błędna, dokładne trafienie,
 * wiersz domyślny albo brak dopasowania.
 */
interface PrecomputeFraction {
  readonly fraction: number;
  readonly source: "scalar" | "malformed" | "table_exact" | "table_default" | "table_no_match";
  readonly matchedWindowKey?: number;
}

/**
 * Sprawdza, czy wartość jest ułamkiem z przedziału [0, 1); w przeciwnym razie `null`.
 */
function fractionOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1 ? value : null;
}

/**
 * Parsuje tabelę bufora z obiektu `{ "<okno>": {repl, sdk}, default: {repl, sdk} }`. Klucz
 * niebędący dodatnią liczbą całkowitą, wiersz z ułamkiem spoza [0, 1) albo pusta tabela dają
 * `null` (tabela błędna).
 */
function parsePrecomputeTable(raw: unknown): PrecomputeTable | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const entries: PrecomputeTableRow[] = [];
  let defaultEntry: { repl: number; sdk: number } | null = null;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) return null;
    const row = value as Record<string, unknown>;
    const repl = fractionOrNull(row.repl);
    const sdk = fractionOrNull(row.sdk);
    if (repl === null || sdk === null) return null;
    if (key === "default") {
      defaultEntry = { repl, sdk };
      continue;
    }
    const windowSize = Number(key);
    if (!Number.isSafeInteger(windowSize) || windowSize <= 0) return null;
    entries.push({ windowSize, repl, sdk });
  }
  if (entries.length === 0 && defaultEntry === null) return null;
  return { entries, defaultEntry };
}

/**
 * Wybiera ułamek bufora precompute: bez tabeli wartość skalarna z konfiguracji; tabela błędna daje
 * wartość skalarną ze źródłem `malformed`; dalej wiersz dla okna, wiersz domyślny albo wartość
 * skalarna przy braku dopasowania. Tryb `sdk` wybiera kolumnę SDK, każdy inny kolumnę interaktywną.
 */
function precomputeFraction(rawTable: unknown, window: number, surface: "repl" | "sdk", config: CoreConfig): PrecomputeFraction {
  const scalar = fractionOrNull(config.precomputeBufferFraction) ?? 0;
  if (rawTable === null || rawTable === undefined) return { fraction: scalar, source: "scalar" };
  const table = parsePrecomputeTable(rawTable);
  if (table === null) return { fraction: scalar, source: "malformed" };
  const exact = table.entries.find((entry) => entry.windowSize === window);
  if (exact) return { fraction: exact[surface], source: "table_exact", matchedWindowKey: exact.windowSize };
  if (table.defaultEntry) return { fraction: table.defaultEntry[surface], source: "table_default" };
  return { fraction: scalar, source: "table_no_match" };
}

/**
 * Buduje opcje progów: włączenie z konfiguracji, ułamek bufora (z tabeli albo skalarny),
 * procentowe nadpisanie progu (liczba zmiennoprzecinkowa) i nadpisanie blokady (liczba całkowita
 * odczytywana jak w pierwowzorze).
 */
function thresholdOptions(config: CoreConfig, fraction: number = config.precomputeBufferFraction): ThresholdOptions {
  const pct = config.autoCompactPct === undefined ? undefined : Number.parseFloat(config.autoCompactPct);
  const blocking = config.blockingLimitOverride === undefined ? undefined : parseLooseInteger(config.blockingLimitOverride);
  return { enabled: config.autoCompactEnabled, precomputeBufferFraction: fraction, testPctOverride: pct, testBlockingOverride: blocking };
}

// --- Progi okna: próg kompaktacji, bufor precompute, okno efektywne ---
/**
 * Próg kompaktacji dla okna efektywnego: okno minus zapas na podsumowanie; przy poprawnym
 * nadpisaniu procentowym (0–100] mniejsza z wartości: procent okna albo okno minus zapas.
 */
function compactThreshold(effective: number, options: ThresholdOptions, config: CoreConfig): number {
  const headroom = effective - config.compactHeadroomTokens;
  const pct = options.testPctOverride;
  if (pct !== undefined && !Number.isNaN(pct) && pct > 0 && pct <= 100) return Math.min(Math.floor(effective * (pct / 100)), headroom);
  return headroom;
}

/**
 * Próg przygotowania kompaktacji z wyprzedzeniem: okno minus bufor precompute, najwyżej próg
 * kompaktacji.
 */
function precomputeThreshold(effective: number, options: ThresholdOptions, config: CoreConfig): number {
  return Math.min(effective - Math.round(effective * options.precomputeBufferFraction), compactThreshold(effective, options, config));
}

/**
 * Okno efektywne autokompaktacji: rozwiązane okno minus zapas na odpowiedź (mniejszy z limitu
 * wyjścia i zapasu z konfiguracji). Ustawienie okna brane jest pod uwagę tylko przy włączonej
 * autokompaktacji.
 */
function effectiveAutoCompactWindow(model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig): number {
  const reserve = Math.min(model.maxOutputTokens, config.outputReserveTokens);
  return resolveAutoCompactWindow(model, config.autoCompactEnabled ? setting : undefined, config).window - reserve;
}

/**
 * Okno efektywne modelu: pełne okno kontekstu modelu minus zapas na odpowiedź; podstawa progu
 * blokady.
 */
function effectiveModelWindow(model: Pick<ModelWindowInfo, "contextWindow" | "maxOutputTokens">, config: CoreConfig): number {
  return model.contextWindow - Math.min(model.maxOutputTokens, config.outputReserveTokens);
}

// --- Poziom zapełnienia: ok, ostrzeżenie, kompaktacja, blokada ---
/**
 * Poziom zapełnienia; `pctLeft` (procent miejsca do progu) pojawia się tylko przy poziomach innych
 * niż `ok`, jak w pierwowzorze.
 */
type ContextLevelReport =
  | { readonly level: "ok" }
  | { readonly level: "warn" | "compact" | "blocked"; readonly pctLeft: number };

/**
 * Wylicza poziom dla zużytych tokenów: próg kompaktacji (podany albo wyliczony), granica liczona
 * od progu przy włączonej autokompaktacji albo od okna, ostrzeżenie o zapas ostrzeżenia przed
 * granicą, blokada z nadpisania albo okna modelu minus zapas blokady.
 */
function contextLevel(usedTokens: number, effective: number, options: ThresholdOptions, config: CoreConfig, modelEffective: number = effective, threshold?: number): ContextLevelReport {
  const compactAt = threshold ?? compactThreshold(effective, options, config);
  const limit = options.enabled ? compactAt : effective;
  const warnAt = limit - config.warnGapTokens;
  const override = options.testBlockingOverride;
  const blockedAt = override !== undefined && !Number.isNaN(override) && override > 0 ? override : modelEffective - config.blockedGapTokens;
  const pctLeft = Math.max(0, Math.round(((limit - usedTokens) / limit) * 100));
  if (usedTokens >= blockedAt) return { level: "blocked", pctLeft };
  if (options.enabled && usedTokens >= compactAt) return { level: "compact", pctLeft };
  if (usedTokens >= warnAt) return { level: "warn", pctLeft };
  return { level: "ok" };
}

/**
 * Nadpisanie okna z definicji agenta: okno efektywne, włączenie i próg.
 */
interface AgentWindowOverride {
  readonly effectiveWindow: number;
  readonly enabled: boolean;
  readonly threshold: number;
}

/**
 * Poziom zapełnienia dla modelu: z nadpisaniem agenta liczony na jego oknie i progu (bufor
 * domyślny, bez nadpisań testowych), w przeciwnym razie na oknie efektywnym autokompaktacji
 * z blokadą liczoną od okna modelu.
 */
function modelContextLevel(usedTokens: number, model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig, agent?: AgentWindowOverride): ContextLevelReport {
  const modelEffective = effectiveModelWindow(model, config);
  if (agent !== undefined) {
    const options: ThresholdOptions = { enabled: agent.enabled, precomputeBufferFraction: config.precomputeBufferFraction, testPctOverride: undefined, testBlockingOverride: undefined };
    return contextLevel(usedTokens, agent.effectiveWindow, options, config, modelEffective, agent.threshold);
  }
  return contextLevel(usedTokens, effectiveAutoCompactWindow(model, setting, config), thresholdOptions(config), config, modelEffective);
}

/**
 * Próg autokompaktacji dla modelu (okno efektywne autokompaktacji, nadpisania z konfiguracji).
 */
function autoCompactThreshold(model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig): number {
  return compactThreshold(effectiveAutoCompactWindow(model, setting, config), thresholdOptions(config), config);
}

// --- Decyzja o przygotowaniu kompaktacji z wyprzedzeniem ---
/**
 * Opcje decyzji: tor (`main` ogranicza próg tokenami uzbrojenia z konfiguracji), tokeny
 * oczekujące na dodanie i surowa tabela bufora precompute.
 */
interface PrecomputeOptions {
  readonly lane?: string;
  readonly pendingTokens?: number;
  readonly surface?: "repl" | "sdk";
  readonly table?: unknown;
}

/**
 * Rozstrzyga, czy przygotować kompaktację: próg to mniejszy z progu precompute i (dla toru `main`)
 * tokenów uzbrojenia. Gdy okno ma źródło `auto`, decyduje samo zużycie. W przeciwnym razie okno
 * mniejsze niż okno standardowe wyklucza przygotowanie, a do zużycia dolicza się tokeny oczekujące.
 */
function shouldPrecompute(usedTokens: number, model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig, options: PrecomputeOptions = {}): boolean {
  const effectiveSetting = config.autoCompactEnabled ? setting : undefined;
  const effective = effectiveAutoCompactWindow(model, setting, config);
  const fraction = precomputeFraction(options.table, resolveAutoCompactWindow(model, effectiveSetting, config).window, options.surface ?? "repl", config).fraction;
  const thresholdBase = precomputeThreshold(effective, thresholdOptions(config, fraction), config);
  const arm = (options.lane ?? "main") === "main" && config.precomputeArmTokens !== undefined ? Number(config.precomputeArmTokens) : Number.POSITIVE_INFINITY;
  const threshold = Math.min(thresholdBase, Number.isNaN(arm) ? Number.POSITIVE_INFINITY : arm);
  if (!hasConfiguredWindow(model, setting, config)) return usedTokens >= threshold;
  if (resolveAutoCompactWindow(model, effectiveSetting, config).window < config.standardWindowTokens) return false;
  return usedTokens + (options.pendingTokens ?? 0) >= threshold;
}

export {
  parseLooseInteger,
  parseWindowSize,
  windowFromVariable,
  windowVariableNotice,
  resolveAutoCompactWindow,
  isUnknownModelWindow,
  hasConfiguredWindow,
  parsePrecomputeTable,
  precomputeFraction,
  thresholdOptions,
  compactThreshold,
  precomputeThreshold,
  effectiveAutoCompactWindow,
  effectiveModelWindow,
  contextLevel,
  modelContextLevel,
  autoCompactThreshold,
  shouldPrecompute,
};
export type {
  WindowSizeParse,
  ServedWindow,
  ClientDataWindow,
  ModelWindowInfo,
  WindowSetting,
  WindowSource,
  WindowResolution,
  ThresholdOptions,
  PrecomputeTableRow,
  PrecomputeTable,
  PrecomputeFraction,
  ContextLevelReport,
  AgentWindowOverride,
  PrecomputeOptions,
};
