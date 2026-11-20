// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Cache sesji w potoku żądań: księga prompt-cache, diagnoza chybień, detektor pokrycia, audyt
// ogona i degradacja znaczników. Wyniki trafiają do dziennika jako zdarzenia `cache.*`.

import type { MessageCreateParams, MessageParam, Usage } from "../sdk/types.ts";
import type { CacheKeys, Ttl } from "./keys.ts";
import { readBaseline, writeBaseline } from "./baseline.ts";
import type { LaneState } from "./baseline.ts";
import { assessCoverage } from "./coverage.ts";
import type { CoverageState, CoverageVerdict } from "./coverage.ts";
import { cacheBroke, compareFingerprints, diagnoseMiss, fingerprint } from "./miss-diagnosis.ts";
import type { RequestFingerprint } from "./miss-diagnosis.ts";
import type { TranscriptEntry } from "./placement.ts";
import { createHasher } from "./prefix.ts";
import type { Hasher } from "./prefix.ts";
import { MAIN_LANE, createPromptCacheLedger } from "./prompt-cache-ledger.ts";
import type { LedgerRecord, PromptCacheLedger } from "./prompt-cache-ledger.ts";
import { CacheRecovery } from "./recovery.ts";
import type { DegradedEvent } from "./recovery.ts";
import { auditTail } from "./tail-audit.ts";
import type { TailAudit } from "./tail-audit.ts";
import { normalizeUsage } from "./usage.ts";
import type { NormalizedUsage } from "./usage.ts";

type CacheEventSink = (type: string, payload: unknown, requestId?: string) => void;

/** Żądanie przyjęte przez model; brak źródła zapytania oznacza turę wątku głównego. */
interface SettledRequest {
  params: MessageCreateParams;
  message: { usage: Usage };
  requestId: string;
  request: { querySource?: string; skipCacheWrite?: boolean };
}

interface CompactionNote {
  mode: string;
  reason?: string;
}

interface WireMarker {
  where: "request" | "system" | "tools" | "messages";
  index: number;
  ttl?: string;
  scope?: string;
}

/** `baseline` wskazuje plik odcisków torów w katalogu sesji; bez niego odcisk żyje w pamięci procesu. */
interface CacheSessionOptions {
  keys: CacheKeys;
  sink: CacheEventSink;
  history?: readonly { type: string; payload: unknown }[];
  now?: () => number;
  planner?: string;
  baseline?: () => string;
}

const PROTOTYPE_PLANNER = "prototype";

function markerAt(where: WireMarker["where"], index: number, block: unknown): WireMarker | undefined {
  if (typeof block !== "object" || block === null) return undefined;
  const control = (block as { cache_control?: unknown }).cache_control;
  if (typeof control !== "object" || control === null) return undefined;
  const { ttl, scope } = control as { ttl?: unknown; scope?: unknown };
  return { where, index, ...(typeof ttl === "string" ? { ttl } : {}), ...(typeof scope === "string" ? { scope } : {}) };
}

function wireMarkers(params: MessageCreateParams): WireMarker[] {
  const found: (WireMarker | undefined)[] = [markerAt("request", 0, params)];
  if (Array.isArray(params.system)) params.system.forEach((block, index) => found.push(markerAt("system", index, block)));
  (params.tools ?? []).forEach((tool, index) => found.push(markerAt("tools", index, tool)));
  params.messages.forEach((message, index) => {
    if (Array.isArray(message.content)) for (const block of message.content) found.push(markerAt("messages", index, block));
  });
  return found.filter((marker): marker is WireMarker => marker !== undefined);
}

function entriesOf(messages: readonly MessageParam[]): TranscriptEntry[] {
  return messages.map((message) => ({ type: (message.role as string) === "system" ? "api_system" : message.role, message: { content: message.content } }));
}

/** Jak w pierwowzorze: koszyk zapisu odpowiedzi rozstrzyga TTL, a bez koszyków TTL ostatniego znacznika. */
function sampleTtl(usage: Usage, markers: readonly WireMarker[]): Ttl {
  if ((usage.cache_creation?.ephemeral_5m_input_tokens ?? 0) > 0) return "5m";
  if ((usage.cache_creation?.ephemeral_1h_input_tokens ?? 0) > 0) return "1h";
  return markers.at(-1)?.ttl === "1h" ? "1h" : "5m";
}

