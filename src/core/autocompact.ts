// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wyznaczanie okna automatycznej kompaktacji, progów kompaktacji i przygotowania oraz poziomu
// zajętości kontekstu na podstawie konfiguracji i danych modelu.

import { memberName } from "../config/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { AutoCompactor, AutoCompactorFactory } from "../engine/pipeline-ports.ts";

/** Notacja naukowa, np. `2e5`; wynik niecałkowity jest odrzucany jako NaN. */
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

function parseLooseInteger(raw: string): number {
  const text = raw.trim();
  return parseStrictNumber(text) ?? Number.parseInt(text, 10);
}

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
 * Brzmienie komunikatu jest zgodne z pierwowzorem, ale z nazwą zmiennej Danaco. Wartość w zakresie
 * daje `null`.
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

interface ServedWindow {
  readonly declared: number;
  readonly believed: number;
}

interface ClientDataWindow {
  readonly window: number | null;
  readonly replacesDefault: boolean;
}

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

type WindowSetting =
  | number
  | "auto"
  | { readonly byModel: Readonly<Record<string, number | "auto">>; readonly default?: number | "auto" }
  | { readonly ceiling: number; readonly inner: WindowSetting | undefined }
  | undefined;

type WindowSource = "env" | "settings" | "clientdata" | "experiment" | "model-default" | "unknown-model" | "auto";

interface WindowResolution {
  readonly window: number;
  readonly configured: number;
  readonly source: WindowSource;
}

function isCeiling(setting: WindowSetting): setting is { readonly ceiling: number; readonly inner: WindowSetting | undefined } {
  return typeof setting === "object" && setting !== null && "ceiling" in setting;
}

/**
 * Źródła okna są sprawdzane w kolejności: sufit, zmienna operatora, ustawienie modelu, domyślne
 * modelu.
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

// Kolejność rozstrzygania okna jak w pierwowzorze: dane klienta, eksperyment, domyślne modelu i
// powierzchni, okno API bez opcji 1M, długi kontekst bez 1M, nierozpoznany model, `auto`.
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

function isUnknownModelWindow(model: ModelWindowInfo): boolean {
  return (
    !model.optIn1mHonored &&
    model.providerInferenceProfile !== true &&
    (model.servedWindow === undefined || model.servedWindow.believed !== model.servedWindow.declared) &&
    !model.recognized
  );
}

function hasConfiguredWindow(model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig): boolean {
  return resolveAutoCompactWindow(model, setting, config).source !== "auto";
}

interface ThresholdOptions {
  readonly enabled: boolean;
  readonly precomputeBufferFraction: number;
  readonly testPctOverride: number | undefined;
  readonly testBlockingOverride: number | undefined;
}

interface PrecomputeTableRow {
  readonly windowSize: number;
  readonly repl: number;
  readonly sdk: number;
}

interface PrecomputeTable {
  readonly entries: readonly PrecomputeTableRow[];
  readonly defaultEntry: { readonly repl: number; readonly sdk: number } | null;
}

interface PrecomputeFraction {
  readonly fraction: number;
  readonly source: "scalar" | "malformed" | "table_exact" | "table_default" | "table_no_match";
  readonly matchedWindowKey?: number;
}

function fractionOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1 ? value : null;
}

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

function thresholdOptions(config: CoreConfig, fraction: number = config.precomputeBufferFraction): ThresholdOptions {
  const pct = config.autoCompactPct === undefined ? undefined : Number.parseFloat(config.autoCompactPct);
  const blocking = config.blockingLimitOverride === undefined ? undefined : parseLooseInteger(config.blockingLimitOverride);
  return { enabled: config.autoCompactEnabled, precomputeBufferFraction: fraction, testPctOverride: pct, testBlockingOverride: blocking };
}

function compactThreshold(effective: number, options: ThresholdOptions, config: CoreConfig): number {
  const headroom = effective - config.compactHeadroomTokens;
  const pct = options.testPctOverride;
  if (pct !== undefined && !Number.isNaN(pct) && pct > 0 && pct <= 100) return Math.min(Math.floor(effective * (pct / 100)), headroom);
  return headroom;
}

function precomputeThreshold(effective: number, options: ThresholdOptions, config: CoreConfig): number {
  return Math.min(effective - Math.round(effective * options.precomputeBufferFraction), compactThreshold(effective, options, config));
}

function effectiveAutoCompactWindow(model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig): number {
  const reserve = Math.min(model.maxOutputTokens, config.outputReserveTokens);
  return resolveAutoCompactWindow(model, config.autoCompactEnabled ? setting : undefined, config).window - reserve;
}

function effectiveModelWindow(model: Pick<ModelWindowInfo, "contextWindow" | "maxOutputTokens">, config: CoreConfig): number {
  return model.contextWindow - Math.min(model.maxOutputTokens, config.outputReserveTokens);
}

/** Pole `pctLeft` (procent miejsca do progu) występuje tylko dla poziomów innych niż `ok`. */
type ContextLevelReport =
  | { readonly level: "ok" }
  | { readonly level: "warn" | "compact" | "blocked"; readonly pctLeft: number };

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

