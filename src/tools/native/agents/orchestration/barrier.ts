// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: barrier (składowa orkiestracji programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi bariery oczekiwania na grupy agentów: ocenia warunek bariery,
//   uzbraja ją na zmiany stanu agentów i termin, zamyka z jednym zdarzeniem powiadomienia, odtwarza
//   bariery po ponownym uruchomieniu procesu oraz składa tekstowy opis stanu bariery.
// Zależności: funkcja formatowania czasu i typy rdzenia narzędzi natywnych oraz funkcje i typy
//   modułów `ports` i `store`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { formatDuration } from "../../core/index.ts";
import type { Clock, NoticeRequest } from "../../core/index.ts";
import { firstLine, isFinished, usd } from "./ports.ts";
import type { AgentSnapshot, AgentsPort } from "./ports.ts";
import type { RecordStore } from "./store.ts";

/** Tryb bariery: oczekiwanie na wszystkich agentów, na dowolnego albo na określoną liczbę. */
type BarrierMode = "all" | "any" | "count";
/** Stan bariery: oczekiwanie, warunek spełniony, upływ terminu, warunek nieosiągalny albo anulowanie. */
type BarrierState = "waiting" | "met" | "expired" | "unreachable" | "cancelled";

/** Rekord bariery: identyfikator, etykieta, agenci, tryb i warunek, termin, stan oraz znaczniki czasu i doręczenia. */
interface BarrierRecord {
  id: string;
  label: string;
  agents: number[];
  mode: BarrierMode;
  count: number;
  success_only: boolean;
  deadline_at: number | null;
  state: BarrierState;
  created_at: number;
  closed_at: number | null;
  registered_by: string;
  delivery: string;
}

/** Zależności bariery: interfejs agentów, powiadomienie, zegar, magazyn, katalog sesji i zapis dziennika. */
interface BarrierDeps {
  agents: AgentsPort;
  /** Zdarzenie `notice` wywołania, które uzbroiło barierę; działa także po zakończeniu tego wywołania. */
  notify(notice: NoticeRequest): void;
  clock: Clock;
  store: RecordStore<BarrierRecord>;
  sessionDir: string;
  audit(event: Record<string, unknown>): void;
}

interface Armed {
  record: BarrierRecord;
  unsubscribe(): void;
  cancelDeadline(): void;
}

/** Nazwa narzędzia bariery oczekiwania na agentów. */
const TOOL = "AgentWait";

/** Nazwa tematu zdarzeń bariery. */
const TOPIC = "barrier";

/** Bariery uzbrojone w tym procesie, osobno dla każdej sesji; klucz zewnętrzny to katalog sesji, wewnętrzny identyfikator bariery. */
const armedBySession = new Map<string, Map<string, Armed>>();

function armedMap(sessionDir: string): Map<string, Armed> {
  const present = armedBySession.get(sessionDir);
  if (present !== undefined) return present;
  const created = new Map<string, Armed>();
  armedBySession.set(sessionDir, created);
  return created;
}

/**
 * Rozbraja bariery sesji prowadzone w tym procesie bez zmiany ich zapisu; kolejne polecenie
 * uzbroi je ponownie.
 *
 * @param sessionDir Katalog sesji, której bariery są rozbrajane.
 * @returns Liczba rozbrojonych barier.
 */
function disarmSession(sessionDir: string): number {
  const map = armedBySession.get(sessionDir);
  if (map === undefined) return 0;
  for (const armed of map.values()) {
    armed.unsubscribe();
    armed.cancelDeadline();
  }
  armedBySession.delete(sessionDir);
  return map.size;
}

/**
 * Wyznacza liczbę zakończonych agentów, która spełnia warunek bariery: wszyscy, dowolny albo wskazana liczba.
 *
 * @param record Rekord bariery.
 * @returns Wymagana liczba agentów.
 */
function required(record: BarrierRecord): number {
  if (record.mode === "all") return record.agents.length;
  return record.mode === "any" ? 1 : record.count;
}

function counts(record: BarrierRecord, port: AgentsPort): { finished: number; qualifying: number; running: number } {
  const snapshots = record.agents.map((number) => port.get(number));
  const finished = snapshots.filter((snapshot) => snapshot === undefined || isFinished(snapshot));
  const qualifying = record.success_only ? finished.filter((snapshot) => snapshot?.state === "done") : finished;
  return { finished: finished.length, qualifying: qualifying.length, running: snapshots.length - finished.length };
}

/**
 * Ocenia warunek bariery na bieżącym stanie agentów; agent nieznany usłudze liczy się jako
 * zakończony bez powodzenia.
 *
 * @param record Rekord bariery.
 * @param port Interfejs agentów w tle.
 * @returns Stan bariery wyznaczony na podstawie bieżącego stanu agentów.
 */
function evaluate(record: BarrierRecord, port: AgentsPort): BarrierState {
  const { qualifying, running } = counts(record, port);
  if (qualifying >= required(record)) return "met";
  return qualifying + running < required(record) ? "unreachable" : "waiting";
}

function disarm(deps: BarrierDeps, id: string): Armed | undefined {
  const map = armedMap(deps.sessionDir);
  const armed = map.get(id);
  if (armed === undefined) return undefined;
  armed.unsubscribe();
  armed.cancelDeadline();
  map.delete(id);
  return armed;
}