const OUTCOMES: ReadonlySet<unknown> = new Set(["cold", "uncached", "hit", "miss", "expected"]);

/** Wpis księgi zapisany w `cache.settled` jako ostatnie żądanie podsumowania toru. */
function settledRecord(payload: unknown): { lane: string; record: LedgerRecord } | undefined {
  const row = payload as { lane?: unknown; summary?: { lastRequest?: unknown } } | null;
  const record = row?.summary?.lastRequest as Record<string, unknown> | null | undefined;
  if (typeof record !== "object" || record === null || !OUTCOMES.has(record["outcome"]) || (record["ttl"] !== "5m" && record["ttl"] !== "1h")) return undefined;
  const counts = [record["at"], record["inputTokens"], record["cacheReadTokens"], record["cacheCreationTokens"]];
  if (!counts.every((count) => typeof count === "number" && Number.isFinite(count))) return undefined;
  return { lane: typeof row?.lane === "string" ? row.lane : MAIN_LANE, record: record as unknown as LedgerRecord };
}

/** Wznowiona sesja odtwarza tory księgi z `cache.settled` i okno oczekiwanego spadku z `cache.compact`. */
function replayLedger(ledger: PromptCacheLedger, history: readonly { type: string; payload: unknown }[], now: number): void {
  for (const event of history) {
    if (event.type === "cache.compact") ledger.expectDrop(MAIN_LANE, now);
    const settled = event.type === "cache.settled" ? settledRecord(event.payload) : undefined;
    if (settled === undefined) continue;
    ledger.restore(settled.lane, settled.record);
    if (settled.lane !== MAIN_LANE && settled.record.cacheReadTokens > 0) ledger.touch(MAIN_LANE, settled.record.at);
  }
}

function lastDegradation(history: readonly { type: string; payload: unknown }[]): DegradedEvent | undefined {
  const event = history.findLast((entry) => entry.type === "cache.degraded");
  return event === undefined ? undefined : (event.payload as DegradedEvent);
}

class CacheSession {
  readonly recovery: CacheRecovery;
  readonly ledger: PromptCacheLedger;
  readonly #keys: CacheKeys;
  readonly #sink: CacheEventSink;
  readonly #now: () => number;
  readonly #planner: string;
  readonly #hasher: Hasher;
  readonly #coverage = new Map<string, CoverageState>();
  readonly #previous: Map<string, LaneState>;
  readonly #baseline: (() => string) | undefined;

