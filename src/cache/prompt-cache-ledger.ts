// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł księgi prompt-cache. Odpowiada za ocenę każdego żądania względem poprzedniego
// (zimny start, brak cache, trafienie, chybienie, oczekiwana przebudowa), zliczanie
// trafień i chybień per tor, przypisywanie przyczyn chybienia, stan ciepła cache
// i podsumowanie czytane przez rdzeń oraz wiersz statusu dla operatora.

import type { CacheKeys, Ttl } from "./keys.ts";

// --- Przyczyny chybienia z etykietami ---
/** Osiemnaście przyczyn chybienia pierwowzoru z etykietami po angielsku do wiersza statusu. */
const MISS_CAUSE_LABELS = {
  system_prompt_changed: "system prompt changed",
  tools_changed: "tool definitions changed",
  model_changed: "model changed",
  fast_mode_changed: "fast mode toggled",
  cache_scope_or_ttl_changed: "cache scope or TTL changed",
  betas_changed: "beta headers changed",
  effort_changed: "effort changed",
  thinking_mode_changed: "thinking toggled",
  thinking_display_changed: "thinking display changed",
  auto_mode_changed: "auto mode toggled",
  overage_changed: "usage-limit state changed",
  extra_body_changed: "extra request fields changed",
  defer_loading_changed: "deferred tool loading changed",
  messages_rewritten: "earlier messages changed",
  ttl_expired_5m: "idle past the 5m TTL",
  ttl_expired_1h: "idle past the 1h TTL",
  likely_server_side: "prompt unchanged - likely server-side",
  unknown: "unknown",
} as const;

/** Nazwa przyczyny chybienia z zamkniętego zbioru. */
type MissCause = keyof typeof MISS_CAUSE_LABELS;

/** Atrybucja chybienia: przyczyny oraz liczby narzędzi i zmiana długości systemu, gdy dotyczą. */
interface MissAttribution {
  causes: MissCause[];
  toolsAdded?: number;
  toolsRemoved?: number;
  systemCharDelta?: number;
}

// --- Wpis, wynik i podsumowanie ---
/** Wynik oceny żądania: zimny start, brak cache, trafienie, chybienie, oczekiwana przebudowa. */
type Outcome = "cold" | "uncached" | "hit" | "miss" | "expected";

/** Próbka jednego żądania: czas, TTL i tokeny wejścia, odczytu i zapisu cache. */
interface RequestSample {
  at: number;
  ttl: Ttl;
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/** Wpis księgi: próbka z wynikiem oceny i opcjonalną atrybucją chybienia. */
interface LedgerRecord extends RequestSample {
  outcome: Outcome;
  attribution?: MissAttribution;
}

/**
 * Podsumowanie toru czytane przez rdzeń: liczniki, udział odczytu, ostatnie chybienie, ciepło
 * cache.
 */
interface PromptCacheSummary {
  requests: number;
  hits: number;
  misses: number;
  expectedRebuilds: number;
  coldStarts: number;
  hitRatio: number | null;
  cacheWriteTokens: number;
  missRecacheTokens: number;
  lastMissAt: number | null;
  lastMissAttribution: MissAttribution | null;
  missCauses: Record<string, number>;
  lastRequest: LedgerRecord | null;
  cachingObserved: boolean;
  lastActivityAt: number | null;
  expiresAt: number | null;
  warm: boolean;
}

/**
 * Progi księgi: długość pierścienia, próg trafienia, minimalny spadek, czasy TTL w milisekundach.
 */
interface LedgerLimits {
  laneEntries: number;
  hitRatio: number;
  missMinTokens: number;
  ttlMs: { "5m": number; "1h": number };
}

// --- Tor księgi: pierścień wpisów i liczniki ---
/**
 * Tor księgi: pierścień wpisów, liczniki i stan jednorazowych zapowiedzi. Ocena porównuje bieżące
 * żądanie z poprzednim: trafienie gdy odczyt pokrywa próg porównywalnej sumy albo niepokryty
 * brak jest mniejszy niż minimum; spadek zapowiedziany w oknie TTL jest przebudową oczekiwaną.
 */
class Lane {
  readonly entries: LedgerRecord[] = [];
  requests = 0;
  hits = 0;
  misses = 0;
  expectedRebuilds = 0;
  coldStarts = 0;
  cacheReadTokens = 0;
  cacheCreationTokens = 0;
  inputTokens = 0;
  missRecacheTokens = 0;
  lastMissAt: number | null = null;
  lastMissAttribution: MissAttribution | null = null;
  missCauses: Record<string, number> = {};
  pendingAttribution: MissAttribution | null = null;
  dropExpectedAt: number | null = null;
  touchedAt: number | null = null;
  readonly #limits: LedgerLimits;

