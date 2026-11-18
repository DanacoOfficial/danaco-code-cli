// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kontraktu store'a. Odpowiada za jednolity interfejs każdego fragmentu stanu sesji: czysty
// reduktor, komendy zamieniane na zdarzenia, model widoku, migawka, inwarianty i sonda zdrowia.
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";

// --- Zdarzenia i komendy store'a ---
interface StoreEvent<P = unknown> {
  readonly type: string;
  readonly payload: P;
}

interface StoreCommand<P = unknown> {
  readonly type: string;
  readonly payload: P;
  readonly actor: "operator" | "model" | "system" | "agent";
}

// --- Raporty inwariantów i zdrowia oraz model widoku ---
interface InvariantReport {
  readonly ok: boolean;
  readonly violations: readonly string[];
}

type HealthLevel = "ok" | "degraded" | "failing";

interface HealthReport {
  readonly level: HealthLevel;
  readonly details: readonly string[];
}

interface ViewModel {
  readonly kind: string;
  readonly title: string;
  readonly updatedSeq: number;
}

// --- Migawka treści i wejścia derywacji ---
interface ContentBlob {
  readonly schemaVersion: number;
  readonly data: unknown;
}

interface DerivedInputs {
  readonly states: ReadonlyMap<string, unknown>;
  readonly event: EnvelopedEvent;
}

// --- Kontrakt store'a ---
interface StateStore<S, E extends StoreEvent = StoreEvent, C extends StoreCommand = StoreCommand, V extends ViewModel = ViewModel> {
  readonly id: string;
  readonly schemaVersion: number;
  readonly dependsOn?: readonly string[];
  init(config: CoreConfig): S;
  reduce(state: S, event: EnvelopedEvent): S;
  apply(state: S, command: C, config: CoreConfig): Result<readonly E[], Error>;
  derive?(state: S, inputs: DerivedInputs): S;
  selectView(state: S, config: CoreConfig, seq: number): V;
  snapshot(state: S): ContentBlob;
  restore(blob: ContentBlob): S;
  invariants(state: S): InvariantReport;
  healthProbe(state: S): HealthReport;
}

// --- Stałe raportów i pomocnik budowy raportu naruszeń ---
const INVARIANTS_OK: InvariantReport = { ok: true, violations: [] };
const HEALTH_OK: HealthReport = { level: "ok", details: [] };

function violations(list: readonly string[]): InvariantReport {
  return list.length === 0 ? INVARIANTS_OK : { ok: false, violations: list };
}

export { INVARIANTS_OK, HEALTH_OK, violations };
export type {
  StoreEvent,
  StoreCommand,
  InvariantReport,
  HealthLevel,
  HealthReport,
  ViewModel,
  ContentBlob,
  DerivedInputs,
  StateStore,
};
