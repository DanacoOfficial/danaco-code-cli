// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ports (składowa orkiestracji programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje wąskie interfejsy agentów w tle i wykonawcy rdzenia używane
//   przez orkiestrację, udostępnia oczekiwanie na zakończenie tury agenta z obsługą zatrzymania
//   oraz funkcje pomocnicze kontroli nakładania zakresów zapisu i formatowania wartości.
// Zależności: typ zegara rdzenia narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Clock } from "../../core/index.ts";

/** Stan agenta w tle widziany przez orkiestrację: praca w toku, zakończenie, błąd, zatrzymanie albo utrata procesu. */
type AgentState = "running" | "done" | "error" | "stopped" | "lost";

/** Żądanie uruchomienia agenta w tle przez orkiestrację: zadanie oraz opcjonalne parametry wykonania. */
interface AgentRequest {
  task: string;
  description?: string;
  type?: string;
  role?: string;
  model?: string;
  effort?: string;
  directory?: string;
  max_turns?: number;
  budget_usd?: number;
  write_scope?: string[];
  worktree?: boolean;
}

/** Migawka stanu agenta w tle: numer, stan, opis, koszt, liczba tur, wynik, ścieżka wyniku i zakres zapisu. */
interface AgentSnapshot {
  number: number;
  state: AgentState;
  description: string;
  cost_usd: number;
  turns: number;
  result: string;
  result_path: string;
  write_scope: string[];
}

/** Wąski interfejs agentów w tle (usługa `agents`); `subscribe` zgłasza każdą zmianę stanu agenta. */
interface AgentsPort {
  start(request: AgentRequest): Promise<AgentSnapshot>;
  get(number: number): AgentSnapshot | undefined;
  list(): AgentSnapshot[];
  stop(number: number, reason: string): void;
  subscribe(listener: (snapshot: AgentSnapshot) => void): () => void;
}

/** Wąski interfejs wykonawcy rdzenia (usługa `executor`). */
interface ExecutorPort {
  submit(tool: string, input: Record<string, unknown>): { accepted: boolean; id: string | null; text: string };
}

/** Nazwa usługi programu agentów wyszukiwanej w kontekście narzędzia. */
const AGENTS_SERVICE = "agents";
/** Nazwa usługi wykonawcy zadań wyszukiwanej w kontekście narzędzia. */
const EXECUTOR_SERVICE = "executor";

/**
 * Ocenia, czy agent zakończył pracę na podstawie jego migawki stanu.
 *
 * @param snapshot Migawka stanu agenta.
 * @returns Wartość prawda, gdy agent nie jest już w stanie pracy; w przeciwnym razie wartość fałsz.
 */
function isFinished(snapshot: AgentSnapshot): boolean {
  return snapshot.state !== "running";
}

/** Opcje oczekiwania na zakończenie agenta: sygnał przerwania, zegar, czas na zatrzymanie i powód zatrzymania. */
interface FinishOptions {
  signal: AbortSignal;
  clock: Clock;
  graceMs: number;
  reason: string;
}

/**
 * Zwraca obietnicę spełnianą po zakończeniu tury agenta zgłoszonym przez obserwację zmian stanu;
 * zgłoszenie sygnału zatrzymania zatrzymuje agenta i spełnia obietnicę po upływie czasu zwłoki.
 *
 * @param port Interfejs agentów w tle.
 * @param number Numer agenta, na którego zakończenie oczekuje obietnica.
 * @param options Opcje oczekiwania: sygnał zatrzymania, zegar, czas zwłoki i powód zatrzymania.
 * @returns Migawka stanu agenta po zakończeniu albo wartość `undefined`, gdy agent nie istnieje.
 */
function agentFinished(port: AgentsPort, number: number, options: FinishOptions): Promise<AgentSnapshot | undefined> {
  return new Promise((resolve) => {
    let cancelGrace = (): void => undefined;
    let settled = false;
    const settle = (snapshot: AgentSnapshot | undefined): void => {
      if (settled) return;
      settled = true;
      unsubscribe();
      cancelGrace();
      options.signal.removeEventListener("abort", onAbort);
      resolve(snapshot);
    };
    const onAbort = (): void => {
      port.stop(number, options.reason);
      const current = port.get(number);
      if (current === undefined || isFinished(current)) settle(current);
      else cancelGrace = options.clock.setTimeout(() => settle(port.get(number)), options.graceMs, { unref: true });
    };
    const unsubscribe = port.subscribe((snapshot) => {
      if (snapshot.number === number && isFinished(snapshot)) settle(snapshot);
    });
    const current = port.get(number);
    if (current === undefined || isFinished(current)) settle(current);
    else if (options.signal.aborted) onAbort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Ocenia, czy dwie ścieżki zakresu zapisu nakładają się, to jest czy są równe albo jedna zawiera drugą.
 *
 * @param left Pierwsza porównywana ścieżka zakresu zapisu.
 * @param right Druga porównywana ścieżka zakresu zapisu.
 * @returns Wartość prawda, gdy ścieżki nakładają się; w przeciwnym razie wartość fałsz.
 */
function scopesOverlap(left: string, right: string): boolean {
  const first = left.replace(/\/+$/, "");
  const second = right.replace(/\/+$/, "");
  return first === second || first.startsWith(second + "/") || second.startsWith(first + "/");
}

/**
 * Formatuje kwotę w dolarach z dwoma miejscami po przecinku.
 *
 * @param amount Kwota.
 * @returns Tekst w postaci „12.50 USD”.
 */
function usd(amount: number): string {
  return amount.toFixed(2) + " USD";
}

/**
 * Zwraca pierwszy niepusty wiersz tekstu po obcięciu białych znaków i ograniczeniu długości.
 *
 * @param text Tekst wejściowy.
 * @param limit Największa liczba znaków wyniku.
 * @returns Pierwszy niepusty wiersz albo pusty tekst, gdy takiego wiersza brak.
 */
function firstLine(text: string, limit: number): string {
  const line = text.split("\n").find((item) => item.trim() !== "") ?? "";
  return line.trim().slice(0, limit);
}

export { AGENTS_SERVICE, EXECUTOR_SERVICE, isFinished, agentFinished, scopesOverlap, usd, firstLine };
export type { AgentState, AgentRequest, AgentSnapshot, AgentsPort, ExecutorPort, FinishOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
