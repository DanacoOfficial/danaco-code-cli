// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł księgi oszczędności. Odpowiada za zapis skutków planu z usage
// (odczyty, zapisy 5m/1h, zaoszczędzone i wydane jednostki) per sesja i agent.

import type { Usage } from "../sdk/types.ts";
import type { CostModel } from "./cost-model.ts";
import type { CachePlan } from "./allocator.ts";

// --- Wpis, sumy, zakres i kontrakt księgi ---
/** Wpis księgi oszczędności: tokeny odczytane i zapisane oraz jednostki zaoszczędzone i wydane. */
interface LedgerEntry {
  at: number;
  sessionId: string;
  agentId: string | undefined;
  prefixHash: string;
  breakpoints: number;
  readTokens: number;
  write5mTokens: number;
  write1hTokens: number;
  savedUnits: number;
  spentUnits: number;
}

/** Sumy księgi dla filtra wraz z udziałem wpisów z odczytem z cache. */
interface LedgerTotals {
  entries: number;
  readTokens: number;
  writeTokens: number;
  savedUnits: number;
  spentUnits: number;
  hitRate: number;
}

/** Zakres wpisu: sesja i opcjonalnie agent. */
interface LedgerScope {
  sessionId: string;
  agentId?: string;
}

/** Kontrakt księgi oszczędności: zapis skutków planu, sumy, wpisy i stabilność prefiksu. */
interface Ledger {
  record(scope: LedgerScope, plan: CachePlan, usage: Usage, at: number): LedgerEntry;
  totals(filter?: Partial<LedgerScope>): LedgerTotals;
  entries(filter?: Partial<LedgerScope>): readonly LedgerEntry[];
  stabilityOf(prefixHash: string): number;
}

// --- Filtrowanie wpisów po zakresie ---
/** Czy wpis pasuje do filtra zakresu; brak filtra pasuje do wszystkiego. */
function matches(entry: LedgerEntry, filter: Partial<LedgerScope> | undefined): boolean {
  if (filter === undefined) return true;
  if (filter.sessionId !== undefined && entry.sessionId !== filter.sessionId) return false;
  if (filter.agentId !== undefined && entry.agentId !== filter.agentId) return false;
  return true;
}

// --- Księga w pamięci z retencją i stabilnością prefiksu ---
/** Księga w pamięci z retencją wpisów i statystyką trafień per hash prefiksu. */
class MemoryLedger implements Ledger {
  readonly #retention: number;
  readonly #cost: CostModel;
  readonly #entries: LedgerEntry[] = [];
  readonly #hits = new Map<string, { seen: number; hit: number }>();

  constructor(cost: CostModel, retention: number) {
    this.#cost = cost;
    this.#retention = retention;
  }

  record(scope: LedgerScope, plan: CachePlan, usage: Usage, at: number): LedgerEntry {
    const readTokens = usage.cache_read_input_tokens ?? 0;
    const write5mTokens = usage.cache_creation?.ephemeral_5m_input_tokens ?? 0;
    const write1hTokens = usage.cache_creation?.ephemeral_1h_input_tokens ?? (usage.cache_creation_input_tokens ?? 0) - write5mTokens;
    const entry: LedgerEntry = {
      at,
      sessionId: scope.sessionId,
      agentId: scope.agentId,
      prefixHash: plan.prefixHash,
      breakpoints: plan.breakpoints.length,
      readTokens,
      write5mTokens,
      write1hTokens: Math.max(0, write1hTokens),
      savedUnits: this.#cost.savingPerRead(readTokens),
      spentUnits: this.#cost.writeCost(write5mTokens, "5m") + this.#cost.writeCost(Math.max(0, write1hTokens), "1h"),
    };
    this.#entries.push(entry);
    if (this.#entries.length > this.#retention) this.#entries.splice(0, this.#entries.length - this.#retention);
    const stat = this.#hits.get(plan.prefixHash) ?? { seen: 0, hit: 0 };
    stat.seen++;
    if (readTokens > 0) stat.hit++;
    this.#hits.set(plan.prefixHash, stat);
    return entry;
  }

  totals(filter?: Partial<LedgerScope>): LedgerTotals {
    const selected = this.#entries.filter((entry) => matches(entry, filter));
    const sum = (pick: (entry: LedgerEntry) => number): number => selected.reduce((acc, entry) => acc + pick(entry), 0);
    const reads = selected.filter((entry) => entry.readTokens > 0).length;
    return {
      entries: selected.length,
      readTokens: sum((entry) => entry.readTokens),
      writeTokens: sum((entry) => entry.write5mTokens + entry.write1hTokens),
      savedUnits: sum((entry) => entry.savedUnits),
      spentUnits: sum((entry) => entry.spentUnits),
      hitRate: selected.length === 0 ? 0 : reads / selected.length,
    };
  }

  entries(filter?: Partial<LedgerScope>): readonly LedgerEntry[] {
    return this.#entries.filter((entry) => matches(entry, filter));
  }

  stabilityOf(prefixHash: string): number {
    const stat = this.#hits.get(prefixHash);
    return stat === undefined || stat.seen === 0 ? 0 : stat.hit / stat.seen;
  }
}

// --- Fabryka ---
/** Tworzy księgę w pamięci na modelu kosztu z podaną retencją. */
function createLedger(cost: CostModel, retention: number): Ledger {
  return new MemoryLedger(cost, retention);
}

export { MemoryLedger, createLedger };
export type { Ledger, LedgerEntry, LedgerScope, LedgerTotals };
