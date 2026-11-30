// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: context-window (sektor core Danaco Code).
// Odpowiedzialność: moduł wyznacza parametry okna kontekstu sesji. Ustala okno oraz limit wyjścia
//   modelu na podstawie katalogu modeli, wyprowadza progi ostrzeżenia, kompaktacji i blokady,
//   wyznacza poziom zajętości okna oraz składa raport na potrzeby polecenia `/context`, wskaźnika
//   oraz decyzji o automatycznej kompaktacji.
// Zależności: typ `CoreConfig` z modułu konfiguracji rdzenia, procedury oraz typy z modułu
//   automatycznej kompaktacji, a także procedura `familyLimits` i typ `ModelCatalog` z modułu
//   katalogu modeli.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CoreConfig } from "./keys.ts";
import { compactThreshold, resolveAutoCompactWindow, thresholdOptions, windowVariableNotice } from "./autocompact.ts";
import type { ContextLevelReport, ModelWindowInfo, WindowSetting, WindowSource } from "./autocompact.ts";
import { familyLimits } from "./model-catalog.ts";
import type { ModelCatalog } from "./model-catalog.ts";

/**
 * Dane wejściowe składające się na informację o oknie modelu, z pominięciem pól wyznaczanych
 * bezpośrednio przy budowie informacji oraz z opcjonalnym ustawieniem okna.
 */
type WindowInputs = Partial<Omit<ModelWindowInfo, "contextWindow" | "maxOutputTokens" | "settingsKey">> & { readonly settings?: WindowSetting };

/**
 * Buduje informację o oknie modelu, uzupełniając wartości domyślne danymi wejściowymi.
 *
 * @param contextWindow Rozmiar okna kontekstu modelu wyrażony liczbą tokenów.
 * @param maxOutputTokens Maksymalna liczba tokenów wyjścia modelu.
 * @param settingsKey Klucz ustawień identyfikujący model.
 * @param inputs Dodatkowe dane wejściowe nadpisujące wartości domyślne.
 * @returns Kompletna informacja o oknie modelu.
 */
function modelWindowInfo(contextWindow: number, maxOutputTokens: number, settingsKey: string, inputs: WindowInputs): ModelWindowInfo {
  const { settings: _settings, ...rest } = inputs;
  return {
    apiContextWindowWithoutOptIn: contextWindow,
    longContextWindowWithoutOptIn: 0,
    recognized: true,
    optIn1mHonored: false,
    ...rest,
    contextWindow,
    maxOutputTokens,
    settingsKey,
  };
}

/**
 * Buduje informację o oknie modelu na podstawie katalogu sesji.
 *
 * Model spoza katalogu oraz tabeli rodzin modeli jest oznaczany jako nierozpoznany. Okno interfejsu
 * bez opcji rozszerzonego kontekstu odpowiada oknu maksymalnemu bez przycięcia do okna podstawowego,
 * a okno długie bez tej opcji odpowiada natywnemu oknu rozszerzonemu rodziny modelu.
 *
 * @param catalog Katalog modeli sesji.
 * @param model Nazwa modelu.
 * @param config Konfiguracja rdzenia sterująca wyłączeniem okna rozszerzonego.
 * @returns Informacja o oknie modelu wraz ze znacznikiem rozpoznania.
 */
function catalogWindowInfo(catalog: ModelCatalog, model: string, config: CoreConfig): ModelWindowInfo {
  const window = catalog.contextWindowOf(model, { disable1m: config.disable1mContext });
  const declared = catalog.declaredWindow(model);
  const family = familyLimits(model);
  const recognized = catalog.resolve(model) !== undefined || family !== undefined;
  const apiContextWindowWithoutOptIn = declared === undefined ? 0 : declared.clampLongContextWithoutBeta === true ? declared.window : (declared.maximumWindow ?? declared.window);
  const longContextWindowWithoutOptIn = family?.native1m === true && !config.disable1mContext ? (declared?.window ?? 0) : 0;
  return modelWindowInfo(window, catalog.maxOutputOf(model).default, model, { recognized, apiContextWindowWithoutOptIn, longContextWindowWithoutOptIn });
}

