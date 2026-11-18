// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł okna kontekstu. Odpowiada za rozwiązanie okna autokompaktacji (sufit, zmienna operatora,
// ustawienia, dane klienta, eksperyment, domyślne modelu), progi warn/compact/blocked z udziałem
// pozostałego miejsca, zużycie okna z odpowiedzi API oraz bloki kontekstu operatora (segmenty
// T0/T1/T2, przypinanie, edycja, usuwanie) z pilnowaniem limitu przypięć.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";
import type { ContentBlob, HealthReport, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { HEALTH_OK, violations } from "./store.ts";

// --- Źródła okna i wynik rozwiązania ---
/**
 * Źródło rozwiązanego okna autokompaktacji w porządku pierwszeństwa.
 */
type WindowSource = "ceiling" | "env" | "settings" | "clientdata" | "experiment" | "model-default" | "unknown-model" | "auto";

/**
 * Rozwiązane okno: wartość po klamrze do okna modelu, wartość skonfigurowana i źródło.
 */
interface WindowResolution {
  readonly window: number;
  readonly configured: number;
  readonly source: WindowSource;
}

/**
 * Ustawienie okna: liczba, `auto`, mapa per model z domyślną albo brak.
 */
type WindowSetting = number | "auto" | { readonly byModel: Readonly<Record<string, number | "auto">>; readonly default?: number | "auto" } | undefined;

/**
 * Wejścia rozwiązania okna: okno modelu, klucz ustawień, ustawienia, sufit, dane klienta,
 * eksperyment, opt-in długiego kontekstu i czy model jest rozpoznany.
 */
interface WindowInputs {
  readonly contextWindow: number;
  readonly settingsKey: string;
  readonly settings?: WindowSetting;
  readonly ceiling?: number;
  readonly clientDataWindow?: number | null;
  readonly experimentWindow?: number;
  readonly longContextOptedIn?: boolean;
  readonly recognizedModel?: boolean;
}

// --- Odczyt zmiennej okna z komunikatem diagnostycznym ---
/**
 * Wynik odczytu zmiennej okna: nieustawiona, w zakresie, poniżej minimum, powyżej maksimum albo
 * nieużyteczna.
 */
type WindowEnvParse =
  | { readonly kind: "unset" }
  | { readonly kind: "in_range"; readonly tokens: number }
  | { readonly kind: "below_minimum"; readonly tokens: number }
  | { readonly kind: "above_maximum"; readonly tokens: number }
  | { readonly kind: "unusable" };

/**
 * Czyta zmienną okna: liczby z przyrostkiem k/M, separatorami i spacjami; klasyfikuje względem
 * minimum i maksimum.
 */
function parseWindowEnv(raw: string | undefined, min: number, max: number): WindowEnvParse {
  if (raw === undefined || raw.trim() === "") return { kind: "unset" };
  const text = raw.trim().toLowerCase().replace(/[_,\s]/g, "");
  const match = /^(\d+(?:\.\d+)?)([km]?)$/.exec(text);
  if (!match) return { kind: "unusable" };
  const factor = match[2] === "k" ? 1000 : match[2] === "m" ? 1000000 : 1;
  const tokens = Math.floor(Number(match[1]) * factor);
  if (!Number.isFinite(tokens) || tokens <= 0) return { kind: "unusable" };
  if (tokens < min) return { kind: "below_minimum", tokens };
  if (tokens > max) return { kind: "above_maximum", tokens };
  return { kind: "in_range", tokens };
}

/**
 * Komunikat dla operatora o niepoprawnej zmiennej okna; `undefined`, gdy wartość jest poprawna albo
 * nieustawiona.
 */
function describeWindowEnv(parse: WindowEnvParse, min: number, max: number): string | undefined {
  const bounds = `Set it to a size from ${min / 1000}k to ${max / 1000000}M, such as 200k or 200000, or unset it.`;
  switch (parse.kind) {
    case "below_minimum":
      return `The auto-compact window reads as ${parse.tokens} tokens, so the ${min / 1000}k minimum is used. ${bounds}`;
    case "above_maximum":
      return `The auto-compact window is too large, so the ${max / 1000000}M maximum is used. ${bounds}`;
    case "unusable":
      return `The auto-compact window is not a usable size, so it is ignored. ${bounds}`;
    default:
      return undefined;
  }
}

/**
 * Okno z odczytu zmiennej: w zakresie bez zmian, poniżej minimum daje minimum, powyżej maksimum
 * daje maksimum, nieużyteczna daje `undefined`.
 */
function windowFromEnv(parse: WindowEnvParse, min: number, max: number): number | undefined {
  switch (parse.kind) {
    case "in_range":
      return parse.tokens;
    case "below_minimum":
      return min;
    case "above_maximum":
      return max;
    default:
      return undefined;
  }
}

// --- Rozwiązanie okna autokompaktacji w porządku pierwowzoru ---
/**
 * Wartość ustawienia okna dla klucza modelu z mapy albo wartość domyślna.
 */
function settingFor(setting: WindowSetting, key: string): number | "auto" | undefined {
  if (setting === undefined || typeof setting !== "object") return setting;
  return Object.hasOwn(setting.byModel, key) ? setting.byModel[key] : setting.default;
}

/**
 * Rozwiązuje okno i nakłada sufit, gdy wynik go przekracza.
 */
function resolveWindow(inputs: WindowInputs, config: CoreConfig): WindowResolution {
  const cap = (value: number, source: WindowSource): WindowResolution => ({ window: Math.min(inputs.contextWindow, value), configured: value, source });
  const base = resolveWithoutCeiling(inputs, config);
  if (inputs.ceiling !== undefined && base.window > inputs.ceiling) return cap(inputs.ceiling, "ceiling");
  return base;
}

/**
 * Porządek rozwiązania bez sufitu: zmienna, ustawienia, dane klienta, eksperyment, domyślne modelu
 * bez opt-in, model nierozpoznany, auto; każda wartość klamrowana do okna modelu.
 */
function resolveWithoutCeiling(inputs: WindowInputs, config: CoreConfig): WindowResolution {
  const cap = (value: number, source: WindowSource): WindowResolution => ({ window: Math.min(inputs.contextWindow, value), configured: value, source });
  const fromEnv = windowFromEnv(parseWindowEnv(config.autoCompactWindow, config.windowMinTokens, config.windowMaxTokens), config.windowMinTokens, config.windowMaxTokens);
  if (fromEnv !== undefined) return cap(fromEnv, "env");
  const fromSettings = settingFor(inputs.settings, inputs.settingsKey);
  if (fromSettings !== undefined && fromSettings !== "auto") return cap(fromSettings, "settings");
  if (inputs.clientDataWindow !== undefined && inputs.clientDataWindow !== null) return cap(inputs.clientDataWindow, "clientdata");
  if (inputs.experimentWindow !== undefined) return cap(inputs.experimentWindow, "experiment");
  if (!inputs.longContextOptedIn && inputs.contextWindow > config.windowMinTokens * 2) return cap(config.windowMinTokens * 2, "model-default");
  if (inputs.recognizedModel === false) return cap(inputs.contextWindow, "unknown-model");
  return cap(inputs.contextWindow, "auto");
}

// --- Progi okna i poziom zapełnienia ---
/**
 * Poziom zapełnienia okna.
 */
type ContextLevel = "ok" | "warn" | "compact" | "blocked";

/**
 * Progi okna: efektywne po rezerwie wyjścia, próg kompaktacji, ostrzeżenia, blokady i bufora
 * precompute.
 */
interface Thresholds {
  readonly window: number;
  readonly effective: number;
  readonly compactAt: number;
  readonly warnAt: number;
  readonly blockedAt: number;
  readonly precomputeAt: number;
  readonly enabled: boolean;
}

/**
 * Czyta procent z zakresu (0, 100] albo zwraca `undefined`.
 */
function parsePercent(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value > 0 && value <= 100 ? value : undefined;
}

/**
 * Wylicza progi z okna, limitu wyjścia i konfiguracji; procentowe nadpisanie nie podnosi progu
 * kompaktacji powyżej zapasu.
 */
function thresholdsFor(window: number, maxOutputTokens: number, config: CoreConfig): Thresholds {
  const effective = window - Math.min(maxOutputTokens, config.outputReserveTokens);
  const headroom = effective - config.compactHeadroomTokens;
  const pct = parsePercent(config.autoCompactPct);
  const compactAt = pct === undefined ? headroom : Math.min(Math.floor(effective * (pct / 100)), headroom);
  const bufferAt = effective - Math.round(effective * config.precomputeBufferFraction);
  return {
    window,
    effective,
    compactAt,
    warnAt: (config.autoCompactEnabled ? compactAt : effective) - config.warnGapTokens,
    blockedAt: effective - config.blockedGapTokens,
    precomputeAt: Math.min(bufferAt, compactAt),
    enabled: config.autoCompactEnabled,
  };
}

/**
 * Poziom zapełnienia z procentem pozostałego miejsca względem progu.
 */
interface LevelReport {
  readonly level: ContextLevel;
  readonly pctLeft: number;
}

/**
 * Poziom dla zużycia: `blocked` od progu blokady, `compact` od progu kompaktacji (gdy włączona),
 * `warn` od progu ostrzeżenia, inaczej `ok`.
 */
function levelFor(usedTokens: number, thresholds: Thresholds): LevelReport {
  const limit = thresholds.enabled ? thresholds.compactAt : thresholds.effective;
  const pctLeft = Math.max(0, Math.round(((limit - usedTokens) / limit) * 100));
  if (usedTokens >= thresholds.blockedAt) return { level: "blocked", pctLeft };
  if (thresholds.enabled && usedTokens >= thresholds.compactAt) return { level: "compact", pctLeft };
  if (usedTokens >= thresholds.warnAt) return { level: "warn", pctLeft };
  return { level: "ok", pctLeft };
}

// --- Zużycie okna liczone z odpowiedzi API ---
/**
 * Tokeny z odpowiedzi API liczone do zapełnienia okna.
 */
interface ApiUsageTokens {
  readonly input_tokens: number;
  readonly cache_creation_input_tokens: number;
  readonly cache_read_input_tokens: number;
}

/**
 * Zużycie okna: wejście plus zapis i odczyt cache; 0 bez odpowiedzi.
 */
function usedTokensOf(usage: ApiUsageTokens | null): number {
  return usage === null ? 0 : usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens;
}

/**
 * Procent zajęty i pozostały, klamrowany do 0–100; `null`, gdy brak odpowiedzi albo okno
 * niedodatnie.
 */
function usagePercent(usage: ApiUsageTokens | null, window: number): { used: number | null; remaining: number | null } {
  if (usage === null || window <= 0) return { used: null, remaining: null };
  const used = Math.min(100, Math.max(0, Math.round((usedTokensOf(usage) / window) * 100)));
  return { used, remaining: 100 - used };
}

// --- Bloki kontekstu sterowane przez operatora ---
/**
 * Segment cache bloku: T0 stabilny, T1 półstabilny, T2 zmienny.
 */
type Segment = "T0" | "T1" | "T2";
/**
 * Rodzaj bloku kontekstu.
 */
type BlockKind = "system" | "tools" | "instructions" | "memory" | "message" | "tool_result" | "attachment" | "summary" | "custom";

/**
 * Blok kontekstu widoczny dla operatora: segment, tokeny, przypięcie, etykieta, źródło i numery
 * zdarzeń dodania i edycji.
 */
interface ContextBlock {
  readonly id: string;
  readonly kind: BlockKind;
  readonly segment: Segment;
  readonly tokens: number;
  readonly pinned: boolean;
  readonly label: string;
  readonly source: string;
  readonly addedSeq: number;
  readonly editedSeq?: number;
}

/**
 * Stan okna: bloki, okno i limit wyjścia modelu, klucz ustawień, wejścia rozwiązania okna oraz
 * ostatnie zużycie z API.
 */
interface ContextState {
  readonly blocks: readonly ContextBlock[];
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly settingsKey: string;
  readonly windowInputs: Omit<WindowInputs, "contextWindow" | "settingsKey">;
  readonly lastUsage: ApiUsageTokens | null;
  readonly lastUsageSeq: number;
}

/**
 * Zdarzenia okna kontekstu.
 */
type ContextEvent =
  | (StoreEvent<Omit<ContextBlock, "addedSeq" | "editedSeq">> & { type: "context.block.added" })
  | (StoreEvent<{ id: string; tokens?: number; label?: string; segment?: Segment }> & { type: "context.block.edited" })
  | (StoreEvent<{ id: string }> & { type: "context.block.removed" })
  | (StoreEvent<{ id: string; pinned: boolean }> & { type: "context.block.pinned" })
  | (StoreEvent<{ contextWindow: number; maxOutputTokens: number; settingsKey: string }> & { type: "context.model.changed" })
  | (StoreEvent<Partial<Omit<WindowInputs, "contextWindow" | "settingsKey">>> & { type: "context.window.inputs" })
  | (StoreEvent<{ usage: ApiUsageTokens | null }> & { type: "context.usage.observed" })
  | (StoreEvent<{ keepPinned: boolean; summaryTokens: number; summaryId: string }> & { type: "context.compacted" });

/**
 * Komendy okna kontekstu.
 */
type ContextCommand =
  | (StoreCommand<Omit<ContextBlock, "addedSeq" | "editedSeq">> & { type: "context.addBlock" })
  | (StoreCommand<{ id: string; tokens?: number; label?: string; segment?: Segment }> & { type: "context.editBlock" })
  | (StoreCommand<{ id: string }> & { type: "context.removeBlock" })
  | (StoreCommand<{ id: string; pinned: boolean }> & { type: "context.pinBlock" })
  | (StoreCommand<{ contextWindow: number; maxOutputTokens: number; settingsKey: string }> & { type: "context.setModel" })
  | (StoreCommand<Partial<Omit<WindowInputs, "contextWindow" | "settingsKey">>> & { type: "context.setWindowInputs" })
  | (StoreCommand<{ usage: ApiUsageTokens | null }> & { type: "context.observeUsage" })
  | (StoreCommand<{ keepPinned?: boolean; summaryTokens: number; summaryId: string }> & { type: "context.compact" });

/**
 * Model widoku okna: rozwiązanie, progi, poziom, zużycie, segmenty, przypięcia, bloki i komunikat o
 * zmiennej okna.
 */
interface ContextView extends ViewModel {
  readonly kind: "context";
  readonly window: WindowResolution;
  readonly thresholds: Thresholds;
  readonly level: LevelReport;
  readonly usedTokens: number;
  readonly blockTokens: number;
  readonly percent: { used: number | null; remaining: number | null };
  readonly segments: Readonly<Record<Segment, { blocks: number; tokens: number }>>;
  readonly pinned: number;
  readonly pinMax: number;
  readonly blocks: readonly ContextBlock[];
  readonly envNotice: string | undefined;
}

/**
 * Dozwolone segmenty.
 */
const SEGMENTS: readonly Segment[] = ["T0", "T1", "T2"];

/**
 * Suma tokenów bloków.
 */
function blockTokens(blocks: readonly ContextBlock[]): number {
  let sum = 0;
  for (const block of blocks) sum += block.tokens;
  return sum;
}

/**
 * Składa wejścia rozwiązania okna ze stanu.
 */
function windowInputsOf(state: ContextState): WindowInputs {
  return { ...state.windowInputs, contextWindow: state.contextWindow, settingsKey: state.settingsKey };
}

/**
 * Store okna kontekstu. Pilnuje unikalności bloków, limitu przypięć i poprawności segmentów;
 * kompaktacja zachowuje T0 i (domyślnie) bloki przypięte, dokłada blok podsumowania w T1 i zeruje
 * zużycie z API.
 */
const contextWindowStore: StateStore<ContextState, ContextEvent, ContextCommand, ContextView> = {
  id: "context",
  schemaVersion: 1,

  /**
   * Stan początkowy: brak bloków, okno i rezerwa wyjścia z konfiguracji.
   */
  init(config: CoreConfig): ContextState {
    return { blocks: [], contextWindow: config.contextWindowTokens, maxOutputTokens: config.outputReserveTokens, settingsKey: "", windowInputs: {}, lastUsage: null, lastUsageSeq: 0 };
  },

  /**
   * Redukuje zdarzenia okna; powtórzone dodanie bloku jest ignorowane, kompaktacja zostawia T0 i
   * przypięte bloki oraz dokłada podsumowanie.
   */
  reduce(state: ContextState, event: EnvelopedEvent): ContextState {
    switch (event.type) {
      case "context.block.added": {
        const payload = event.payload as Omit<ContextBlock, "addedSeq" | "editedSeq">;
        if (state.blocks.some((block) => block.id === payload.id)) return state;
        return { ...state, blocks: [...state.blocks, { ...payload, addedSeq: event.seq }] };
      }
      case "context.block.edited": {
        const payload = event.payload as { id: string; tokens?: number; label?: string; segment?: Segment };
        return {
          ...state,
          blocks: state.blocks.map((block) =>
            block.id !== payload.id
              ? block
              : { ...block, ...(payload.tokens !== undefined && { tokens: payload.tokens }), ...(payload.label !== undefined && { label: payload.label }), ...(payload.segment !== undefined && { segment: payload.segment }), editedSeq: event.seq },
          ),
        };
      }
      case "context.block.removed":
        return { ...state, blocks: state.blocks.filter((block) => block.id !== (event.payload as { id: string }).id) };
      case "context.block.pinned": {
        const payload = event.payload as { id: string; pinned: boolean };
        return { ...state, blocks: state.blocks.map((block) => (block.id === payload.id ? { ...block, pinned: payload.pinned } : block)) };
      }
      case "context.model.changed": {
        const payload = event.payload as { contextWindow: number; maxOutputTokens: number; settingsKey: string };
        return { ...state, contextWindow: payload.contextWindow, maxOutputTokens: payload.maxOutputTokens, settingsKey: payload.settingsKey };
      }
      case "context.window.inputs":
        return { ...state, windowInputs: { ...state.windowInputs, ...(event.payload as Partial<WindowInputs>) } };
      case "context.usage.observed":
        return { ...state, lastUsage: (event.payload as { usage: ApiUsageTokens | null }).usage, lastUsageSeq: event.seq };
      case "context.compacted": {
        const payload = event.payload as { keepPinned: boolean; summaryTokens: number; summaryId: string };
        const kept = state.blocks.filter((block) => block.segment === "T0" || (payload.keepPinned && block.pinned));
        const summary: ContextBlock = { id: payload.summaryId, kind: "summary", segment: "T1", tokens: payload.summaryTokens, pinned: false, label: "Conversation summary", source: "compaction", addedSeq: event.seq };
        return { ...state, blocks: [...kept, summary], lastUsage: null, lastUsageSeq: event.seq };
      }
      default:
        return state;
    }
  },

  /**
   * Waliduje komendy: identyfikatory niepuste i unikalne, tokeny nieujemne, segment z listy, limit
   * przypięć, okno i limit wyjścia dodatnie.
   */
  apply(state: ContextState, command: ContextCommand, config: CoreConfig): Result<readonly ContextEvent[], Error> {
    switch (command.type) {
      case "context.addBlock": {
        const block = command.payload;
        if (block.id === "") return err(new Error("block id must not be empty"));
        if (state.blocks.some((existing) => existing.id === block.id)) return err(new Error(`block already present: ${block.id}`));
        if (!(block.tokens >= 0)) return err(new Error("block tokens must be >= 0"));
        if (!SEGMENTS.includes(block.segment)) return err(new Error("block segment must be T0, T1 or T2"));
        if (block.pinned && state.blocks.filter((existing) => existing.pinned).length >= config.contextPinMax) return err(new Error(`pin limit reached (${config.contextPinMax})`));
        return ok([{ type: "context.block.added", payload: block }]);
      }
      case "context.editBlock": {
        if (!state.blocks.some((block) => block.id === command.payload.id)) return err(new Error(`unknown block: ${command.payload.id}`));
        if (command.payload.tokens !== undefined && !(command.payload.tokens >= 0)) return err(new Error("block tokens must be >= 0"));
        if (command.payload.segment !== undefined && !SEGMENTS.includes(command.payload.segment)) return err(new Error("block segment must be T0, T1 or T2"));
        return ok([{ type: "context.block.edited", payload: command.payload }]);
      }
      case "context.removeBlock":
        if (!state.blocks.some((block) => block.id === command.payload.id)) return err(new Error(`unknown block: ${command.payload.id}`));
        return ok([{ type: "context.block.removed", payload: command.payload }]);
      case "context.pinBlock": {
        const target = state.blocks.find((block) => block.id === command.payload.id);
        if (!target) return err(new Error(`unknown block: ${command.payload.id}`));
        if (command.payload.pinned && !target.pinned && state.blocks.filter((block) => block.pinned).length >= config.contextPinMax) return err(new Error(`pin limit reached (${config.contextPinMax})`));
        return ok([{ type: "context.block.pinned", payload: command.payload }]);
      }
      case "context.setModel":
        if (!(command.payload.contextWindow > 0) || !(command.payload.maxOutputTokens > 0)) return err(new Error("contextWindow and maxOutputTokens must be positive"));
        return ok([{ type: "context.model.changed", payload: command.payload }]);
      case "context.setWindowInputs":
        return ok([{ type: "context.window.inputs", payload: command.payload }]);
      case "context.observeUsage":
        return ok([{ type: "context.usage.observed", payload: command.payload }]);
      case "context.compact":
        if (!(command.payload.summaryTokens >= 0)) return err(new Error("summaryTokens must be >= 0"));
        if (command.payload.summaryId === "") return err(new Error("summaryId must not be empty"));
        return ok([{ type: "context.compacted", payload: { keepPinned: command.payload.keepPinned ?? true, summaryTokens: command.payload.summaryTokens, summaryId: command.payload.summaryId } }]);
    }
  },

  /**
   * Buduje panel okna: rozwiązanie, progi, poziom, zużycie z API albo z bloków, segmenty i
   * komunikat o zmiennej okna.
   */
  selectView(state: ContextState, config: CoreConfig, seq: number): ContextView {
    const window = resolveWindow(windowInputsOf(state), config);
    const thresholds = thresholdsFor(window.window, state.maxOutputTokens, config);
    const used = state.lastUsage === null ? blockTokens(state.blocks) : usedTokensOf(state.lastUsage);
    const segments = { T0: { blocks: 0, tokens: 0 }, T1: { blocks: 0, tokens: 0 }, T2: { blocks: 0, tokens: 0 } };
    for (const block of state.blocks) {
      segments[block.segment].blocks++;
      segments[block.segment].tokens += block.tokens;
    }
    const parse = parseWindowEnv(config.autoCompactWindow, config.windowMinTokens, config.windowMaxTokens);
    return {
      kind: "context",
      title: "Context window",
      updatedSeq: seq,
      window,
      thresholds,
      level: levelFor(used, thresholds),
      usedTokens: used,
      blockTokens: blockTokens(state.blocks),
      percent: usagePercent(state.lastUsage ?? (state.blocks.length > 0 ? { input_tokens: blockTokens(state.blocks), cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } : null), window.window),
      segments,
      pinned: state.blocks.filter((block) => block.pinned).length,
      pinMax: config.contextPinMax,
      blocks: state.blocks,
      envNotice: describeWindowEnv(parse, config.windowMinTokens, config.windowMaxTokens),
    };
  },

  /**
   * Migawka stanu okna.
   */
  snapshot(state: ContextState): ContentBlob {
    return { schemaVersion: 1, data: state };
  },

  /**
   * Odtworzenie stanu z migawki.
   */
  restore(blob: ContentBlob): ContextState {
    return blob.data as ContextState;
  },

  /**
   * Sprawdza unikalność bloków, nieujemne tokeny i dodatnie okno.
   */
  invariants(state: ContextState) {
    const list: string[] = [];
    const ids = new Set<string>();
    for (const block of state.blocks) {
      if (ids.has(block.id)) list.push(`duplicate block id ${block.id}`);
      ids.add(block.id);
      if (block.tokens < 0) list.push(`negative tokens in block ${block.id}`);
    }
    if (state.contextWindow <= 0) list.push("contextWindow must be positive");
    return violations(list);
  },

  /**
   * `failing`, gdy okno modelu nie jest dodatnie; inaczej `ok`.
   */
  healthProbe(state: ContextState): HealthReport {
    if (state.contextWindow <= 0) return { level: "failing", details: ["context window is not positive"] };
    return HEALTH_OK;
  },
};

export { contextWindowStore, parseWindowEnv, describeWindowEnv, windowFromEnv, resolveWindow, thresholdsFor, levelFor, usedTokensOf, usagePercent, blockTokens, SEGMENTS };
export type { WindowSource, WindowResolution, WindowSetting, WindowInputs, WindowEnvParse, ContextLevel, Thresholds, LevelReport, ApiUsageTokens, Segment, BlockKind, ContextBlock, ContextState, ContextEvent, ContextCommand, ContextView };
