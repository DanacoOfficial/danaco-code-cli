// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: store (sektor core Danaco Code).
// Odpowiedzialność: moduł definiuje kontrakt magazynu stanu sesji. Obejmuje typy zdarzeń i komend,
//   model widoku, obraz treściowy, dane wejściowe derywacji, raport niezmienników oraz raport stanu
//   zdrowia, a także interfejs `StateStore`, który każdy magazyn stanu implementuje.
// Zależności: typ `Result` z sektora współdzielonego, typ `CoreConfig` z modułu konfiguracji rdzenia
//   oraz typ `EnvelopedEvent` z modułu zdarzeń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";

/**
 * Zdarzenie magazynu stanu w postaci przed opakowaniem w kopertę. Pole `type` zawiera nazwę typu
 * zdarzenia, a pole `payload` jego ładunek o parametryzowanym typie.
 */
interface StoreEvent<P = unknown> {
  readonly type: string;
  readonly payload: P;
}

/**
 * Komenda kierowana do magazynu stanu. Pole `type` zawiera nazwę typu komendy, pole `payload`
 * jej ładunek, a pole `actor` określa podmiot wydający komendę.
 */
interface StoreCommand<P = unknown> {
  readonly type: string;
  readonly payload: P;
  readonly actor: "operator" | "model" | "system" | "agent";
}

/**
 * Raport weryfikacji niezmienników magazynu. Pole `ok` jest prawdziwe, gdy nie wykryto naruszeń,
 * a pole `violations` zawiera opisy wykrytych naruszeń.
 */
interface InvariantReport {
  readonly ok: boolean;
  readonly violations: readonly string[];
}

/**
 * Poziom stanu zdrowia magazynu: `ok` oznacza stan prawidłowy, `degraded` stan obniżony,
 * a `failing` stan awaryjny.
 */
type HealthLevel = "ok" | "degraded" | "failing";

/**
 * Raport stanu zdrowia magazynu. Pole `level` zawiera poziom stanu, a pole `details` opisy
 * uzasadniające ten poziom.
 */
interface HealthReport {
  readonly level: HealthLevel;
  readonly details: readonly string[];
}

/**
 * Model widoku prezentujący stan magazynu. Pole `kind` zawiera rodzaj widoku, pole `title` jego
 * tytuł, a pole `updatedSeq` numer sekwencji ostatniego zdarzenia uwzględnionego w widoku.
 */
interface ViewModel {
  readonly kind: string;
  readonly title: string;
  readonly updatedSeq: number;
}

/**
 * Obraz treściowy stanu magazynu przeznaczony do utrwalenia. Pole `schemaVersion` zawiera wersję
 * schematu danych, a pole `data` serializowalny obraz stanu.
 */
interface ContentBlob {
  readonly schemaVersion: number;
  readonly data: unknown;
}

/**
 * Dane wejściowe przekazywane do procedury derywacji magazynu pochodnego. Pole `states` zawiera
 * aktualne stany wszystkich magazynów indeksowane ich identyfikatorami, a pole `event` zdarzenie,
 * które wyzwoliło derywację.
 */
interface DerivedInputs {
  readonly states: ReadonlyMap<string, unknown>;
  readonly event: EnvelopedEvent;
}

/**
 * Kontrakt magazynu stanu sesji oparty na wzorcu zdarzeń i komend.
 *
 * Pola `id`, `schemaVersion` oraz `dependsOn` opisują identyfikator magazynu, wersję schematu
 * oraz listę magazynów, od których magazyn zależy. Metoda `init` tworzy stan początkowy; metoda
 * `reduce` stosuje zdarzenie do stanu; metoda `apply` przetwarza komendę na listę zdarzeń albo
 * zwraca błąd; opcjonalna metoda `derive` przelicza stan magazynu pochodnego; metoda `selectView`
 * tworzy model widoku; metoda `snapshot` tworzy obraz treściowy stanu; metoda `restore` odtwarza
 * stan z obrazu; metoda `invariants` weryfikuje niezmienniki, a metoda `healthProbe` ustala stan
 * zdrowia magazynu.
 */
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

/** Współdzielony raport niezmienników bez naruszeń, zwracany, gdy stan jest zgodny. */
const INVARIANTS_OK: InvariantReport = { ok: true, violations: [] };
/** Współdzielony raport stanu zdrowia o poziomie prawidłowym, zwracany dla magazynu w stanie `ok`. */
const HEALTH_OK: HealthReport = { level: "ok", details: [] };

/**
 * Buduje raport niezmienników na podstawie listy naruszeń.
 *
 * @param list Lista opisów naruszeń; pusta lista oznacza stan zgodny.
 * @returns Współdzielony obiekt `INVARIANTS_OK` dla pustej listy albo nowy raport z naruszęniami.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
