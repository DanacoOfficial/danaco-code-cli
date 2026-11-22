// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: status (sektor cache Danaco Code).
// Odpowiedzialność: moduł odtwarza stan buforowania sesji z dziennika, agregując zużycie oraz
//   zdarzenia planowania, rozliczenia, degradacji, pokrycia i kompaktacji w jedną strukturę stanu
//   wraz z czytelnym wierszem statusu.
// Zależności: typ zdarzenia z sektora rdzenia, typ danych rozliczeniowych z sektora usługi modelu,
//   typ modelu kosztu, funkcje i typy księgi buforowania oraz funkcja normalizacji zużycia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvelopedEvent } from "../core/event.ts";
import type { Usage } from "../sdk/types.ts";
import type { CostModel } from "./cost-model.ts";
import { MAIN_LANE, MISS_CAUSE_LABELS, statusLine } from "./prompt-cache-ledger.ts";
import type { MissCause, Outcome, PromptCacheSummary } from "./prompt-cache-ledger.ts";
import { normalizeUsage } from "./usage.ts";

/** Pomocniczy typ wiersza ładunku zdarzenia o kluczach tekstowych i wartościach nieznanego typu. */
type Row = Readonly<Record<string, unknown>>;

/**
 * Sumy zbiorcze buforowania. Pola gromadzą liczbę żądań, tokenów wejścia, odczytu i zapisu, zapisu
 * o długim czasie życia, udział tokenów z bufora oraz jednostki zaoszczędzone i wydane.
 */
interface CacheTotals {
  requests: number;
  inputTokens: number;
  readTokens: number;
  writeTokens: number;
  write1hTokens: number;
  hitRatio: number | null;
  savedUnits: number;
  spentUnits: number;
}

/**
 * Rozliczone żądanie. Pola zawierają identyfikator żądania, wynik oceny, rozpoznane przyczyny oraz
 * podsumowanie ogona albo wartość pustą.
 */
interface SettledRequest {
  requestId: string;
  outcome: Outcome | null;
  causes: string[];
  tail: { reason: string; unexcusedTokens: number } | null;
}

/**
 * Zaplanowany czas życia. Pola zawierają źródło zapytania, czas życia konfiguracji systemowej oraz
 * wiadomości, a także przyczynę wyboru.
 */
interface PlannedTtl {
  querySource: string;
  systemTtl: string;
  messagesTtl: string | null;
  reason: string;
}

/**
 * Stan buforowania sesji odtworzony z dziennika. Struktura gromadzi tor, planistę, sumy zbiorcze,
 * podsumowanie toru, dane ostatniego żądania i chybienia, stan degradacji, pokrycia i kompaktacji,
 * zaplanowany czas życia oraz gotowy wiersz statusu.
 */
interface CacheStatus {
  lane: string;
  planner: string;
  totals: CacheTotals;
  summary: PromptCacheSummary | null;
  last: SettledRequest | null;
  lastMissLabel: string | null;
  recacheTokens: number | null;
  degraded: { action: string; state: string } | null;
  coverage: string | null;
  compact: { mode: string; reason: string | null } | null;
  planned: PlannedTtl | null;
  statusLine: string;
}

/**
 * Parametry odtwarzania stanu. Pole `planner` zawiera nazwę planisty, `cost` model kosztu, a `now`
 * bieżący znacznik czasu.
 */
interface StatusOptions {
  planner: string;
  cost: CostModel;
  now: number;
}

/**
 * Akumulator stanu gromadzący cząstkowe wyniki podczas przetwarzania kolejnych zdarzeń dziennika.
 */
interface Accumulator {
  totals: CacheTotals;
  settled: { seq: number; payload: Row } | null;
  compactSeq: number;
  degraded: CacheStatus["degraded"];
  coverage: string | null;
  compact: CacheStatus["compact"];
  planned: PlannedTtl | null;
}

function rowOf(value: unknown): Row | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Row) : undefined;
}