/**
 * Poziom zajętości okna kontekstu: `ok` stan prawidłowy, `warn` ostrzeżenie, `compact` próg
 * kompaktacji, `blocked` przekroczenie granicy blokady.
 */
type ContextLevel = "ok" | "warn" | "compact" | "blocked";

/**
 * Zestaw progów okna kontekstu. Pola opisują kolejno rozmiar okna, okno efektywne po rezerwie
 * wyjścia, okno efektywne modelu, próg kompaktacji, próg ostrzeżenia oraz próg blokady, a pole
 * `enabled` informuje, czy automatyczna kompaktacja jest włączona.
 */
interface Thresholds {
  readonly window: number;
  readonly effective: number;
  readonly modelEffective: number;
  readonly compactAt: number;
  readonly warnAt: number;
  readonly blockedAt: number;
  readonly enabled: boolean;
}

/**
 * Wyznacza progi okna kontekstu na podstawie konfiguracji oraz parametrów modelu.
 *
 * Próg ostrzeżenia leży o ustalony zapas przed progiem kompaktacji, a gdy automatyczna
 * kompaktacja jest wyłączona — przed oknem efektywnym. Próg blokady leży o ustalony zapas przed
 * oknem efektywnym modelu i jest stosowany wówczas, gdy nie określono jawnego nadpisania progu
 * blokady.
 *
 * @param window Rozmiar okna kontekstu wyrażony liczbą tokenów.
 * @param maxOutputTokens Maksymalna liczba tokenów wyjścia modelu.
 * @param config Konfiguracja rdzenia dostarczająca rezerwy oraz odstępów progów.
 * @param modelContextWindow Rozmiar okna kontekstu modelu; domyślnie równy parametrowi `window`.
 * @returns Zestaw progów okna kontekstu.
 */
function thresholdsFor(window: number, maxOutputTokens: number, config: CoreConfig, modelContextWindow: number = window): Thresholds {
  const options = thresholdOptions(config);
  const reserve = Math.min(maxOutputTokens, config.outputReserveTokens);
  const effective = window - reserve;
  const modelEffective = modelContextWindow - reserve;
  const compactAt = compactThreshold(effective, options, config);
  const override = options.testBlockingOverride;
  return {
    window,
    effective,
    modelEffective,
    compactAt,
    warnAt: (options.enabled ? compactAt : effective) - config.warnGapTokens,
    blockedAt: override !== undefined && !Number.isNaN(override) && override > 0 ? override : modelEffective - config.blockedGapTokens,
    enabled: options.enabled,
  };
}

/** Raport poziomu zajętości okna kontekstu, w tym poziom oraz pozostały procent miejsca. */
type LevelReport = ContextLevelReport;

/**
 * Procent miejsca jest liczony do progu kompaktacji, a przy wyłączonej autokompaktacji do okna
 * efektywnego.
 */
function levelFor(usedTokens: number, thresholds: Thresholds): LevelReport {
  const limit = thresholds.enabled ? thresholds.compactAt : thresholds.effective;
  const pctLeft = Math.max(0, Math.round(((limit - usedTokens) / limit) * 100));
  if (usedTokens >= thresholds.blockedAt) return { level: "blocked", pctLeft };
  if (thresholds.enabled && usedTokens >= thresholds.compactAt) return { level: "compact", pctLeft };
  if (usedTokens >= thresholds.warnAt) return { level: "warn", pctLeft };
  return { level: "ok" };
}

/** Zajętość sesji wobec okna modelu i progu autokompakcji dla `/context`, wskaźnika i protokołu usługi. */
interface ContextReport {
  readonly usedTokens: number;
  readonly contextWindow: number;
  readonly autoCompactWindow: number;
  readonly source: WindowSource;
  readonly thresholds: Thresholds;
  readonly level: LevelReport;
  readonly indicator: string | undefined;
  readonly notice: string | undefined;
}