  constructor(options: CacheSessionOptions) {
    this.#keys = options.keys;
    this.#sink = options.sink;
    this.#now = options.now ?? (() => Date.now());
    this.#planner = options.planner ?? PROTOTYPE_PLANNER;
    this.#hasher = createHasher(options.keys.hash);
    this.#baseline = options.baseline;
    this.#previous = options.baseline === undefined ? new Map() : readBaseline(options.baseline());
    this.ledger = createPromptCacheLedger(options.keys);
    replayLedger(this.ledger, options.history ?? [], this.#now());
    const restored = lastDegradation(options.history ?? []);
    this.recovery = new CacheRecovery(options.keys, (event) => this.#sink("cache.degraded", event, event.requestId ?? undefined), restored?.state);
  }

  /** Tor kompaktacji dotyka toru głównego, gdy czyta jego prefiks, jak żądanie poboczne pierwowzoru. */
  settle(sent: SettledRequest): LedgerRecord {
    const at = this.#now();
    const lane = sent.request.querySource ?? MAIN_LANE;
    const raw = sent.message.usage;
    const usage = normalizeUsage(raw);
    const markers = wireMarkers(sent.params);
    this.recovery.observe(sent.params, raw, sent.requestId);
    const print = this.#fingerprint(sent.params);
    this.#attribute(lane, print, usage, at);
    const record = this.ledger.record(lane, { at, ttl: sampleTtl(raw, markers), inputTokens: usage.inputTokens, cacheReadTokens: usage.cacheReadTokens, cacheCreationTokens: usage.cacheCreationTokens });
    if (lane !== MAIN_LANE && usage.cacheReadTokens > 0) this.ledger.touch(MAIN_LANE, at);
    this.#previous.set(lane, { print, read: usage.cacheReadTokens, at, ttl: record.ttl });
    this.#saveBaseline();
    const coverage = this.#assessCoverage(sent, lane, markers);
    const tail = this.#tail(sent, markers);
    this.#sink(
      "cache.settled",
      {
        requestId: sent.requestId,
        lane,
        querySource: lane,
        usage,
        outcome: record.outcome,
        ...(record.attribution !== undefined ? { attribution: record.attribution } : {}),
        summary: this.ledger.summary(lane, at),
        markers,
        tail: { reason: tail.reason, unexcusedTokens: tail.unexcusedTailTokensEst },
        coverage: coverage?.kind ?? null,
        planner: this.#planner,
      },
      sent.requestId,
    );
    return record;
  }

  /** Po kompaktacji spadek odczytu na torze głównym jest oczekiwany, a nie chybieniem. */
  compacted(note: CompactionNote): void {
    this.ledger.expectDrop(MAIN_LANE, this.#now());
    this.#previous.delete(MAIN_LANE);
    this.#saveBaseline();
    this.#sink("cache.compact", { mode: note.mode, ...(note.reason !== undefined ? { reason: note.reason } : {}) });
  }

  #saveBaseline(): void {
    if (this.#baseline !== undefined) writeBaseline(this.#baseline(), this.#previous);
  }

  #fingerprint(params: MessageCreateParams): RequestFingerprint {
    const input = { system: params.system ?? "", tools: params.tools ?? [], messages: params.messages, model: params.model, ...(params.betas !== undefined ? { betas: params.betas } : {}) };
    return fingerprint(input, this.#hasher, this.#keys);
  }

  #attribute(lane: string, print: RequestFingerprint, usage: NormalizedUsage, at: number): void {
    const previous = this.#previous.get(lane);
    if (previous === undefined || !cacheBroke(previous.read, usage.cacheReadTokens, this.#keys)) return;
    const changes = compareFingerprints(previous.print, print);
    this.ledger.attribute(lane, diagnoseMiss(changes, { ttl: previous.ttl, lastAssistantAgeMs: at - previous.at }, this.#keys));
  }

  #assessCoverage(sent: SettledRequest, lane: string, markers: readonly WireMarker[]): CoverageVerdict | undefined {
    if (markers.length === 0 || sent.request.skipCacheWrite === true) return undefined;
    const verdict = assessCoverage(this.#coverage, lane, sent.message.usage, this.#keys);
    if (verdict.kind === "fire") this.#sink("cache.coverage", { requestId: sent.requestId, lane, verdict }, sent.requestId);
    return verdict;
  }

  /** Ogon po ostatnim znaczniku wiadomości wysłanym na drut. */
  #tail(sent: SettledRequest, markers: readonly WireMarker[]): TailAudit {
    const state = this.recovery.state;
    const lastMarked = markers.filter((marker) => marker.where === "messages").at(-1)?.index ?? -1;
    return auditTail({
      entries: entriesOf(sent.params.messages),
      firstTailIndex: lastMarked + 1,
      cachingOn: markers.length > 0,
      skipCacheWrite: sent.request.skipCacheWrite === true,
      canMarkApiSystem: this.recovery.canMarkApiSystem(),
      terms: { proxyDemoted: state.apiSystemDemoted, experimentalBetasDisabled: false, simulateProxyUsage: this.#keys.simulateProxy, skipMessageCacheMarkers: false },
      whitespaceUnstampable: this.#keys.whitespaceUnstampable,
      oversizedTokens: this.#keys.tailOversizedTokens,
      estimate: (text) => Math.ceil(text.length / this.#keys.charsPerToken),
    });
  }
}

function createCacheSession(options: CacheSessionOptions): CacheSession {
  return new CacheSession(options);
}

export { CacheSession, createCacheSession, wireMarkers };
export type { CacheEventSink, CacheSessionOptions, CompactionNote, SettledRequest, WireMarker };
