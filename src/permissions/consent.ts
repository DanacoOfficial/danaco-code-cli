// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rejestr próśb o zgodę zgłoszonych przez zadania w tle: stan oczekiwania widoczny dla Operatora.

import { AsyncLocalStorage } from "node:async_hooks";

type ConsentState = "evaluating" | "awaiting" | "allowed" | "denied";

interface ConsentEntry {
  id: string;
  tool: string;
  sideEffects: string;
  target: string;
  state: ConsentState;
  reason?: string;
}

type ConsentListener = (entry: ConsentEntry) => void;

const ID_PREFIX = "consent-";

class ConsentLedger {
  readonly #entries = new Map<string, ConsentEntry>();
  readonly #listeners = new Set<ConsentListener>();
  #sequence = 0;

  open(request: { tool: string; sideEffects: string; target?: string }): ConsentEntry {
    this.#sequence += 1;
    const entry: ConsentEntry = { id: ID_PREFIX + this.#sequence, tool: request.tool, sideEffects: request.sideEffects, target: request.target ?? "", state: "evaluating" };
    this.#entries.set(entry.id, entry);
    return entry;
  }

  /** Ocena zakończona pytaniem: prośba czeka na Operatora. */
  awaiting(entry: ConsentEntry, reason?: string): void {
    if (entry.state !== "evaluating") return;
    entry.state = "awaiting";
    if (reason !== undefined) entry.reason = reason;
    this.#tell(entry);
  }

  settle(entry: ConsentEntry, behavior: "allow" | "ask" | "deny", reason?: string): void {
    const asked = entry.state === "awaiting";
    entry.state = behavior === "allow" ? "allowed" : "denied";
    if (reason !== undefined) entry.reason = reason;
    this.#entries.delete(entry.id);
    if (asked) this.#tell(entry);
  }

  pending(): ConsentEntry[] {
    return [...this.#entries.values()].filter((entry) => entry.state === "awaiting").map((entry) => ({ ...entry }));
  }

  subscribe(listener: ConsentListener): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #tell(entry: ConsentEntry): void {
    for (const listener of this.#listeners) listener({ ...entry });
  }
}

/** Zakres oceny prośby zadania w tle; funkcja bramki rozpoznaje w nim etap i zgłasza pytanie do rejestru. */
interface WorkScope {
  ledger: ConsentLedger;
  entry: ConsentEntry;
  /** Kontekst, który oceniał prośbę. */
  gate?: unknown;
}

const workScope = new AsyncLocalStorage<WorkScope>();

function currentWorkScope(): WorkScope | undefined {
  return workScope.getStore();
}

function inWorkScope<T>(scope: WorkScope, run: () => Promise<T>): Promise<T> {
  return workScope.run(scope, run);
}

export { ConsentLedger, currentWorkScope, inWorkScope };
export type { ConsentEntry, ConsentListener, ConsentState, WorkScope };