interface AgentWindowOverride {
  readonly effectiveWindow: number;
  readonly enabled: boolean;
  readonly threshold: number;
}

function modelContextLevel(usedTokens: number, model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig, agent?: AgentWindowOverride): ContextLevelReport {
  const modelEffective = effectiveModelWindow(model, config);
  if (agent !== undefined) {
    const options: ThresholdOptions = { enabled: agent.enabled, precomputeBufferFraction: config.precomputeBufferFraction, testPctOverride: undefined, testBlockingOverride: undefined };
    return contextLevel(usedTokens, agent.effectiveWindow, options, config, modelEffective, agent.threshold);
  }
  return contextLevel(usedTokens, effectiveAutoCompactWindow(model, setting, config), thresholdOptions(config), config, modelEffective);
}

function autoCompactThreshold(model: ModelWindowInfo, setting: WindowSetting, config: CoreConfig): number {
  return compactThreshold(effectiveAutoCompactWindow(model, setting, config), thresholdOptions(config), config);
}

interface PrecomputeOptions {
  readonly lane?: string;
  readonly pendingTokens?: number;
  readonly surface?: "repl" | "sdk";
  readonly table?: unknown;
}

/**
 * Próg to mniejsza z wartości: próg precompute i (dla toru `main`) tokeny uzbrojenia. Przy źródle
 * `auto` decyduje samo zużycie; okno mniejsze od standardowego wyklucza przygotowanie.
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

/**
 * Wejście buildera okna modelu. Pola wymagane przez `ModelWindowInfo`, których integrator nie zna
 * wprost, są uzupełniane wartościami domyślnymi.
 */
interface WindowInfoInput {
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly settingsKey?: string;
  readonly recognized?: boolean;
  readonly apiContextWindowWithoutOptIn?: number;
  readonly longContextWindowWithoutOptIn?: number;
  readonly optIn1mHonored?: boolean;
}

/**
 * Builder `ModelWindowInfo` dla integratora. Domyślne okno API bez opcji 1M to okno standardowe, gdy
 * model udostępnia okno długie, w przeciwnym razie całe okno kontekstu.
 */
function windowInfoFor(input: WindowInfoInput, config: CoreConfig): ModelWindowInfo {
  const apiWithoutOptIn =
    input.apiContextWindowWithoutOptIn ?? (input.contextWindow >= config.longWindowTokens ? config.standardWindowTokens : input.contextWindow);
  return {
    contextWindow: input.contextWindow,
    maxOutputTokens: input.maxOutputTokens,
    settingsKey: input.settingsKey ?? "",
    apiContextWindowWithoutOptIn: apiWithoutOptIn,
    longContextWindowWithoutOptIn: input.longContextWindowWithoutOptIn ?? 0,
    recognized: input.recognized ?? true,
    optIn1mHonored: input.optIn1mHonored ?? false,
  };
}

/**
 * Port autokompaktacji dla potoku sesji: próg zależny od okna modelu (okno minus bufor, z override
 * procentowym i wyłączeniem), poziom zajętości, próg diagnostyczny i ładunek zdarzenia `context.compacted`.
 */
const createAutoCompactor: AutoCompactorFactory = ({ window, setting, config }) => ({
  shouldCompact(usedTokens: number): boolean {
    if (!config.autoCompactEnabled) return false;
    const { level } = modelContextLevel(usedTokens, window, setting, config);
    return level === "compact" || level === "blocked";
  },
  level(usedTokens: number): ContextLevelReport {
    return modelContextLevel(usedTokens, window, setting, config);
  },
  threshold(): number {
    return autoCompactThreshold(window, setting, config);
  },
  compacted(preTokens: number, postTokens: number, messagesSummarized: number, summaryId: string) {
    return { trigger: "auto" as const, preTokens, postTokens, messagesSummarized, summaryId };
  },
});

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
  windowInfoFor,
  createAutoCompactor,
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
  WindowInfoInput,
};
