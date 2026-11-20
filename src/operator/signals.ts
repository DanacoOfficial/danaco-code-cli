// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontrakt między pętlą agenta a funkcjami Operatora: sygnały tury, sterowanie sesją główną, atestacja kanału.

import { DanacoError } from "../shared/index.ts";
import type { LoopEnd, ToolCall, ToolOutcome } from "../engine/loop.ts";
import type { MessageStreamResult } from "../sdk/messages.ts";
import type { MessageCreateParams } from "../sdk/types.ts";
import type { MainEvent, MainListener, MainSessionContext, MainSessionStream } from "../tools/native/sub-assist/index.ts";

type OperatorChannel = "terminal" | "service-control";

interface OperatorAttestation {
  readonly channel: OperatorChannel;
}

/** Obiekt odtworzony z tekstu albo JSON nigdy nie należy do zbioru. */
const issued = new WeakSet<object>();

function attestOperatorChannel(channel: OperatorChannel): OperatorAttestation {
  const attestation: OperatorAttestation = Object.freeze({ channel });
  issued.add(attestation);
  return attestation;
}

function isAttested(value: unknown): value is OperatorAttestation {
  return typeof value === "object" && value !== null && issued.has(value);
}

function requireAttested(value: unknown): OperatorAttestation {
  if (!isAttested(value)) throw new DanacoError("OPERATOR_REQUIRED", "The call does not come from an attested Operator channel.");
  return value;
}

type MessageSource = "operator" | "queue" | "assistant" | "voice" | "rewind";

interface MessageOrigin {
  source: MessageSource;
  label?: string;
}

type SideEffects = NonNullable<MainEvent["side_effects"]>;

interface SignalBase {
  turn: number;
  at: number;
}

/** Sygnał pętli agenta głównego w kształcie wspólnego typu `LoopSignal` modułu `src/engine/signals.ts`. */
type LoopSignal =
  | (SignalBase & { type: "turn_start"; origin: string; text: string })
  | (SignalBase & { type: "operator_message"; text: string })
  | (SignalBase & { type: "tool_call"; call: ToolCall })
  | (SignalBase & { type: "tool_result"; call: ToolCall; outcome: ToolOutcome })
  | (SignalBase & { type: "agent_text"; text: string; final: boolean })
  | (SignalBase & { type: "delivery"; text: string; events: number })
  | (SignalBase & { type: "turn_end"; origin: string; end: LoopEnd; report: string; steps: number; background: number });

/** Źródło sygnałów pętli; spełnia je klasa `LoopSignals` pętli agenta. */
interface SignalSource {
  onAny(listener: (signal: LoopSignal) => void): () => void;
}

interface LoopPort {
  /** W trakcie tury wiadomość wchodzi do niej natychmiast, między turami otwiera turę. */
  message(text: string, origin: MessageOrigin): void | Promise<void>;
  stopTurn(reason: string): void | Promise<void>;
  context(): MainSessionContext | Promise<MainSessionContext>;
}

interface ModelPort {
  stream(params: MessageCreateParams, signal: AbortSignal): MessageStreamResult;
  sessionModel(): string;
  maxTokens(): number;
}

/** Strumień zdarzeń sesji głównej; błąd odbiorcy nie przerywa emisji ani pętli. */
class MainStream implements MainSessionStream {
  readonly #listeners = new Set<MainListener>();
  #seq = 0;

  subscribe(listener: MainListener): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  emit(signal: Pick<LoopSignal, "turn" | "at">, kind: MainEvent["kind"], fields: Omit<MainEvent, "seq" | "at" | "turn" | "kind"> = {}): MainEvent {
    this.#seq += 1;
    const event: MainEvent = { seq: this.#seq, at: signal.at, turn: signal.turn, kind, ...fields };
    for (const listener of [...this.#listeners]) {
      try {
        listener(event);
      } catch {
        continue;
      }
    }
    return event;
  }
}

export { MainStream, attestOperatorChannel, isAttested, requireAttested };
export type { LoopPort, LoopSignal, MessageOrigin, MessageSource, ModelPort, OperatorAttestation, OperatorChannel, SideEffects, SignalSource };
