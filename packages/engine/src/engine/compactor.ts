// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/compactor.ts
// Responsibility:   moduł steruje kompakcją rozmowy w potoku sesji, sprawdzając zajętość kontekstu przed każdym żądaniem tury względem progu wyznaczonego z okna modelu pomniejszonego o bufor, obsługując wyłącznik szybkiego ponownego zapełnienia oraz wyłącznik niepowodzeń, licząc streszczenie wstępnie w tle, uruchamiając kompakcję po odpowiedzi `prompt is too long` oraz wykonując kompakcję ręczną i częściową.
// Dependencies:     moduł korzysta z node:os i node:path, warstw config, core, memory i sdk oraz z modułów compact-prompt, compact-run i loop.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";
import { homedir } from "node:os";
import { basename, resolve, sep } from "node:path";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { legacyThresholdNotice, shouldPrecompute, windowVariableNotice } from "../core/autocompact.ts";
import type { ContextLevelReport, ModelWindowInfo, WindowSetting, WindowSource } from "../core/autocompact.ts";
import { afterCompaction, contextCompactedEvent, liveTokens, nextTurn, roundGroups, thrashMessage, thrashStep, usageTokens } from "../core/compaction.ts";
import type { ThrashState, UsageAnchor } from "../core/compaction.ts";
import { catalogWindowInfo, contextReport } from "../core/context-window.ts";
import type { EventInput } from "../core/event.ts";
import { resolveCoreConfig } from "../core/keys.ts";
import type { CoreConfig } from "../core/keys.ts";
import type { ModelCatalog } from "../core/model-catalog.ts";
import { autoMemoryDirectory, resolveMemoryConfig } from "../memory/keys.ts";
import type { Message, MessageParam } from "@danaco-code-cli/sdk/types.ts";
import { NOT_ENOUGH_MESSAGES, PROMPT_TOO_LONG_NOTICE, partialSummaryPrompt, summaryPrompt } from "./compact-prompt.ts";
import type { PartialDirection } from "./compact-prompt.ts";
import { CompactFailure, compactSite, finishRun, replaceByHook, requestSummary, runCompaction } from "./compact-run.ts";
import type { CompactPlan, CompactPorts, CompactRun, CompactionOutcome, HookPort, RunContext, SummaryReply } from "./compact-run.ts";
import type { CompactStep, LoopCompaction, RequestBase } from "./loop.ts";

/** Typ dotyczy: kompakcja na żądanie: instrukcje dodatkowe, a dla kompakcji częściowej numer tury i kierunek. */
interface CompactRequest {
  instructions?: string;
  turn?: number;
  direction?: PartialDirection;
}

/** Typ dotyczy: interfejs kompaktora sesji rozszerzający kompakcję pętli o kompakcję ręczną, pomiar zajętości i zamknięcie. */
interface Compactor extends LoopCompaction {
  /** `index` to pozycja pierwszej wiadomości tury `request.turn` w historii. */
  manual(request: CompactRequest, base: RequestBase, index?: number): Promise<CompactionOutcome>;
  /** Metoda dotyczy: zajętość kontekstu historii liczona jak przed żądaniem tury. */
  usedTokens(history: readonly MessageParam[]): number;
  close(): void;
}

/** Typ dotyczy: zależności kompaktora sesji: środowisko, identyfikacja sesji, hooki, katalog modeli oraz kanały zdarzeń. */
interface CompactorOptions {
  env: EnvSource;
  cwd: string;
  sessionId: string;
  hooks: HookPort;
  record(event: EventInput): void;
  notify(text: string): void;
  now(): number;
  maxTokens: number;
  promptBody: string;
  /** Pole dotyczy: katalog modeli sesji z `loadModelCatalog`. */
  catalog: ModelCatalog;
  /** Metoda dotyczy: okno autokompakcji sesji ustawione poleceniem `/autocompact`. */
  setting(): WindowSetting;
  /** Komentarz dotyczy: krok przed sprawdzeniem progu, jak w pierwowzorze: powrót po bezczynności i mikrokompakcja. */
  beforeRequest?(model: string): void;
  /** Komentarz dotyczy: narzędzia z doręczoną definicją przed kompakcją (`preCompactDiscoveredTools`). */
  discoveredTools?(): readonly string[];
}

