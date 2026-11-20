// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Okno kontekstu sesji: okno i limit wyjścia modelu z katalogu, progi ostrzeżenia, kompaktacji
// i blokady, poziom zajętości oraz raport dla `/context`, wskaźnika i decyzji o autokompakcji.

import type { CoreConfig } from "./keys.ts";
import { compactThreshold, resolveAutoCompactWindow, thresholdOptions, windowVariableNotice } from "./autocompact.ts";
import type { ContextLevelReport, ModelWindowInfo, WindowSetting, WindowSource } from "./autocompact.ts";
import { familyLimits } from "./model-catalog.ts";
import type { ModelCatalog } from "./model-catalog.ts";

type WindowInputs = Partial<Omit<ModelWindowInfo, "contextWindow" | "maxOutputTokens" | "settingsKey">> & { readonly settings?: WindowSetting };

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
 * Okno i limit wyjścia modelu z katalogu sesji; model spoza katalogu i tabeli rodzin jest nierozpoznany.
 * Okno API bez opcji 1M i okno długie bez opcji 1M liczą się jak `fHo` i `Lya` pierwowzoru: okno
 * maksymalne bez przycięcia do podstawowego oraz natywne okno 1M rodziny.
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

type ContextLevel = "ok" | "warn" | "compact" | "blocked";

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
 * Ostrzeżenie leży o zapas przed progiem kompaktacji (przed oknem, gdy autokompaktacja jest
 * wyłączona), a blokada o zapas przed oknem efektywnym modelu, chyba że ją nadpisano.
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

interface ContextReportInput {
  readonly usedTokens: number;
  readonly model: ModelWindowInfo;
  readonly setting: WindowSetting;
  /** Odpowiednik `DISABLE_COMPACT`: wyłącza autokompakcję i polecenie `/compact`. */
  readonly compactEnabled: boolean;
}

/**
 * Tekst wskaźnika pierwowzoru (`jJ`): przy włączonej autokompakcji procent do progu albo, przy oknie
 * źródła `auto`, procent zajętego okna efektywnego; przy wyłączonej — ostrzeżenie z podpowiedzią `/compact`.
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