  constructor(limits: LedgerLimits) {
    this.#limits = limits;
  }

  touch(at: number): void {
    if (this.entries.length > 0) this.touchedAt = Math.max(this.touchedAt ?? 0, at);
  }

  expectDrop(at: number): void {
    this.dropExpectedAt = at;
  }

  attribute(attribution: MissAttribution): void {
    this.pendingAttribution = attribution;
  }

  record(sample: RequestSample): LedgerRecord {
    const previous = this.entries.at(-1) ?? null;
    const dropExpected = this.dropExpectedAt;
    this.dropExpectedAt = null;
    const attribution = this.pendingAttribution;
    this.pendingAttribution = null;
    const withinTtl =
      dropExpected !== null && previous !== null && sample.at - Math.max(previous.at, this.touchedAt ?? 0) < this.#limits.ttlMs[previous.ttl];
    const anyCache = this.cacheReadTokens + this.cacheCreationTokens > 0 || sample.cacheReadTokens + sample.cacheCreationTokens > 0;
    let outcome: Outcome;
    if (previous === null) outcome = "cold";
    else if (!anyCache) outcome = "uncached";
    else if (previous.cacheReadTokens + previous.cacheCreationTokens === 0 && sample.cacheReadTokens + sample.cacheCreationTokens > 0) outcome = "cold";
    else {
      const previousTotal = previous.inputTokens + previous.cacheReadTokens + previous.cacheCreationTokens;
      const currentTotal = sample.inputTokens + sample.cacheReadTokens + sample.cacheCreationTokens;
      const comparable = Math.min(previousTotal, currentTotal);
      const uncovered = comparable - sample.cacheReadTokens;
      outcome = sample.cacheReadTokens < comparable * this.#limits.hitRatio && uncovered >= this.#limits.missMinTokens ? (withinTtl ? "expected" : "miss") : "hit";
    }
    const ttl = sample.cacheCreationTokens === 0 && previous !== null ? previous.ttl : sample.ttl;
    const record: LedgerRecord = outcome === "miss" && attribution !== null ? { ...sample, ttl, outcome, attribution } : { ...sample, ttl, outcome };
    this.entries.push(record);
    if (this.entries.length > this.#limits.laneEntries) this.entries.shift();
    this.requests++;
    this.cacheReadTokens += sample.cacheReadTokens;
    this.cacheCreationTokens += sample.cacheCreationTokens;
    this.inputTokens += sample.inputTokens;
    switch (outcome) {
      case "hit":
        this.hits++;
        break;
      case "miss":
        this.misses++;
        this.missRecacheTokens += sample.cacheCreationTokens;
        this.lastMissAt = sample.at;
        this.lastMissAttribution = attribution;
        for (const cause of attribution?.causes ?? []) this.missCauses[cause] = (this.missCauses[cause] ?? 0) + 1;
        break;
      case "expected":
        this.expectedRebuilds++;
        break;
      case "cold":
        this.coldStarts++;
        break;
      case "uncached":
        break;
    }
    return record;
  }

  summary(now: number): PromptCacheSummary {
    const total = this.cacheReadTokens + this.cacheCreationTokens + this.inputTokens;
    const last = this.entries.at(-1) ?? null;
    const ttlMs = this.#limits.ttlMs[last?.ttl ?? "5m"];
    const lastHadCache = last !== null && last.cacheReadTokens + last.cacheCreationTokens > 0;
    const activity = last !== null ? Math.max(last.at, this.touchedAt ?? 0) : 0;
    return {
      requests: this.requests,
      hits: this.hits,
      misses: this.misses,
      expectedRebuilds: this.expectedRebuilds,
      coldStarts: this.coldStarts,
      hitRatio: total > 0 ? this.cacheReadTokens / total : null,
      cacheWriteTokens: this.cacheCreationTokens,
      missRecacheTokens: this.missRecacheTokens,
      lastMissAt: this.lastMissAt,
      lastMissAttribution: this.lastMissAttribution,
      missCauses: { ...this.missCauses },
      lastRequest: last,
      cachingObserved: this.cacheReadTokens + this.cacheCreationTokens > 0,
      lastActivityAt: last !== null ? activity : null,
      expiresAt: last !== null && lastHadCache ? activity + ttlMs : null,
      warm: last !== null && lastHadCache && now - activity < ttlMs,
    };
  }

