// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: autocompact (sektor core Danaco Code).
// Odpowiedzialność: moduł wyznacza okno automatycznej kompaktacji oraz progi kompaktacji i
//   wstępnego przygotowania na podstawie konfiguracji oraz danych modelu. Udostępnia również
//   parsowanie rozmiarów okna z tekstu oraz komunikaty wyjaśniające wartości spoza zakresu. Poziom
//   zajętości okna wyznacza moduł context-window.
// Zależności: procedura `memberName` z modułu konfiguracji oraz typ `CoreConfig` z modułu
//   konfiguracji rdzenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { memberName } from "../config/index.ts";
import type { CoreConfig } from "./keys.ts";

/** Wyrażenie regularne rozpoznające notację naukową, na przykład `2e5`; wynik niecałkowity jest odrzucany jako NaN. */
const SCIENTIFIC_NOTATION = /^[+-]?(\d+(\.\d*)?|\.\d+)[eE][+-]?\d+$/;

const GROUPED_THOUSANDS = /^[+-]?\d{1,3}([_,\u00A0\u202F ])\d{3}(?:\1\d{3})*$/;

const THOUSANDS_SEPARATORS = /[_,\u00A0\u202F ]/g;

const STRICT_NUMBER_MAX_LENGTH = 32;

/** Tekst dłuższy niż 32 znaki lub niepasujący do żadnej postaci daje `undefined`. */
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
 * Parsuje liczbę całkowitą z tekstu, dopuszczając postać ścisłą oraz zapis z separatorami tysięcy.
 *
 * @param raw Tekst wejściowy; białe znaki na końcach są pomijane.
 * @returns Sparsowana liczba całkowita albo wynik standardowego parsowania dziesiętnego.
 */
function parseLooseInteger(raw: string): number {
  const text = raw.trim();
  return parseStrictNumber(text) ?? Number.parseInt(text, 10);
}

/**
 * Wynik parsowania rozmiaru okna z tekstu: `unusable` wartość nieużyteczna, `below_minimum`
 * wartość poniżej minimum wraz z odczytaną liczbą tokenów, `above_maximum` wartość powyżej
 * maksimum, `in_range` wartość w zakresie wraz z liczbą tokenów i znacznikiem użycia przyrostka.
 */
type WindowSizeParse =
  | { readonly kind: "unusable" }
  | { readonly kind: "below_minimum"; readonly tokens: number }
  | { readonly kind: "above_maximum" }
  | { readonly kind: "in_range"; readonly tokens: number; readonly suffixed: boolean };

/**
 * Przyrostek `m` oznacza miliony, a `k` tysiące. W trybie `bareThousands` liczba bez przyrostka
 * z przedziału konfiguracji (domyślnie 100–1000) oznacza tysiące. Wartość NaN lub mniejsza od 1
 * jest bezużyteczna.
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
 * Wyznacza rozmiar okna na podstawie wartości zmiennej konfiguracyjnej.
 *
 * @param raw Wartość zmiennej albo `undefined`.
 * @param config Konfiguracja rdzenia dostarczająca granic zakresu okna.
 * @returns Liczba tokenów okna; wartość graniczna dla wartości spoza zakresu; `undefined` dla
 *   wartości nieużytecznej albo braku zmiennej.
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

/** Przycięcie nie zostawia na końcu połowy znaku dwujednostkowego. */
function truncateUnits(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const last = head.charCodeAt(max - 1);
  return last >= 0xd800 && last <= 0xdbff ? head.slice(0, -1) : head;
}

const PREVIEW_DISALLOWED = /[^\w.,+ $%{}=;-]+/g;

/**
 * Nazwa zmiennej dawnego progu kompaktacji wyrażonego w tokenach. Próg jest obecnie wyznaczany z
 * okna kontekstu modelu, a zmienna jest utrzymywana wyłącznie na potrzeby komunikatu informującego
 * o jej dezaktualizacji.
 */
const LEGACY_THRESHOLD = memberName("ENGINE", "AUTO_COMPACT_TOKENS");

/**
 * Buduje komunikat informujący, że zmienna dawnego progu kompaktacji nie jest już odczytywana.
 *
 * @param env Zmienne środowiskowe, z których odczytywana jest zmienna dawnego progu.
 * @param config Konfiguracja rdzenia sterująca długością podglądu wartości.
 * @returns Komunikat, gdy zmienna jest ustawiona i niepusta; w przeciwnym razie wartość `null`.
 */
