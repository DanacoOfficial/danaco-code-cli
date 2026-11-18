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
/**
 * Zdarzenie wytworzone przez store: typ i ładunek. Trafia na magistralę w kopercie
 * `EnvelopedEvent`.
 */
interface StoreEvent<P = unknown> {
  readonly type: string;
  readonly payload: P;
}

/**
 * Komenda do store'a: typ, ładunek i `actor` wskazujący, czy wydał ją operator, model, system czy
 * agent. Komenda nie zmienia stanu wprost — zamieniana jest na zdarzenia.
 */
interface StoreCommand<P = unknown> {
  readonly type: string;
  readonly payload: P;
  readonly actor: "operator" | "model" | "system" | "agent";
}

// --- Raporty inwariantów i zdrowia oraz model widoku ---
/**
 * Wynik kontroli inwariantów: `ok` gdy lista naruszeń jest pusta.
 */
interface InvariantReport {
  readonly ok: boolean;
  readonly violations: readonly string[];
}

/**
 * Poziom zdrowia store'a: `ok`, `degraded` (działa z brakami) albo `failing` (niezdatny).
 */
type HealthLevel = "ok" | "degraded" | "failing";

/**
 * Raport zdrowia store'a z poziomem i szczegółami dla panelu operatora.
 */
interface HealthReport {
  readonly level: HealthLevel;
  readonly details: readonly string[];
}

/**
 * Model widoku zwracany zamiast tekstu: rodzaj panelu, tytuł i numer zdarzenia, po którym został
 * wyliczony. Konkretne store'y rozszerzają go o własne pola.
 */
interface ViewModel {
  readonly kind: string;
  readonly title: string;
  readonly updatedSeq: number;
}

// --- Migawka treści i wejścia derywacji ---
/**
 * Migawka stanu store'a z wersją schematu; `data` jest serializowalne do JSON.
 */
interface ContentBlob {
  readonly schemaVersion: number;
  readonly data: unknown;
}

/**
 * Wejścia derywacji: stany pozostałych store'ów po redukcji oraz zdarzenie, które ją wywołało.
 */
interface DerivedInputs {
  readonly states: ReadonlyMap<string, unknown>;
  readonly event: EnvelopedEvent;
}

// --- Kontrakt store'a ---
/**
 * Kontrakt store'a. `init` buduje stan z konfiguracji, `reduce` jest czystym reduktorem (bez I/O i
 * zegara), `apply` zamienia komendę na zdarzenia albo zwraca błąd, `derive` reaguje na stany innych
 * store'ów, `selectView` zwraca model widoku, `snapshot`/`restore` obsługują migawki, `invariants`
 * i `healthProbe` dostarczają kontrolę i zdrowie. `dependsOn` ustala porządek redukcji.
 */
interface StateStore<S, E extends StoreEvent = StoreEvent, C extends StoreCommand = StoreCommand, V extends ViewModel = ViewModel> {
  readonly id: string;
  readonly schemaVersion: number;
  readonly dependsOn?: readonly string[];
  /**
   * Stan początkowy z konfiguracji sektora.
   */
  init(config: CoreConfig): S;
  /**
   * Czysty reduktor: zdarzenie nieznane zwraca ten sam stan.
   */
  reduce(state: S, event: EnvelopedEvent): S;
  /**
   * Zamienia komendę na zdarzenia albo zwraca błąd walidacji; nie zmienia stanu.
   */
  apply(state: S, command: C, config: CoreConfig): Result<readonly E[], Error>;
  /**
   * Opcjonalna reakcja na stany innych store'ów po redukcji zdarzenia.
   */
  derive?(state: S, inputs: DerivedInputs): S;
  /**
   * Model widoku dla stanu po zdarzeniu `seq`.
   */
  selectView(state: S, config: CoreConfig, seq: number): V;
  /**
   * Migawka stanu z wersją schematu.
   */
  snapshot(state: S): ContentBlob;
  /**
   * Odtworzenie stanu z migawki, z migracją między wersjami schematu.
   */
  restore(blob: ContentBlob): S;
  /**
   * Kontrola warunków, które stan musi spełniać po każdej komendzie.
   */
  invariants(state: S): InvariantReport;
  /**
   * Sonda zdrowia do panelu rdzenia.
   */
  healthProbe(state: S): HealthReport;
}

// --- Stałe raportów i pomocnik budowy raportu naruszeń ---
/**
 * Raport bez naruszeń współdzielony przez store'y, które nie mają czego zgłosić.
 */
const INVARIANTS_OK: InvariantReport = { ok: true, violations: [] };
/**
 * Raport zdrowia `ok` bez szczegółów, do użycia przez store'y bez własnej diagnostyki.
 */
const HEALTH_OK: HealthReport = { level: "ok", details: [] };

/**
 * Buduje raport inwariantów z listy naruszeń; pusta lista daje współdzielony `INVARIANTS_OK`.
 */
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
