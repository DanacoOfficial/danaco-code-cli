// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: tools/agents/remote-queue (podsystem agentów w tle Danaco Code).
// Odpowiedzialność: moduł wyznacza limity współbieżności agentów uruchamianych na celu zdalnym,
//   rozstrzyga przyjęcie nowego agenta zdalnego (natychmiastowy start, umieszczenie w kolejce albo
//   odrzucenie) oraz wznawia agentów oczekujących w kolejce w kolejności zgłoszeń, gdy zwolni się
//   miejsce. Kolejka jest utrwalona w stanie agentów sesji, więc przeżywa zakończenie procesu, który
//   ją utworzył. Moduł nie uruchamia procesów samodzielnie: uruchomienie przekazuje funkcja
//   dostarczona przez wywołującego.
// Zależności: magazyn stanu agentów, ustawienia podsystemu agentów oraz typ błędu narzędzia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FILES, QUEUED_STATES, WORKING_STATES, isoNow } from "./store.ts";
import type { AgentRecord, AgentStore } from "./store.ts";
import type { AgentsSettings } from "./config.ts";

/**
 * Rozstrzygnięcie przyjęcia nowego agenta zdalnego.
 *
 * Pole `decision` przyjmuje wartość `start`, gdy agent może zostać uruchomiony natychmiast, `queue`,
 * gdy musi oczekiwać w kolejce, albo `reject`, gdy kolejka jest pełna. Pole `position` zawiera numer
 * miejsca w kolejce licząc od jedności i jest obecne wyłącznie przy rozstrzygnięciu `queue`. Pole
 * `message` zawiera opis przyczyny odrzucenia i jest obecne wyłącznie przy rozstrzygnięciu `reject`.
 */
interface RemoteAdmission {
  decision: "start" | "queue" | "reject";
  position?: number;
  message?: string;
}

/**
 * Liczy agentów zdalnych pracujących w sesji.
 *
 * @param agents Wpisy agentów sesji.
 * @returns Liczba agentów zdalnych w stanie uruchamiania albo pracy.
 */
function countRemoteWorking(agents: readonly AgentRecord[]): number {
  return agents.filter((agent) => agent.remote === true && WORKING_STATES.includes(agent.state)).length;
}

/**
 * Wybiera agentów zdalnych oczekujących w kolejce, w kolejności numerów, czyli kolejności zgłoszeń.
 *
 * @param agents Wpisy agentów sesji.
 * @returns Lista agentów zdalnych w stanie oczekiwania, rosnąco według numeru.
 */
function queuedRemote(agents: readonly AgentRecord[]): AgentRecord[] {
  return agents.filter((agent) => agent.remote === true && QUEUED_STATES.includes(agent.state)).sort((left, right) => left.number - right.number);
}

/**
 * Rozstrzyga, czy nowy agent zdalny startuje od razu, trafia do kolejki, czy jest odrzucany. Agent
 * startuje od razu wyłącznie wtedy, gdy limit współbieżności nie jest osiągnięty i kolejka jest pusta,
 * co zachowuje kolejność zgłoszeń.
 *
 * @param agents Wpisy agentów sesji.
 * @param settings Ustawienia podsystemu agentów z limitami agentów zdalnych.
 * @returns Rozstrzygnięcie przyjęcia agenta zdalnego.
 */
function remoteAdmission(agents: readonly AgentRecord[], settings: AgentsSettings): RemoteAdmission {
  const limit = settings.REMOTE_RUNNING_LIMIT;
  const queued = queuedRemote(agents).length;
  if (limit <= 0 || (countRemoteWorking(agents) < limit && queued === 0)) return { decision: "start" };
  if (settings.REMOTE_QUEUE_LIMIT > 0 && queued < settings.REMOTE_QUEUE_LIMIT) return { decision: "queue", position: queued + 1 };
  const reason = settings.REMOTE_QUEUE_LIMIT > 0
    ? "The remote agent queue is full (" + String(queued) + " of " + String(settings.REMOTE_QUEUE_LIMIT) + " waiting)."
    : "Limit of " + String(limit) + " concurrently working remote agents in this session.";
  return { decision: "reject", message: reason };
}

/**
 * Zajmuje agenta oczekującego w kolejce przez utworzenie znacznika w jego katalogu. Utworzenie
 * znacznika jest niepodzielne, więc agenta może zająć tylko jeden z równoległych procesów.
 *
 * @param store Magazyn stanu agentów sesji.
 * @param number Numer agenta.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Wartość prawdziwa, gdy agent został zajęty przez wywołującego.
 */
function claimQueued(store: AgentStore, number: number, nowMs: number): boolean {
  try {
    writeFileSync(join(store.agentDir(number), FILES.dequeued), isoNow(nowMs), { flag: "wx", mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Wznawia agentów zdalnych oczekujących w kolejce, dopóki w limicie współbieżności jest wolne
 * miejsce. Agent zajęty przez równoległy proces jest pomijany. Po zajęciu agenta liczba pracujących
 * jest sprawdzana ponownie, a przy przekroczeniu limitu przez równoległe zajęcie agent wraca do
 * kolejki. Niepowodzenie uruchomienia przenosi agenta w stan błędu.
 *
 * @param store Magazyn stanu agentów sesji.
 * @param settings Ustawienia podsystemu agentów z limitami agentów zdalnych.
 * @param nowMs Bieżący czas w milisekundach.
 * @param spawn Funkcja uruchamiająca proces agenta dla katalogu agenta i zwracająca jego identyfikator.
 * @returns Numery agentów uruchomionych z kolejki, w kolejności uruchomienia.
 */
function promoteQueued(store: AgentStore, settings: AgentsSettings, nowMs: number, spawn: (directory: string) => number): number[] {
  const started: number[] = [];
  const limit = settings.REMOTE_RUNNING_LIMIT;
  for (const candidate of queuedRemote(store.all(nowMs))) {
    if (limit > 0 && countRemoteWorking(store.all(nowMs)) >= limit) break;
    if (!claimQueued(store, candidate.number, nowMs)) continue;
    const current = store.peek(candidate.number);
    if (current === null || !QUEUED_STATES.includes(current.state)) continue;
    store.save({ ...current, state: "starting", endedAt: null });
    const others = store.all(nowMs).filter((agent) => agent.number !== candidate.number);
    if (limit > 0 && countRemoteWorking(others) + 1 > limit) {
      store.save(current);
      store.removeMarker(candidate.number, FILES.dequeued);
      break;
    }
    try {
      const pid = spawn(store.agentDir(candidate.number));
      const latest = store.peek(candidate.number) ?? current;
      store.save({ ...latest, runnerPid: latest.runnerPid ?? pid });
      started.push(candidate.number);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      store.save({ ...current, state: "error", error: "Starting the queued agent failed (" + message + ").", endedAt: isoNow(nowMs) });
    }
  }
  return started;
}

/**
 * Odczytuje numer miejsca agenta w kolejce zdalnej licząc od jedności.
 *
 * @param agents Wpisy agentów sesji.
 * @param number Numer agenta.
 * @returns Numer miejsca w kolejce albo wartość zero, gdy agent nie oczekuje w kolejce.
 */
function queuePosition(agents: readonly AgentRecord[], number: number): number {
  const index = queuedRemote(agents).findIndex((agent) => agent.number === number);
  return index < 0 ? 0 : index + 1;
}

export { claimQueued, countRemoteWorking, promoteQueued, queuePosition, queuedRemote, remoteAdmission };
export type { RemoteAdmission };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