function textOf(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Stan degradacji jako lista włączonych flag, na przykład `scopeRefused`. */
function stateFlags(state: Row | undefined): string {
  const flags = Object.entries(state ?? {}).flatMap(([name, value]) => (value === true ? [name] : []));
  return flags.length === 0 ? "brak" : flags.join(", ");
}

function countOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function addUsage(acc: Accumulator, payload: Row, cost: CostModel): void {
  const usage = rowOf(payload["usage"]);
  if (usage === undefined) return;
  const normalized = normalizeUsage(usage as unknown as Usage);
  const totals = acc.totals;
  totals.requests++;
  totals.inputTokens += normalized.inputTokens;
  totals.readTokens += normalized.cacheReadTokens;
  totals.writeTokens += normalized.cacheCreationTokens;
  totals.write1hTokens += normalized.cacheCreation1h;
  totals.savedUnits += cost.savingPerRead(normalized.cacheReadTokens);
  totals.spentUnits += cost.writeCost(normalized.cacheCreation5m, "5m") + cost.writeCost(normalized.cacheCreation1h, "1h");
}

type Handler = (acc: Accumulator, payload: Row, seq: number, cost: CostModel) => void;

/** Tor inny niż główny nie zmienia stanu panelu; brak pola `lane` oznacza tor główny. */
const HANDLERS: Readonly<Record<string, Handler>> = {
  "usage.settled": (acc, payload, _seq, cost) => addUsage(acc, payload, cost),
  "cache.settled": (acc, payload, seq) => {
    if ((textOf(payload["lane"]) ?? MAIN_LANE) === MAIN_LANE) acc.settled = { seq, payload };
  },
  "cache.compact": (acc, payload, seq) => {
    acc.compactSeq = seq;
    acc.compact = { mode: textOf(payload["mode"]) ?? "shared", reason: textOf(payload["reason"]) };
  },
  "cache.degraded": (acc, payload) => {
    acc.degraded = { action: textOf(payload["action"]) ?? "", state: stateFlags(rowOf(payload["state"])) };
  },
  "cache.coverage": (acc, payload) => {
    acc.coverage = textOf(payload["verdict"]) ?? textOf(rowOf(payload["verdict"])?.["kind"]);
  },
  "cache.planned": (acc, payload) => {
    acc.planned = {
      querySource: textOf(payload["querySource"]) ?? "",
      systemTtl: textOf(payload["systemTtl"]) ?? "",
      messagesTtl: textOf(payload["messagesTtl"]),
      reason: textOf(payload["reason"]) ?? "",
    };
  },
};

function settledRequest(payload: Row): SettledRequest {
  const attribution = rowOf(payload["attribution"]);
  const causes = Array.isArray(attribution?.["causes"]) ? (attribution["causes"] as unknown[]).filter((cause): cause is string => typeof cause === "string") : [];
  const tail = rowOf(payload["tail"]);
  return {
    requestId: textOf(payload["requestId"]) ?? "",
    outcome: (textOf(payload["outcome"]) as Outcome | null) ?? null,
    causes,
    tail: tail === undefined ? null : { reason: textOf(tail["reason"]) ?? "", unexcusedTokens: countOf(tail["unexcusedTokens"]) },
  };
}

function missLabel(summary: PromptCacheSummary | null): string | null {
  const cause = summary?.lastMissAttribution?.causes[0];
  if (summary === null || summary.misses === 0) return null;
  return cause !== undefined && cause in MISS_CAUSE_LABELS ? MISS_CAUSE_LABELS[cause as MissCause] : MISS_CAUSE_LABELS.unknown;
}

/** Po kompaktacji, przed kolejnym żądaniem, przebudowa jest oczekiwana i nie ma szacunku. */
function recacheEstimate(acc: Accumulator, summary: PromptCacheSummary | null): number | null {
  if (acc.settled !== null && acc.compactSeq > acc.settled.seq) return null;
  if (acc.settled === null && acc.compactSeq > 0) return null;
  const last = summary?.lastRequest;
  return last === undefined || last === null ? 0 : last.inputTokens + last.cacheReadTokens + last.cacheCreationTokens;
}

function totalsLine(totals: CacheTotals): string {
  if (totals.requests === 0) return "Prompt cache (" + MAIN_LANE + "): no requests yet";
  const parts = [totals.requests + " requests"];
  if (totals.hitRatio !== null) parts.push(Math.round(totals.hitRatio * 100) + "% of input tokens from cache");
  parts.push(totals.readTokens + " read", totals.writeTokens + " written");
  return "Prompt cache (" + MAIN_LANE + "): " + parts.join(" · ");
}

/**
 * Odtwarza stan buforowania sesji przez agregację zdarzeń dziennika.
 *
 * @param events Zdarzenia dziennika w kolejności wystąpienia.
 * @param options Parametry odtwarzania stanu.
 * @returns Stan buforowania sesji wraz z sumami zbiorczymi i wierszem statusu.
 */
function reduceCacheEvents(events: readonly EnvelopedEvent[], options: StatusOptions): CacheStatus {
  const acc: Accumulator = {
    totals: { requests: 0, inputTokens: 0, readTokens: 0, writeTokens: 0, write1hTokens: 0, hitRatio: null, savedUnits: 0, spentUnits: 0 },
    settled: null,
    compactSeq: 0,
    degraded: null,
    coverage: null,
    compact: null,
    planned: null,
  };
  for (const event of events) HANDLERS[event.type]?.(acc, rowOf(event.payload) ?? {}, event.seq, options.cost);
  const totals = acc.totals;
  const all = totals.inputTokens + totals.readTokens + totals.writeTokens;
  totals.hitRatio = all > 0 ? totals.readTokens / all : null;
  const summary = (rowOf(acc.settled?.payload["summary"]) as PromptCacheSummary | undefined) ?? null;
  const recacheTokens = recacheEstimate(acc, summary);
  return {
    lane: MAIN_LANE,
    planner: options.planner,
    totals,
    summary,
    last: acc.settled === null ? null : settledRequest(acc.settled.payload),
    lastMissLabel: missLabel(summary),
    recacheTokens,
    degraded: acc.degraded,
    coverage: acc.coverage,
    compact: acc.compact,
    planned: acc.planned,
    statusLine: summary === null ? totalsLine(totals) : statusLine(MAIN_LANE, summary, options.now, recacheTokens),
  };
}

export { reduceCacheEvents };
export type { CacheStatus, CacheTotals, PlannedTtl, SettledRequest, StatusOptions };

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