function legacyThresholdNotice(env: Readonly<Record<string, string | undefined>>, config: CoreConfig): string | null {
  const raw = env[LEGACY_THRESHOLD];
  if (raw === undefined || raw.trim() === "") return null;
  const preview = truncateUnits(raw, config.windowEnvPreviewChars).replace(PREVIEW_DISALLOWED, "?");
  return `${LEGACY_THRESHOLD}="${preview}" is no longer read: the auto-compact threshold comes from the model context window, ${memberName("CONTEXT", "AUTO_COMPACT_WINDOW")} and ${memberName("CONTEXT", "AUTO_COMPACT_PCT")}. Unset it and set one of those instead.`;
}

/**
 * Buduje komunikat wyjaśniający sposób potraktowania wartości zmiennej okna automatycznej
 * kompaktacji, gdy wartość wykracza poza dopuszczalny zakres.
 *
 * @param raw Wartość zmiennej okna albo `undefined`.
 * @param config Konfiguracja rdzenia dostarczająca granic zakresu oraz długości podglądu.
 * @returns Komunikat dla wartości spoza zakresu albo wartość `null`, gdy wartość mieści się w
 *   zakresie lub zmienna nie jest ustawiona.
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

/**
 * Okno zadeklarowane przez usługę obsługującą model. Pole `declared` zawiera wartość zadeklarowaną,
 * a pole `believed` wartość przyjętą przez klienta; ich rozbieżność wskazuje model nierozpoznany.
 */
interface ServedWindow {
  readonly declared: number;
  readonly believed: number;
}

/**
 * Okno pochodzące z danych klienta. Pole `window` zawiera rozmiar okna albo wartość `null` przy
 * jego braku, a pole `replacesDefault` informuje, czy wartość ta zastępuje okno domyślne modelu.
 */
interface ClientDataWindow {
  readonly window: number | null;
  readonly replacesDefault: boolean;
}

/**
 * Pełna informacja o oknie kontekstu modelu wykorzystywana przy rozstrzyganiu okna automatycznej
 * kompaktacji. Obejmuje rozmiar okna, limit wyjścia, klucz ustawień, okna wyznaczone bez opcji
 * rozszerzonego kontekstu, okno usługi, znaczniki rozpoznania modelu oraz honorowania opcji
 * rozszerzonego kontekstu, a także opcjonalne dane klienta, eksperymentu i powierzchni.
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
 * Ustawienie okna kontekstu. Może być liczbą tokenów, wartością `auto`, odwzorowaniem modeli na
 * wartości z wartością domyślną, ustawieniem z sufitem ograniczającym ustawienie wewnętrzne albo
 * wartością nieokreśloną.
 */
type WindowSetting =
  | number
  | "auto"
  | { readonly byModel: Readonly<Record<string, number | "auto">>; readonly default?: number | "auto" }
  | { readonly ceiling: number; readonly inner: WindowSetting | undefined }
  | undefined;

/**
 * Źródło rozstrzygniętego okna kontekstu: zmienna środowiskowa, ustawienie, dane klienta,
 * eksperyment, wartość domyślna modelu, model nierozpoznany albo tryb automatyczny.
 */
type WindowSource = "env" | "settings" | "clientdata" | "experiment" | "model-default" | "unknown-model" | "auto";

/**
 * Wynik rozstrzygnięcia okna kontekstu. Pole `window` zawiera rozmiar okna po ograniczeniu do okna
 * modelu, pole `configured` wartość przed ograniczeniem, a pole `source` źródło rozstrzygnięcia.
 */
interface WindowResolution {
  readonly window: number;
  readonly configured: number;
  readonly source: WindowSource;
}

function isCeiling(setting: WindowSetting): setting is { readonly ceiling: number; readonly inner: WindowSetting | undefined } {
  return typeof setting === "object" && setting !== null && "ceiling" in setting;
}