/**
 * Dane wejściowe raportu okna kontekstu: zużycie tokenów, informacje o modelu i ustawienie okna.
 */
interface ContextReportInput {
  readonly usedTokens: number;
  readonly model: ModelWindowInfo;
  readonly setting: WindowSetting;
  /** Odpowiednik `DISABLE_COMPACT`: wyłącza autokompakcję i polecenie `/compact`. */
  readonly compactEnabled: boolean;
}

/**
 * Buduje tekst wskaźnika zajętości okna kontekstu.
 *
 * Przy włączonej automatycznej kompaktacji wskaźnik podaje procent miejsca do progu kompaktacji
 * albo, przy oknie źródła `auto`, procent zajętego okna efektywnego. Przy wyłączonej kompaktacji
 * wskaźnik podaje ostrzeżenie wraz z podpowiedzią polecenia `/compact`.
 *
 * @param report Część raportu zajętości obejmująca zużyte tokeny, źródło okna, progi oraz poziom.
 * @param compactEnabled Znacznik dostępności polecenia kompaktacji.
 * @returns Tekst wskaźnika albo wartość `undefined`, gdy poziom zajętości jest prawidłowy.
 */
function contextIndicator(report: Pick<ContextReport, "usedTokens" | "source" | "thresholds" | "level">, compactEnabled: boolean): string | undefined {
  const level = report.level;
  if (level.level === "ok") return undefined;
  if (!report.thresholds.enabled) return compactEnabled ? `Context low (${level.pctLeft}% remaining) · Run /compact to compact & continue` : `Context low (${level.pctLeft}% remaining)`;
  if (report.source !== "auto") return `${level.pctLeft}% until auto-compact`;
  const effective = report.thresholds.effective;
  const left = Math.max(0, Math.round(((effective - report.usedTokens) / effective) * 100));
  return `${100 - left}% context used`;
}

/**
 * Składa pełny raport zajętości okna kontekstu na potrzeby polecenia `/context`, wskaźnika oraz
 * protokołu usługi.
 *
 * Automatyczna kompaktacja jest uznawana za włączoną wyłącznie wtedy, gdy zezwala na nią zarówno
 * konfiguracja, jak i dane wejściowe. Na tej podstawie wyznaczane są okno, progi, poziom zajętości,
 * tekst wskaźnika oraz opcjonalna nota o zmiennej okna.
 *
 * @param input Dane wejściowe raportu, w tym zużyte tokeny, informacja o oknie modelu oraz
 *   ustawienie okna.
 * @param config Konfiguracja rdzenia sterująca progami oraz zachowaniem kompaktacji.
 * @returns Pełny raport zajętości okna kontekstu.
 */
function contextReport(input: ContextReportInput, config: CoreConfig): ContextReport {
  const active: CoreConfig = { ...config, autoCompactEnabled: config.autoCompactEnabled && input.compactEnabled };
  const resolution = resolveAutoCompactWindow(input.model, active.autoCompactEnabled ? input.setting : undefined, active);
  const thresholds = thresholdsFor(resolution.window, input.model.maxOutputTokens, active, input.model.contextWindow);
  const base = { usedTokens: input.usedTokens, source: resolution.source, thresholds, level: levelFor(input.usedTokens, thresholds) };
  return {
    ...base,
    contextWindow: input.model.contextWindow,
    autoCompactWindow: resolution.window,
    indicator: contextIndicator(base, input.compactEnabled),
    notice: windowVariableNotice(config.autoCompactWindow, config) ?? undefined,
  };
}

export { catalogWindowInfo, modelWindowInfo, thresholdsFor, levelFor, contextIndicator, contextReport };
export type { WindowInputs, ContextLevel, Thresholds, LevelReport, ContextReport, ContextReportInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