/** Zamyka barierę i wysyła jedno zdarzenie `notice` ze stanem agentów; bariera zamknięta wcześniej nie daje zdarzenia. */
function fire(record: BarrierRecord, state: BarrierState, deps: BarrierDeps): void {
  disarm(deps, record.id);
  if (record.state !== "waiting" || deps.store.load(record.id)?.state !== "waiting") return;
  record.state = state;
  record.closed_at = deps.clock.now();
  record.delivery = TOPIC;
  deps.store.save(record);
  deps.notify({ text: renderBarrier(record, deps.agents, deps.clock.now()), topic: TOPIC, data: { barrier_id: record.id, state, agents: record.agents } });
  deps.audit({ event: "barrier_closed", barrier: record.id, state, delivery: record.delivery });
}

/**
 * Uzbraja barierę: ustawia sprawdzanie jej warunku, a po jego rozstrzygnięciu wyzwala zdarzenie bariery.
 *
 * @param record Rekord bariery.
 * @param deps Zależności bariery.
 */
function arm(record: BarrierRecord, deps: BarrierDeps): void {
  const check = (): void => {
    const state = evaluate(record, deps.agents);
    if (state !== "waiting") fire(record, state, deps);
  };
  const unsubscribe = deps.agents.subscribe((snapshot) => {
    if (record.agents.includes(snapshot.number)) check();
  });
  const remaining = record.deadline_at === null ? null : Math.max(0, record.deadline_at - deps.clock.now());
  const cancelDeadline = remaining === null ? (): void => undefined : deps.clock.setTimeout(() => fire(record, "expired", deps), remaining, { unref: true });
  armedMap(deps.sessionDir).set(record.id, { record, unsubscribe, cancelDeadline });
}

/**
 * Uzbraja bariery zapisane w sesji, których ten proces jeszcze nie prowadzi, co następuje po
 * ponownym uruchomieniu procesu.
 *
 * @param deps Zależności bariery.
 * @returns Liczba barier uzbrojonych ponownie.
 */
function restore(deps: BarrierDeps): number {
  const map = armedMap(deps.sessionDir);
  const orphans = deps.store.list().filter((record) => record.state === "waiting" && !map.has(record.id));
  for (const record of orphans) {
    const state = record.deadline_at !== null && record.deadline_at <= deps.clock.now() ? "expired" : evaluate(record, deps.agents);
    if (state === "waiting") arm(record, deps);
    else fire(record, state, deps);
  }
  return orphans.length;
}

/**
 * Anuluje oczekującą barierę.
 *
 * @param id Identyfikator bariery.
 * @param deps Zależności bariery.
 * @returns Rekord bariery albo `undefined`, gdy bariery nie znaleziono; rekord bariery już rozstrzygniętej zwracany jest bez zmian.
 */
function cancel(id: string, deps: BarrierDeps): BarrierRecord | undefined {
  const record = disarm(deps, id)?.record ?? deps.store.load(id);
  if (record === undefined || record.state !== "waiting") return record;
  record.state = "cancelled";
  record.closed_at = deps.clock.now();
  deps.store.save(record);
  deps.audit({ event: "barrier_cancelled", barrier: record.id });
  return record;
}

/** Zlicza bariery oczekujące na zakończenie agentów. */
function activeCount(deps: BarrierDeps): number {
  return deps.store.list().filter((record) => record.state === "waiting").length;
}

function modeLabel(record: BarrierRecord): string {
  const base = record.mode === "count" ? record.count + " z " + record.agents.length : record.mode;
  return record.success_only ? base + ", tylko udane" : base;
}

/**
 * Składa pierwszy wiersz opisu bariery: liczbę zakończonych agentów i pozostały czas do terminu.
 *
 * @param record Rekord bariery.
 * @param port Port agentów.
 * @param now Bieżący czas w milisekundach.
 * @returns Pierwszy wiersz opisu.
 */
function headLine(record: BarrierRecord, port: AgentsPort, now: number): string {
  const { finished } = counts(record, port);
  const parts = [finished + "/" + record.agents.length + " zakończonych"];
  if (record.state === "waiting" && record.deadline_at !== null) parts.push("termin za " + formatDuration(Math.max(0, record.deadline_at - now)));
  if (record.state !== "waiting") parts.push("po " + formatDuration((record.closed_at ?? now) - record.created_at));
  if (record.label !== "") parts.push(record.label);
  return record.id + " " + record.state + " (" + modeLabel(record) + "): " + parts.join(", ");
}

function agentLine(number: number, snapshot: AgentSnapshot | undefined): string {
  if (snapshot === undefined) return "#" + number + " lost";
  const summary = isFinished(snapshot) ? firstLine(snapshot.result, 120) : "";
  return "#" + number + " " + snapshot.state + (snapshot.cost_usd > 0 ? " " + usd(snapshot.cost_usd) : "") + (summary === "" ? "" : " — " + summary);
}

/**
 * Składa tekstowy opis stanu bariery z wierszem liczników oraz po jednym wierszu na agenta.
 *
 * @param record Rekord bariery.
 * @param port Interfejs agentów w tle.
 * @param now Bieżący znacznik czasu.
 * @returns Tekstowy opis stanu bariery.
 */
function renderBarrier(record: BarrierRecord, port: AgentsPort, now: number): string {
  return [headLine(record, port, now), ...record.agents.map((number) => agentLine(number, port.get(number)))].join("\n");
}

export { TOOL, TOPIC, evaluate, arm, fire, restore, cancel, activeCount, disarmSession, renderBarrier, headLine, required };
export type { BarrierMode, BarrierState, BarrierRecord, BarrierDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