/**
 * Rozstrzyga okno automatycznej kompaktacji, sprawdzając źródła w kolejności: sufit ustawienia,
 * zmienna operatora, ustawienie modelu, a następnie wartość domyślna modelu.
 *
 * @param model Informacja o oknie kontekstu modelu.
 * @param setting Ustawienie okna kontekstu.
 * @param config Konfiguracja rdzenia.
 * @param autocompactEnabled Znacznik włączenia automatycznej kompaktacji; domyślnie z konfiguracji.
 * @returns Wynik rozstrzygnięcia okna wraz ze źródłem.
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

// Kolejność rozstrzygania okna domyślnego: dane klienta, eksperyment, wartość domyślna modelu i
// powierzchni, okno interfejsu bez opcji rozszerzonego kontekstu, długi kontekst bez tej opcji,
// model nierozpoznany oraz tryb automatyczny.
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
 * Ocenia, czy okno modelu należy traktować jako okno modelu nierozpoznanego.
 *
 * @param model Informacja o oknie kontekstu modelu.
 * @returns Wartość prawdziwa, gdy model nie jest rozpoznany i nie spełnia warunków honorowania
 *   okna rozszerzonego.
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
 * Ocenia, czy okno kontekstu zostało jawnie skonfigurowane, a nie wyznaczone w trybie automatycznym.
 *
 * @param model Informacja o oknie kontekstu modelu.
 * @param setting Ustawienie okna kontekstu.
 * @param config Konfiguracja rdzenia.
 * @returns Wartość prawdziwa, gdy źródło rozstrzygniętego okna jest inne niż tryb automatyczny.
 */
function hasConfiguredWindow(model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig): boolean {
  return resolveAutoCompactWindow(model, setting, config).source !== "auto";
}

/**
 * Opcje wyznaczania progów. Pole `enabled` informuje o włączeniu automatycznej kompaktacji, pole
 * `precomputeBufferFraction` zawiera ułamek bufora wstępnego przygotowania, a pola `testPctOverride`
 * oraz `testBlockingOverride` opcjonalne nadpisania progu procentowego i progu blokady.
 */
interface ThresholdOptions {
  readonly enabled: boolean;
  readonly precomputeBufferFraction: number;
  readonly testPctOverride: number | undefined;
  readonly testBlockingOverride: number | undefined;
}

/**
 * Wiersz tabeli ułamków wstępnego przygotowania. Pole `windowSize` zawiera rozmiar okna, a pola
 * `repl` oraz `sdk` ułamki bufora odpowiednio dla powierzchni interaktywnej i powierzchni usługi.
 */
interface PrecomputeTableRow {
  readonly windowSize: number;
  readonly repl: number;
  readonly sdk: number;
}

/**
 * Tabela ułamków wstępnego przygotowania. Pole `entries` zawiera wiersze przypisane rozmiarom okna,
 * a pole `defaultEntry` ułamki domyślne stosowane przy braku dopasowania rozmiaru okna.
 */
interface PrecomputeTable {
  readonly entries: readonly PrecomputeTableRow[];
  readonly defaultEntry: { readonly repl: number; readonly sdk: number } | null;
}

/**
 * Wynik wyznaczenia ułamka bufora wstępnego przygotowania. Pole `fraction` zawiera ułamek, pole
 * `source` jego źródło, a opcjonalne pole `matchedWindowKey` rozmiar okna dopasowany w tabeli.
 */
interface PrecomputeFraction {
  readonly fraction: number;
  readonly source: "scalar" | "malformed" | "table_exact" | "table_default" | "table_no_match";
  readonly matchedWindowKey?: number;
}

function fractionOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1 ? value : null;
}

/**
 * Parsuje tabelę ułamków wstępnego przygotowania z nieokreślonej wartości wejściowej.
 *
 * @param raw Wartość wejściowa oczekiwana w postaci obiektu odwzorowującego rozmiary okna na
 *   ułamki bufora.
 * @returns Sparsowana tabela albo wartość `null`, gdy dane są niepoprawne lub puste.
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
 * Wyznacza ułamek bufora wstępnego przygotowania dla rozmiaru okna oraz powierzchni.
 *
 * @param rawTable Nieokreślona tabela ułamków albo wartość pusta.
 * @param window Rozmiar okna kontekstu.
 * @param surface Powierzchnia: interaktywna albo usługa.
 * @param config Konfiguracja rdzenia dostarczająca ułamka skalarnego.
 * @returns Ułamek bufora wraz ze źródłem jego wyznaczenia.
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
 * Buduje opcje wyznaczania progów na podstawie konfiguracji.
 *
 * @param config Konfiguracja rdzenia.
 * @param fraction Ułamek bufora wstępnego przygotowania; domyślnie z konfiguracji.
 * @returns Opcje wyznaczania progów.
 */
