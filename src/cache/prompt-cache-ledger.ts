// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prompt-cache-ledger (sektor cache Danaco Code).
// Odpowiedzialność: moduł prowadzi księgę buforowania promptu, która ocenia każde żądanie
//   względem poprzedniego jako zimny start, trafienie, chybienie albo oczekiwaną przebudowę oraz
//   utrzymuje liczniki osobno dla każdego toru i składa czytelny wiersz statusu.
// Zależności: typy `CacheKeys` oraz `Ttl` z modułu konfiguracji sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CacheKeys, Ttl } from "./keys.ts";

/** Odwzorowanie przyczyn chybienia na etykiety tekstowe po angielsku prezentowane w wierszu statusu. */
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

/** Przyczyna chybienia bufora odpowiadająca kluczowi odwzorowania etykiet. */
type MissCause = keyof typeof MISS_CAUSE_LABELS;

/**
 * Przypisanie chybienia. Pole `causes` zawiera rozpoznane przyczyny, a opcjonalne pola liczbowe
 * liczbę dodanych i usuniętych narzędzi oraz zmianę liczby znaków konfiguracji systemowej.
 */
interface MissAttribution {
  causes: MissCause[];
  toolsAdded?: number;
  toolsRemoved?: number;
  systemCharDelta?: number;
}

/** Wynik oceny żądania: zimny start, brak buforowania, trafienie, chybienie albo oczekiwana przebudowa. */
type Outcome = "cold" | "uncached" | "hit" | "miss" | "expected";

/**
 * Próbka żądania. Pola zawierają znacznik czasu, czas życia oraz liczby tokenów wejścia, odczytu
 * z bufora i zapisu do bufora.
 */
interface RequestSample {
  at: number;
  ttl: Ttl;
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/**
 * Zapis księgi rozszerzający próbkę żądania o wynik oceny oraz opcjonalne przypisanie chybienia.
 */
interface LedgerRecord extends RequestSample {
  outcome: Outcome;
  attribution?: MissAttribution;
}

/**
 * Podsumowanie toru buforowania. Struktura gromadzi liczby żądań, trafień, chybień, przebudowań
 * i zimnych startów, udział tokenów z bufora, liczby tokenów zapisu i ponownego zapisu, dane
 * ostatniego chybienia oraz znaczniki aktywności i ważności bufora.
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
 * Limity księgi. Pole `laneEntries` określa maksymalną liczbę zapisów toru, `hitRatio` próg udziału
 * odczytu uznawany za trafienie, `missMinTokens` minimalny spadek tokenów kwalifikujący chybienie,
 * a `ttlMs` czasy życia w milisekundach.
 */
interface LedgerLimits {
  laneEntries: number;
  hitRatio: number;
  missMinTokens: number;
  ttlMs: { "5m": number; "1h": number };
}

/**
 * Tor księgi buforowania gromadzący zapisy oraz liczniki jednego toru. Trafieniem jest odczyt
 * pokrywający próg porównywalnej sumy albo niepokryty brak mniejszy od minimum, a spadek zapowiedziany
 * w oknie czasu życia jest przebudową oczekiwaną.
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

  /**
   * Tworzy tor o zadanych limitach księgi.
   *
   * @param limits Limity księgi stosowane do oceny żądań oraz utrzymania zapisów.
   */
  constructor(limits: LedgerLimits) {
    this.#limits = limits;
  }

  /**
   * Odnotowuje aktywność toru bez dodawania zapisu, aktualizując znacznik ostatniej aktywności.
   *
   * @param at Znacznik czasu aktywności.
   */
  touch(at: number): void {
    if (this.entries.length > 0) this.touchedAt = Math.max(this.touchedAt ?? 0, at);
  }

  /**
   * Zapowiada spodziewany spadek odczytu w oknie czasu życia, co pozwala zaklasyfikować następne
   * żądanie jako przebudowę oczekiwaną.
   *
   * @param at Znacznik czasu zapowiedzi spadku.
   */
  expectDrop(at: number): void {
    this.dropExpectedAt = at;
  }

  /**
   * Zapamiętuje przypisanie chybienia do zastosowania przy następnym zapisie.
   *
   * @param attribution Przypisanie chybienia.
   */
  attribute(attribution: MissAttribution): void {
    this.pendingAttribution = attribution;
  }