/** Typ dotyczy: fakty okna kontekstu dla żądania: informacja o oknie, źródło, zajętość, próg, poziom i tryb automatyczny. */
interface Facts {
  info: ModelWindowInfo;
  source: WindowSource;
  used: number;
  threshold: number;
  level: ContextLevelReport["level"];
  auto: boolean;
}

/** Streszczenie migawki historii liczone w tle; `snapshot` kończy się przed ostatnią odpowiedzią. */
interface Precompute {
  model: string;
  snapshot: MessageParam[];
  promise: Promise<void>;
  reply?: SummaryReply;
  failure?: string;
}

/** Pliki instrukcji i katalogu pamięci automatycznej nie wracają jako ostatnio czytane pliki po kompakcji. */
function memoryFiles(env: EnvSource, cwd: string): (path: string) => boolean {
  const memory = resolveMemoryConfig(env);
  const names = new Set([memory.instructionsFile, memory.localInstructionsFile, memory.indexFile, ...memory.extraInstructionFiles]);
  const dir = autoMemoryDirectory(memory, resolvePlatformPaths({ env, homeDir: env["HOME"]?.trim() || homedir() }).dataHome, resolve(cwd)) + sep;
  return (path) => names.has(basename(path)) || path.startsWith(dir);
}

/** Sprawdza, czy historia rozpoczyna się dokładnie tymi samymi obiektami wiadomości co prefiks. */
function startsWith(history: readonly MessageParam[], prefix: readonly MessageParam[]): boolean {
  return prefix.length <= history.length && prefix.every((message, index) => history[index] === message);
}

/** Sprowadza dowolny błąd do typu CompactFailure, nadając przyczynę `api_error` błędom spoza kompakcji. */
function failureOf(failure: unknown): CompactFailure {
  if (failure instanceof CompactFailure) return failure;
  return new CompactFailure("api_error", failure instanceof Error ? failure.message : String(failure));
}

const COULD_NOT_COMPACT = "Could not compact";
const DETAIL_LIMIT = 300;

/** Pierwszy wiersz przyczyny z wielokropkiem, gdy był dłuższy albo wierszy jest więcej (`Fs` pierwowzoru). */
function detailOf(text: string): string {
  const newline = text.indexOf("\n");
  const line = newline === -1 ? text : `${text.slice(0, newline)}…`;
  return line.length <= DETAIL_LIMIT ? line : `${line.slice(0, DETAIL_LIMIT - 1)}…`;
}

/** Komunikat `Cc` pierwowzoru: wyczerpane ponowienia i brak grup rund odsyłają do /compact, błąd podaje przyczynę. */
function couldNotCompact(failure: CompactFailure): string {
  if (failure.reason === "prompt_too_long" || failure.reason === "not_enough_messages") return `${COULD_NOT_COMPACT} · try /compact`;
  const detail = detailOf(failure.message.trim());
  return detail === "" ? COULD_NOT_COMPACT : `${COULD_NOT_COMPACT} · ${detail}`;
}

/**
 * Klasa dotyczy: implementacja kompaktora sesji. Ocenia zajętość kontekstu przed żądaniem, uruchamia kompakcję
 * automatyczną, po przepełnieniu oraz na żądanie, utrzymuje wyłączniki niepowodzeń i szybkiego
 * ponownego zapełnienia, liczy streszczenie wstępnie w tle oraz zapisuje zdarzenia przebiegu.
 */