  estimateRecacheTokens(): number | null {
    const last = this.entries.at(-1);
    if (last === undefined) return 0;
    if (this.dropExpectedAt !== null) return null;
    return last.inputTokens + last.cacheReadTokens + last.cacheCreationTokens;
  }
}

// --- Księga wielu torów czytana przez rdzeń ---
/** Domyślny tor księgi dla wątku głównego. */
const MAIN_LANE = "main";

/**
 * Księga wielu torów: tworzy tor przy pierwszym zapisie, deleguje ocenę i podsumowania, wybiera
 * TTL następnego żądania z ostatniego wpisu i pozwala wyczyścić tor albo wszystko.
 */
class PromptCacheLedger {
  readonly #lanes = new Map<string, Lane>();
  readonly #limits: LedgerLimits;

  constructor(limits: LedgerLimits) {
    this.#limits = limits;
  }

  #lane(lane: string): Lane {
    let found = this.#lanes.get(lane);
    if (found === undefined) {
      found = new Lane(this.#limits);
      this.#lanes.set(lane, found);
    }
    return found;
  }

  record(lane: string, sample: RequestSample): LedgerRecord {
    return this.#lane(lane).record(sample);
  }

  expectDrop(lane: string, at: number): void {
    this.#lanes.get(lane)?.expectDrop(at);
  }

  attribute(lane: string, attribution: MissAttribution): void {
    this.#lanes.get(lane)?.attribute(attribution);
  }

  touch(lane: string, at: number): void {
    this.#lanes.get(lane)?.touch(at);
  }

  summary(lane: string, now: number): PromptCacheSummary {
    return (this.#lanes.get(lane) ?? new Lane(this.#limits)).summary(now);
  }

  estimateRecacheTokens(lane: string): number | null {
    const found = this.#lanes.get(lane);
    return found === undefined ? 0 : found.estimateRecacheTokens();
  }

  nextTtl(lane: string, fallback: Ttl): Ttl {
    const last = this.#lanes.get(lane)?.entries.at(-1);
    if (last === undefined) return fallback;
    return this.#limits.ttlMs[last.ttl] >= this.#limits.ttlMs["1h"] ? "1h" : "5m";
  }

  clear(lane?: string): void {
    if (lane === undefined) this.#lanes.clear();
    else this.#lanes.delete(lane);
  }
}

/** Tworzy księgę z progami odczytanymi z kluczy sektora. */
function createPromptCacheLedger(keys: CacheKeys): PromptCacheLedger {
  return new PromptCacheLedger({ laneEntries: keys.ledgerLaneEntries, hitRatio: keys.ledgerHitRatio, missMinTokens: keys.ledgerMissMinTokens, ttlMs: keys.ttlMs });
}

// --- Wiersz statusu dla operatora ---
/** Zapis odstępu czasu w sekundach, minutach albo godzinach do wiersza statusu. */
function relative(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return seconds + "s";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + "m";
  return Math.round(minutes / 60) + "h";
}

/**
 * Wiersz statusu toru dla operatora: żądania, udział odczytu, chybienia z przyczyną i tokenami
 * przebudowy, oczekiwane przebudowy, ciepło albo zimno z szacunkiem ponownego zapisu.
 */
function statusLine(lane: string, summary: PromptCacheSummary, now: number, recacheTokens: number | null): string {
  if (!summary.cachingObserved) return "Prompt cache (" + lane + "): no prompt caching reported by the API";
  const parts = [summary.requests + " requests"];
  if (summary.hitRatio !== null) parts.push(Math.round(summary.hitRatio * 100) + "% of input tokens from cache");
  if (summary.misses === 0) parts.push("no misses");
  else {
    const cause = summary.lastMissAttribution?.causes[0];
    const label = cause !== undefined ? MISS_CAUSE_LABELS[cause] : MISS_CAUSE_LABELS.unknown;
    const ago = summary.lastMissAt !== null ? relative(now - summary.lastMissAt) + " ago" : "unknown time";
    parts.push(summary.misses + " misses (last " + ago + " - likely cause: " + label + ", " + summary.missRecacheTokens + " tokens re-cached)");
  }
  if (summary.expectedRebuilds > 0) parts.push(summary.expectedRebuilds + " expected rebuilds (compaction or tool-result clearing)");
  if (summary.warm && summary.lastActivityAt !== null && summary.lastRequest !== null)
    parts.push("warm (" + summary.lastRequest.ttl + ", last activity " + relative(now - summary.lastActivityAt) + " ago)");
  else if (summary.lastActivityAt !== null) {
    const recache = recacheTokens === null ? "" : ", next turn re-caches ~" + recacheTokens + " tokens";
    parts.push("cold - idle " + relative(now - summary.lastActivityAt) + recache);
  }
  return "Prompt cache (" + lane + "): " + parts.join(" · ");
}

export { MAIN_LANE, MISS_CAUSE_LABELS, PromptCacheLedger, createPromptCacheLedger, statusLine };
export type { LedgerLimits, LedgerRecord, MissAttribution, MissCause, Outcome, PromptCacheSummary, RequestSample };