  /**
   * Ocenia próbkę żądania względem poprzedniego zapisu, wyznacza wynik oceny i dodaje zapis do toru.
   *
   * @param sample Próbka bieżącego żądania.
   * @returns Zapis księgi z wyznaczonym wynikiem oraz ewentualnym przypisaniem chybienia.
   */
  record(sample: RequestSample): LedgerRecord {
    const previous = this.entries.at(-1) ?? null;
    const dropExpected = this.dropExpectedAt;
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
    this.restore(record);
    return record;
  }

  /**
   * Dodaje do toru zapis o już ustalonym wyniku i aktualizuje liczniki toru. Metoda odtwarza tory
   * z dziennika podczas wznowienia sesji.
   *
   * @param record Zapis księgi o ustalonym wyniku.
   */
  restore(record: LedgerRecord): void {
    this.dropExpectedAt = null;
    this.entries.push(record);
    if (this.entries.length > this.#limits.laneEntries) this.entries.shift();
    this.requests++;
    this.cacheReadTokens += record.cacheReadTokens;
    this.cacheCreationTokens += record.cacheCreationTokens;
    this.inputTokens += record.inputTokens;
    switch (record.outcome) {
      case "hit":
        this.hits++;
        break;
      case "miss":
        this.misses++;
        this.missRecacheTokens += record.cacheCreationTokens;
        this.lastMissAt = record.at;
        this.lastMissAttribution = record.attribution ?? null;
        for (const cause of record.attribution?.causes ?? []) this.missCauses[cause] = (this.missCauses[cause] ?? 0) + 1;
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
  }

  /**
   * Składa podsumowanie toru na podstawie zgromadzonych zapisów oraz liczników.
   *
   * @param now Bieżący znacznik czasu używany do oceny ważności bufora.
   * @returns Podsumowanie toru buforowania.
   */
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

  /**
   * Szacuje liczbę tokenów, które zostaną ponownie zapisane do bufora w następnej turze.
   *
   * @returns Oszacowana liczba tokenów; zero przy braku zapisów albo wartość pusta, gdy zapowiedziano
   *   spadek.
   */
  estimateRecacheTokens(): number | null {
    const last = this.entries.at(-1);
    if (last === undefined) return 0;
    if (this.dropExpectedAt !== null) return null;
    return last.inputTokens + last.cacheReadTokens + last.cacheCreationTokens;
  }
}

/** Identyfikator toru głównego księgi buforowania. */
const MAIN_LANE = "main";

/**
 * Księga buforowania promptu utrzymująca osobny tor dla każdego identyfikatora. Księga kieruje
 * operacje zapisu, oceny i podsumowania do właściwego toru, tworząc tory na żądanie.
 */
class PromptCacheLedger {
  readonly #lanes = new Map<string, Lane>();
  readonly #limits: LedgerLimits;

  /**
   * Tworzy księgę o zadanych limitach.
   *
   * @param limits Limity księgi stosowane do wszystkich torów.
   */
  constructor(limits: LedgerLimits) {
    this.#limits = limits;
  }

  /**
   * Zwraca tor o podanym identyfikatorze, tworząc go przy pierwszym użyciu.
   *
   * @param lane Identyfikator toru.
   * @returns Tor księgi o podanym identyfikatorze.
   */
  #lane(lane: string): Lane {
    let found = this.#lanes.get(lane);
    if (found === undefined) {
      found = new Lane(this.#limits);
      this.#lanes.set(lane, found);
    }
    return found;
  }

  /**
   * Ocenia i zapisuje próbkę żądania we wskazanym torze.
   *
   * @param lane Identyfikator toru.
   * @param sample Próbka żądania.
   * @returns Zapis księgi z wyznaczonym wynikiem.
   */
  record(lane: string, sample: RequestSample): LedgerRecord {
    return this.#lane(lane).record(sample);
  }

  /**
   * Dodaje do wskazanego toru zapis o ustalonym wyniku, odtwarzając stan z dziennika.
   *
   * @param lane Identyfikator toru.
   * @param record Zapis księgi o ustalonym wyniku.
   */
  restore(lane: string, record: LedgerRecord): void {
    this.#lane(lane).restore(record);
  }

  /**
   * Zapowiada spodziewany spadek odczytu we wskazanym torze.
   *
   * @param lane Identyfikator toru.
   * @param at Znacznik czasu zapowiedzi spadku.
   */
  expectDrop(lane: string, at: number): void {
    this.#lanes.get(lane)?.expectDrop(at);
  }

  /**
   * Zapamiętuje przypisanie chybienia dla wskazanego toru.
   *
   * @param lane Identyfikator toru.
   * @param attribution Przypisanie chybienia.
   */
  attribute(lane: string, attribution: MissAttribution): void {
    this.#lanes.get(lane)?.attribute(attribution);
  }

  /**
   * Odnotowuje aktywność wskazanego toru bez dodawania zapisu.
   *
   * @param lane Identyfikator toru.
   * @param at Znacznik czasu aktywności.
   */
  touch(lane: string, at: number): void {
    this.#lanes.get(lane)?.touch(at);
  }

  /**
   * Składa podsumowanie wskazanego toru; nieznany tor daje podsumowanie puste.
   *
   * @param lane Identyfikator toru.
   * @param now Bieżący znacznik czasu.
   * @returns Podsumowanie toru buforowania.
   */
  summary(lane: string, now: number): PromptCacheSummary {
    return (this.#lanes.get(lane) ?? new Lane(this.#limits)).summary(now);
  }

  /**
   * Szacuje liczbę tokenów do ponownego zapisu dla wskazanego toru.
   *
   * @param lane Identyfikator toru.
   * @returns Oszacowana liczba tokenów; zero dla nieznanego toru albo wartość pusta przy zapowiedzi
   *   spadku.
   */
  estimateRecacheTokens(lane: string): number | null {
    const found = this.#lanes.get(lane);
    return found === undefined ? 0 : found.estimateRecacheTokens();
  }

  /**
   * Wyznacza czas życia następnego żądania dla wskazanego toru na podstawie ostatniego zapisu.
   *
   * @param lane Identyfikator toru.
   * @param fallback Czas życia zwracany przy braku zapisów.
   * @returns Czas życia następnego żądania.
   */
  nextTtl(lane: string, fallback: Ttl): Ttl {
    const last = this.#lanes.get(lane)?.entries.at(-1);
    if (last === undefined) return fallback;
    return this.#limits.ttlMs[last.ttl] >= this.#limits.ttlMs["1h"] ? "1h" : "5m";
  }

  /**
   * Usuwa zapisy wskazanego toru albo wszystkich torów.
   *
   * @param lane Identyfikator toru; brak wartości usuwa wszystkie tory.
   */
  clear(lane?: string): void {
    if (lane === undefined) this.#lanes.clear();
    else this.#lanes.delete(lane);
  }
}

/**
 * Tworzy księgę buforowania promptu na podstawie konfiguracji sektora.
 *
 * @param keys Konfiguracja sektora buforowania.
 * @returns Księga buforowania promptu o limitach wynikających z konfiguracji.
 */
function createPromptCacheLedger(keys: CacheKeys): PromptCacheLedger {
  return new PromptCacheLedger({ laneEntries: keys.ledgerLaneEntries, hitRatio: keys.ledgerHitRatio, missMinTokens: keys.ledgerMissMinTokens, ttlMs: keys.ttlMs });
}

/**
 * Formatuje czas trwania w milisekundach jako zwięzły tekst względny w sekundach, minutach albo
 * godzinach.
 *
 * @param ms Czas trwania w milisekundach.
 * @returns Zwięzły tekst względny czasu trwania.
 */
function relative(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return seconds + "s";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + "m";
  return Math.round(minutes / 60) + "h";
}

/**
 * Składa czytelny wiersz statusu toru z jego podsumowania.
 *
 * @param lane Identyfikator toru.
 * @param summary Podsumowanie toru buforowania.
 * @param now Bieżący znacznik czasu.
 * @param recacheTokens Oszacowana liczba tokenów do ponownego zapisu albo wartość pusta.
 * @returns Wiersz statusu toru w postaci tekstowej.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