class SessionCompactor implements Compactor {
  readonly #options: CompactorOptions;
  readonly #config: CoreConfig;
  readonly #catalog: ModelCatalog;
  readonly #ports: CompactPorts;
  readonly #background = new AbortController();
  #anchor: UsageAnchor | undefined;
  #thrash: ThrashState | undefined;
  #failures = 0;
  #breakerOpen = false;
  #precompute: Precompute | undefined;

  constructor(options: CompactorOptions, config: CoreConfig, catalog: ModelCatalog) {
    this.#options = options;
    this.#config = config;
    this.#catalog = catalog;
    this.#ports = {
      hooks: options.hooks,
      journal: (type, payload) => this.#record(type, payload),
      notify: options.notify,
      now: options.now,
      cwd: options.cwd,
      config,
      maxTokens: options.maxTokens,
      promptBody: options.promptBody,
      excluded: memoryFiles(options.env, options.cwd),
      discoveredTools: () => options.discoveredTools?.() ?? [],
    };
  }

  /** Stan pierwowzoru `compactTracking` zeruje się na początku każdej pętli zapytania, także licznik niepowodzeń. */
  started(): void {
    this.#thrash = undefined;
    this.#failures = 0;
    this.#breakerOpen = false;
  }

  /** Odnotowuje przejście do kolejnej tury w stanie wyłącznika szybkiego ponownego zapełnienia. */
  continued(): void {
    if (this.#thrash !== undefined) this.#thrash = nextTurn(this.#thrash);
  }

  /**
   * Przy źródle okna `auto` pierwowzór nie kompaktuje przed żądaniem (`T3r`): rozmowa biegnie do granicy
   * okna, a kompakcję uruchamia dopiero `prompt is too long` (`overflow`).
   */
  async before(base: RequestBase): Promise<CompactStep> {
    this.#options.beforeRequest?.(base.model);
    const facts = this.#facts(base);
    if (!facts.auto || facts.source === "auto" || facts.used < facts.threshold) return this.#blocking(facts);
    const step = thrashStep(this.#thrash, this.#config);
    if (step.action === "trip") return this.#tripped(step.consecutiveRapidRefills);
    const outcome = await this.#autoCompact(base, facts, step.consecutiveRapidRefills);
    return outcome !== undefined ? { outcome } : this.#blocking(facts);
  }

  observed(message: Message, base: RequestBase): void {
    const anchor = { tokens: usageTokens(message.usage), index: base.history.length - 1 };
    this.#anchor = anchor;
    if (this.#precompute !== undefined) return;
    const facts = this.#facts(base);
    if (!facts.auto || anchor.tokens >= facts.threshold) return;
    if (shouldPrecompute(anchor.tokens, facts.info, this.#options.setting(), this.#effective())) this.#startPrecompute(base, anchor.tokens);
  }

  /**
   * `prompt is too long` w żądaniu tury: streszczenie wstępnie policzone, gdy jest aktualne, a bez niego
   * jedna kompakcja z zachowaniem ostatniej grupy rund.
   */
  async overflow(base: RequestBase): Promise<CompactionOutcome | undefined> {
    if (!this.#config.compactEnabled) return undefined;
    try {
      const precomputed = await this.#takePrecomputed(base, this.#used(base));
      if (precomputed !== undefined) return this.#applied(base, precomputed);
      if (roundGroups(base.history).length < 2) return undefined;
      this.#record("context.compact.after_prompt_too_long", { messages: base.history.length });
      const run = await runCompaction(this.#context(base, base.signal), this.#plan(base, "auto", undefined, true));
      return this.#applied(base, run);
    } catch (failure) {
      if (base.signal.aborted) throw failure;
      this.#failed("auto", failureOf(failure));
      return undefined;
    }
  }

  /** Wykonuje kompakcję na żądanie Operatora: pełną albo częściową, z zapisem zdarzeń niepowodzenia. */
  async manual(request: CompactRequest, base: RequestBase, index?: number): Promise<CompactionOutcome> {
    if (!this.#config.compactEnabled) throw new CompactFailure("disabled", "Compaction is turned off: DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED is false.");
    const partial = request.direction !== undefined && index !== undefined;
    try {
      const run = await this.#manualRun(request, base, partial ? index : undefined);
      this.#discard("post_compact_cleanup");
      return this.#applied(base, run);
    } catch (failure) {
      const compact = failureOf(failure);
      if (base.signal.aborted) throw failure;
      if (partial) this.#record("context.compact.partial_failed", { reason: compact.reason, direction: request.direction ?? null, message: compact.message });
      else this.#failed("manual", compact);
      throw compact;
    }
  }

  /** Zamyka kompaktor: przerywa przygotowanie w tle oraz usuwa wstępnie policzone streszczenie. */
  close(): void {
    this.#background.abort(new DOMException("session closed", "AbortError"));
    this.#precompute = undefined;
  }

  async #manualRun(request: CompactRequest, base: RequestBase, index: number | undefined): Promise<CompactRun> {
    const context = this.#context(base, base.signal);
    const site = await compactSite(context, "manual", request.instructions);
    if (site.kind === "skip") throw new CompactFailure("hook_blocked", `Compaction skipped by a hook: ${site.reason}`);
    if (site.kind === "replace") return replaceByHook(context, "manual", this.#used(base), site.messages);
    if (index !== undefined && request.direction !== undefined) return runCompaction(context, this.#partialPlan(base, request, index, request.direction));
    if (roundGroups(base.history).length < 2) throw new CompactFailure("not_enough_messages", NOT_ENOUGH_MESSAGES);
    return runCompaction(context, this.#plan(base, "manual", request.instructions, true));
  }

  #effective(): CoreConfig {
    const auto = this.#config.compactEnabled && this.#config.autoCompactEnabled && !this.#breakerOpen;
    return auto === this.#config.autoCompactEnabled ? this.#config : { ...this.#config, autoCompactEnabled: auto };
  }

  /** Okno, próg i poziom liczy `contextReport`, ta sama funkcja co widok `/context`. */
  #facts(base: RequestBase): Facts {
    const config = this.#effective();
    const info = catalogWindowInfo(this.#catalog, base.model, config);
    const report = contextReport({ usedTokens: this.#used(base), model: info, setting: this.#options.setting(), compactEnabled: config.compactEnabled }, config);
    return { info, source: report.source, used: report.usedTokens, threshold: report.thresholds.compactAt, level: report.level.level, auto: report.thresholds.enabled };
  }

  /** Zwraca zajętość kontekstu podanej historii liczoną jak przed żądaniem tury. */
  usedTokens(history: readonly MessageParam[]): number {
    return liveTokens(history, this.#anchor);
  }

  #used(base: RequestBase): number {
    return liveTokens(base.history, this.#anchor);
  }

  /** Poziom blokady kończy turę bez żądania, gdy kompakcja automatyczna nie może jej zapobiec. */
  #blocking(facts: Facts): CompactStep {
    if (facts.level !== "blocked" || (facts.auto && facts.source === "auto")) return {};
    this.#record("context.blocked", { used: facts.used });
    this.#options.notify(PROMPT_TOO_LONG_NOTICE);
    return { stop: { end: "blocking_limit", notice: PROMPT_TOO_LONG_NOTICE } };
  }

  #tripped(rapid: number): CompactStep {
    const notice = thrashMessage(this.#config);
    this.#record("context.compact.breaker", { kind: "rapid_refill", consecutiveRapidRefills: rapid });
    this.#options.notify(notice);
    return { stop: { end: "rapid_refill_breaker", notice } };
  }

  async #autoCompact(base: RequestBase, facts: Facts, rapid: number): Promise<CompactionOutcome | undefined> {
    try {
      const run = await this.#autoRun(base, facts);
      if (run === undefined) return undefined;
      this.#failures = 0;
      this.#thrash = afterCompaction(run.outcome.boundary.uuid, rapid);
      return this.#applied(base, run);
    } catch (failure) {
      if (base.signal.aborted) throw failure;
      this.#failed("auto", failureOf(failure));
      return undefined;
    }
  }

  /** Kompakcja przed żądaniem biegnie drogą reaktywną pierwowzoru i zachowuje ostatnią grupę rund. */
  async #autoRun(base: RequestBase, facts: Facts): Promise<CompactRun | undefined> {
    if (roundGroups(base.history).length < 2) return undefined;
    const context = this.#context(base, base.signal);
    const site = await compactSite(context, "auto", undefined);
    if (site.kind === "skip") {
      this.#record("context.compact.skipped", { trigger: "auto", reason: site.reason });
      return undefined;
    }
    if (site.kind === "replace") {
      this.#discard("hook_rewrite");
      return replaceByHook(context, "auto", facts.used, site.messages);
    }
    const precomputed = await this.#takePrecomputed(base, facts.used);
    if (precomputed !== undefined) return precomputed;
    return runCompaction(context, this.#plan(base, "auto", undefined, true));
  }

  #plan(base: RequestBase, trigger: "auto" | "manual", instructions: string | undefined, keep: boolean): CompactPlan {
    const history = [...base.history];
    const after = keep ? (roundGroups(history).at(-1) ?? []) : [];
    const summarized = history.slice(0, history.length - after.length);
    const range = after.length > 0 ? { from: summarized.length, to: history.length, at: 1 } : undefined;
    return {
      trigger,
      instructions,
      prompt: (merged) => summaryPrompt(merged, this.#ports.promptBody),
      history,
      summarized: keep ? summarized : history,
      before: [],
      after,
      resume: trigger === "auto",
      preTokens: this.#used(base),
      keptRange: range,
    };
  }

  /** `from` streszcza turę `index` i późniejsze, zachowując początek; `up_to` streszcza początek. */
  #partialPlan(base: RequestBase, request: CompactRequest, index: number, direction: PartialDirection): CompactPlan {
    const history = [...base.history];
    const head = history.slice(0, index);
    const tail = history.slice(index);
    if (head.length === 0 || tail.length === 0) throw new CompactFailure("not_enough_messages", NOT_ENOUGH_MESSAGES);
    const from = direction === "from";
    return {
      trigger: "manual",
      instructions: request.instructions,
      prompt: (merged) => partialSummaryPrompt(merged, direction),
      history,
      summarized: from ? history : head,
      before: from ? head : [],
      after: from ? [] : tail,
      resume: false,
      preTokens: this.#used(base),
      keptRange: from ? { from: 0, to: index, at: 0 } : { from: index, to: history.length, at: 1 },
    };
  }

  #context(base: RequestBase, signal: AbortSignal): RunContext {
    return { ports: this.#ports, base, signal, started: this.#options.now() };
  }

  #applied(base: RequestBase, run: CompactRun): CompactionOutcome {
    base.history.splice(0, base.history.length, ...run.history);
    this.#anchor = undefined;
    const { outcome } = run;
    const metadata = outcome.boundary.compactMetadata;
    this.#options.record(
      contextCompactedEvent(this.#options.sessionId, {
        trigger: outcome.trigger,
        preTokens: outcome.preTokens,
        postTokens: outcome.postTokens,
        messagesSummarized: metadata.messagesSummarized,
        summaryId: outcome.boundary.uuid,
      }),
    );
    return outcome;
  }

  /**
   * Kolejne niepowodzenia kompakcji automatycznej do limitu wyłączają ją do końca pętli zapytania; komunikat
   * dla Operatora pojawia się tylko przy niepowodzeniu na limicie (`Cc` pierwowzoru).
   */
  #failed(trigger: "auto" | "manual", failure: CompactFailure): void {
    this.#record("context.compact.failed", { trigger, reason: failure.reason, message: failure.message });
    if (trigger === "manual") return;
    if (failure.reason === "hook_blocked") return void this.#options.notify(failure.message);
    this.#failures += 1;
    if (this.#failures < this.#config.compactFailureLimit) return;
    this.#breakerOpen = true;
    this.#record("context.compact.breaker", { kind: "failures", consecutiveFailures: this.#failures });
    if (this.#failures === this.#config.compactFailureLimit) this.#options.notify(couldNotCompact(failure));
  }

  #startPrecompute(base: RequestBase, tokens: number): void {
    const snapshot = base.history.slice(0, -1);
    if (snapshot.length === 0) return;
    const context = this.#context({ ...base, history: snapshot }, this.#background.signal);
    const entry: Precompute = { model: base.model, snapshot, promise: Promise.resolve() };
    const prompt = summaryPrompt(undefined, this.#ports.promptBody);
    entry.promise = requestSummary(context, snapshot, prompt).then(
      (reply) => void (entry.reply = reply),
      (failure: unknown) => void (entry.failure = failureOf(failure).reason),
    );
    this.#precompute = entry;
    this.#record("context.compact.precomputed", { kind: "started", tokens, messages: snapshot.length });
  }

  #discard(reason: string): void {
    if (this.#precompute === undefined) return;
    this.#precompute = undefined;
    this.#record("context.compact.precomputed", { kind: "discarded", reason });
  }

  /** Gotowe albo trwające przygotowanie zastępuje żądanie streszczenia; migawka musi być aktualna. */
  async #takePrecomputed(base: RequestBase, used: number): Promise<CompactRun | undefined> {
    const entry = this.#precompute;
    if (entry === undefined) return undefined;
    if (entry.model !== base.model) return void this.#discard("model_switch");
    if (!startsWith(base.history, entry.snapshot)) return void this.#discard("covered_messages_changed");
    this.#precompute = undefined;
    await entry.promise;
    if (entry.reply === undefined) {
      this.#record("context.compact.precomputed", { kind: "failed", reason: entry.failure ?? "unknown" });
      return undefined;
    }
    const history = [...base.history];
    const after = history.slice(entry.snapshot.length);
    const plan: CompactPlan = {
      ...this.#plan(base, "auto", undefined, false),
      summarized: entry.snapshot,
      after,
      preTokens: used,
      keptRange: after.length > 0 ? { from: entry.snapshot.length, to: history.length, at: 1 } : undefined,
      precomputed: true,
    };
    const run = await finishRun(this.#context(base, base.signal), plan, entry.reply);
    this.#record("context.compact.precomputed", { kind: "applied", kept: after.length });
    return run;
  }

  #record(type: string, payload: Record<string, unknown>): void {
    if (this.#background.signal.aborted) return;
    this.#options.record({ sessionId: this.#options.sessionId, type, payload, actor: "system" });
  }
}

/**
 * Katalog modeli sesji daje okno i limit wyjścia modelu; pusty katalog daje tabelę rodzin i wartości domyślne rdzenia.
 * Wartość okna kompakcji spoza zakresu i ustawiony dawny próg w tokenach dają na starcie komunikat dla Operatora.
 */
async function openCompactor(options: CompactorOptions): Promise<Compactor> {
  const config = resolveCoreConfig(options.env);
  for (const notice of [windowVariableNotice(config.autoCompactWindow, config), legacyThresholdNotice(options.env, config)]) {
    if (notice === null) continue;
    options.notify(notice);
    options.record({ sessionId: options.sessionId, type: "context.window_notice", payload: { notice }, actor: "system" });
  }
  return new SessionCompactor(options, config, options.catalog);
}

export { openCompactor };
export type { CompactRequest, Compactor, CompactorOptions };
export type { CompactionOutcome, KeptRange } from "./compact-run.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
