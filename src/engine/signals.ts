// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Sygnały pętli agenta dla innych modułów Code CLI.

import type { LoopEnd, ToolCall, ToolOutcome } from "./loop.ts";

type TurnOrigin = "operator" | "delivery";

interface SignalBase {
  /** Numer wiadomości Operatora w rozmowie, od 1; tura ze zdarzeń doręczenia nosi numer tury kontynuowanej. */
  turn: number;
  at: number;
}

interface TurnStartSignal extends SignalBase {
  type: "turn_start";
  origin: TurnOrigin;
  text: string;
}

interface OperatorMessageSignal extends SignalBase {
  type: "operator_message";
  text: string;
}

interface ToolCallSignal extends SignalBase {
  type: "tool_call";
  call: ToolCall;
}

interface ToolResultSignal extends SignalBase {
  type: "tool_result";
  call: ToolCall;
  outcome: ToolOutcome;
}

/** `final` oznacza odpowiedź bez wywołań narzędzi. */
interface AgentTextSignal extends SignalBase {
  type: "agent_text";
  text: string;
  final: boolean;
}

interface DeliverySignal extends SignalBase {
  type: "delivery";
  text: string;
  events: number;
}

/** `background` to liczba zadań agenta w tle niezakończonych w chwili końca tury. */
interface TurnEndSignal extends SignalBase {
  type: "turn_end";
  origin: TurnOrigin;
  end: LoopEnd;
  report: string;
  steps: number;
  background: number;
}

type LoopSignal =
  | TurnStartSignal
  | OperatorMessageSignal
  | ToolCallSignal
  | ToolResultSignal
  | AgentTextSignal
  | DeliverySignal
  | TurnEndSignal;

type LoopSignalType = LoopSignal["type"];

type SignalOf<T extends LoopSignalType> = Extract<LoopSignal, { type: T }>;

type SignalListener<T extends LoopSignalType = LoopSignalType> = (signal: SignalOf<T>) => void;

/** Błąd odbiorcy nie przerywa tury ani pozostałych odbiorców. */
class LoopSignals {
  readonly #listeners = new Set<(signal: LoopSignal) => void>();

  on<T extends LoopSignalType>(type: T, listener: SignalListener<T>): () => void {
    return this.onAny((signal) => {
      if (signal.type === type) listener(signal as SignalOf<T>);
    });
  }

  onAny(listener: (signal: LoopSignal) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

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

/** Sygnały pętli sesji o podanym identyfikatorze; pierwsze użycie je tworzy. */
function loopSignals(sessionId: string): LoopSignals {
  const known = hubs.get(sessionId) ?? new LoopSignals();
  hubs.set(sessionId, known);
  return known;
}

/** Sygnały istnieją tylko dla sesji prowadzonej przez pętlę agenta. */
function findLoopSignals(sessionId: string): LoopSignals | undefined {
  return hubs.get(sessionId);
}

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