function thresholdOptions(config: CoreConfig, fraction: number = config.precomputeBufferFraction): ThresholdOptions {
  const pct = config.autoCompactPct === undefined ? undefined : Number.parseFloat(config.autoCompactPct);
  const blocking = config.blockingLimitOverride === undefined ? undefined : parseLooseInteger(config.blockingLimitOverride);
  return { enabled: config.autoCompactEnabled, precomputeBufferFraction: fraction, testPctOverride: pct, testBlockingOverride: blocking };
}

/**
 * Wyznacza próg kompaktacji dla okna efektywnego.
 *
 * @param effective Rozmiar okna efektywnego wyrażony liczbą tokenów.
 * @param options Opcje wyznaczania progów.
 * @param config Konfiguracja rdzenia dostarczająca zapasu okna.
 * @returns Próg kompaktacji wyrażony liczbą tokenów.
 */
function compactThreshold(effective: number, options: ThresholdOptions, config: CoreConfig): number {
  const headroom = effective - config.compactHeadroomTokens;
  const pct = options.testPctOverride;
  if (pct !== undefined && !Number.isNaN(pct) && pct > 0 && pct <= 100) return Math.min(Math.floor(effective * (pct / 100)), headroom);
  return headroom;
}

/**
 * Wyznacza próg wstępnego przygotowania jako mniejszą z wartości: progu z bufora oraz progu
 * kompaktacji.
 *
 * @param effective Rozmiar okna efektywnego wyrażony liczbą tokenów.
 * @param options Opcje wyznaczania progów.
 * @param config Konfiguracja rdzenia.
 * @returns Próg wstępnego przygotowania wyrażony liczbą tokenów.
 */
function precomputeThreshold(effective: number, options: ThresholdOptions, config: CoreConfig): number {
  return Math.min(effective - Math.round(effective * options.precomputeBufferFraction), compactThreshold(effective, options, config));
}

/**
 * Wyznacza okno efektywne automatycznej kompaktacji po odjęciu rezerwy tokenów wyjścia.
 *
 * @param model Informacja o oknie kontekstu modelu.
 * @param setting Ustawienie okna kontekstu.
 * @param config Konfiguracja rdzenia dostarczająca rezerwy wyjścia.
 * @returns Rozmiar okna efektywnego wyrażony liczbą tokenów.
 */
function effectiveAutoCompactWindow(model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig): number {
  const reserve = Math.min(model.maxOutputTokens, config.outputReserveTokens);
  return resolveAutoCompactWindow(model, config.autoCompactEnabled ? setting : undefined, config).window - reserve;
}

/** Pole `pctLeft` (procent miejsca do progu) występuje tylko dla poziomów innych niż `ok`. */
type ContextLevelReport =
  | { readonly level: "ok" }
  | { readonly level: "warn" | "compact" | "blocked"; readonly pctLeft: number };

/**
 * Opcje oceny wstępnego przygotowania. Pole `lane` wskazuje tor, pole `pendingTokens` liczbę
 * tokenów oczekujących, pole `surface` powierzchnię, a pole `table` nieokreśloną tabelę ułamków.
 */
interface PrecomputeOptions {
  readonly lane?: string;
  readonly pendingTokens?: number;
  readonly surface?: "repl" | "sdk";
  readonly table?: unknown;
}

/**
 * Ocenia, czy należy przeprowadzić wstępne przygotowanie kompaktacji.
 *
 * Próg jest mniejszą z wartości: progu wstępnego przygotowania oraz, dla toru głównego, liczby
 * tokenów uzbrojenia. Przy źródle okna `auto` decyduje samo zużycie, a okno mniejsze od standardowego
 * wyklucza przygotowanie.
 *
 * @param usedTokens Liczba zużytych tokenów.
 * @param model Informacja o oknie kontekstu modelu.
 * @param setting Ustawienie okna kontekstu.
 * @param config Konfiguracja rdzenia.
 * @param options Opcje oceny wstępnego przygotowania.
 * @returns Wartość prawdziwa, gdy należy przeprowadzić wstępne przygotowanie.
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
  legacyThresholdNotice,
  resolveAutoCompactWindow,
  isUnknownModelWindow,
  hasConfiguredWindow,
  parsePrecomputeTable,
  precomputeFraction,
  thresholdOptions,
  compactThreshold,
  precomputeThreshold,
  effectiveAutoCompactWindow,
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
  PrecomputeOptions,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
