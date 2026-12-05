// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/signals.ts
// Responsibility:   moduł definiuje typy sygnałów emitowanych przez pętlę agenta oraz magistralę subskrypcji, która rozsyła te sygnały do innych modułów Code CLI w ramach jednej sesji.
// Dependencies:     moduł korzysta z typów LoopEnd, ToolCall i ToolOutcome modułu loop.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { LoopEnd, ToolCall, ToolOutcome } from "./loop.ts";

/** To źródło tury: wiadomość Operatora albo zdarzenia doręczenia narzędzi w tle. */
type TurnOrigin = "operator" | "delivery";

/** To wspólna podstawa sygnałów pętli: numer tury oraz znacznik czasu zdarzenia. */
interface SignalBase {
  /** Numer wiadomości Operatora w rozmowie, od 1; tura ze zdarzeń doręczenia nosi numer tury kontynuowanej. */
  turn: number;
  at: number;
}

/** To sygnał rozpoczęcia tury z jej źródłem, treścią wyzwalającą oraz numerem tury kontynuowanej. */
interface TurnStartSignal extends SignalBase {
  type: "turn_start";
  origin: TurnOrigin;
  text: string;
  continuation?: number;
}

/** To sygnał wiadomości Operatora doręczonej w trakcie trwającej tury. */
interface OperatorMessageSignal extends SignalBase {
  type: "operator_message";
  text: string;
}

/** To sygnał wywołania narzędzia przez agenta w bieżącej turze. */
interface ToolCallSignal extends SignalBase {
  type: "tool_call";
  call: ToolCall;
}

/** To sygnał wyniku narzędzia dla wcześniejszego wywołania wraz z jego rozstrzygnięciem. */
interface ToolResultSignal extends SignalBase {
  type: "tool_result";
  call: ToolCall;
  outcome: ToolOutcome;
}

/** Sygnał tekstu agenta; pole `final` oznacza odpowiedź końcową bez wywołań narzędzi. */
interface AgentTextSignal extends SignalBase {
  type: "agent_text";
  text: string;
  final: boolean;
}

/** Sygnał doręczenia zdarzeń narzędzi w tle wprowadzonych do rozmowy jako jedna wiadomość. */
interface DeliverySignal extends SignalBase {
  type: "delivery";
  text: string;
  events: number;
}

/**
 * Sygnał zakończenia tury z jej rozstrzygnięciem, raportem oraz liczbą kroków; pole `background` podaje
 * liczbę zadań agenta w tle niezakończonych w chwili końca tury.
 */
interface TurnEndSignal extends SignalBase {
  type: "turn_end";
  origin: TurnOrigin;
  end: LoopEnd;
  report: string;
  steps: number;
  background: number;
}

/** To suma wszystkich typów sygnałów emitowanych przez pętlę agenta. */
type LoopSignal =
  | TurnStartSignal
  | OperatorMessageSignal
  | ToolCallSignal
  | ToolResultSignal
  | AgentTextSignal
  | DeliverySignal
  | TurnEndSignal;

/** To zbiór dozwolonych wartości pola `type` sygnałów pętli. */
type LoopSignalType = LoopSignal["type"];

/** To typ sygnału odpowiadający podanej wartości pola `type`. */
type SignalOf<T extends LoopSignalType> = Extract<LoopSignal, { type: T }>;

/** To odbiorca sygnału wybranego typu wywoływany przy jego emisji. */
type SignalListener<T extends LoopSignalType = LoopSignalType> = (signal: SignalOf<T>) => void;

/**
 * To magistrala subskrypcji sygnałów pętli agenta jednej sesji. Umożliwia nasłuch sygnałów wybranego typu
 * oraz wszystkich sygnałów, a wyjątek zgłoszony przez odbiorcę nie przerywa tury ani pozostałych
 * odbiorców.
 */
class LoopSignals {
  readonly #listeners = new Set<(signal: LoopSignal) => void>();

  /** Subskrybuje sygnały wybranego typu i zwraca funkcję odwołującą subskrypcję. */
  on<T extends LoopSignalType>(type: T, listener: SignalListener<T>): () => void {
    return this.onAny((signal) => {
      if (signal.type === type) listener(signal as SignalOf<T>);
    });
  }

  /** Subskrybuje wszystkie sygnały i zwraca funkcję odwołującą subskrypcję. */
  onAny(listener: (signal: LoopSignal) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Rozsyła sygnał do wszystkich odbiorców; wyjątek zgłoszony przez odbiorcę jest pomijany. */
  emit(signal: LoopSignal): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener(signal);
      } catch {
        continue;
      }
    }
  }
}

const hubs = new Map<string, LoopSignals>();

/** Zwraca magistralę sygnałów wskazanej sesji, tworząc ją przy pierwszym użyciu. */
function loopSignals(sessionId: string): LoopSignals {
  const known = hubs.get(sessionId) ?? new LoopSignals();
  hubs.set(sessionId, known);
  return known;
}

/** Zwraca magistralę sygnałów sesji albo undefined, gdy sesja nie jest prowadzona przez pętlę agenta. */
function findLoopSignals(sessionId: string): LoopSignals | undefined {
  return hubs.get(sessionId);
}

/** Usuwa magistralę sygnałów wskazanej sesji. */
function releaseLoopSignals(sessionId: string): void {
  hubs.delete(sessionId);
}

export { LoopSignals, findLoopSignals, loopSignals, releaseLoopSignals };
export type {
  AgentTextSignal,
  DeliverySignal,
  LoopSignal,
  LoopSignalType,
  OperatorMessageSignal,
  SignalListener,
  SignalOf,
  ToolCallSignal,
  ToolResultSignal,
  TurnEndSignal,
  TurnOrigin,
  TurnStartSignal,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
