// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";
import type { DeliveryChannel, ResultEvent } from "../core/index.ts";
import { OPERATOR_ORIGIN, releaseFirst } from "./model.ts";
import type { PromptItem, QueueLimits, QueueState } from "./model.ts";
import { PromptQueue } from "./queue.ts";
import type { QueueOptions } from "./queue.ts";

const TOOL_NAME = "PromptQuery";
const RELEASE_COMMAND = "release";
/** Wartość pola `data.kind` zdarzenia niosącego wiadomość Operatora. */
const OPERATOR_MESSAGE = "operator_message";
/** Wartość pola `data.kind` zdarzenia niosącego wiadomość koordynatora; nie jest wiadomością Operatora. */
const ASSISTANT_MESSAGE = "assistant_message";
const TURN_ID_MAX = 200;

/** Sygnał Code CLI: tura modelu dobiegła końca. */
interface TurnSignal {
  /** Identyfikator tury nadany przez Code CLI; ta sama tura wydaje najwyżej jedną pozycję. */
  turn_id?: string;
  /** `false`, gdy tura nie zakończyła się raportem końcowym (przerwanie, błąd); wtedy nic nie jest wydawane. */
  final_report?: boolean;
}

type ReleaseReason = "released" | "empty" | "paused" | "not_final" | "turn_used";

/** Pozycja wydana po zakończonej turze; `content` jest dosłowną treścią Operatora. */
interface ReleasedPrompt {
  id: string;
  content: string;
  /** Pochodzenie treści: `operator` albo nazwa narzędzia koordynatora. */
  origin: string;
  /** Treść z wierszem oznaczającym nadawcę; ta sama co w zdarzeniu kanału doręczeń. */
  text: string;
  turn_id: string;
  released_at: number;
  remaining: number;
  /** Plik z pełną treścią w katalogu sesji. */
  path: string;
}

interface ReleaseOutcome {
  released: ReleasedPrompt | null;
  reason: ReleaseReason;
  turn_id: string | null;
  remaining: number;
}

/** Wąski interfejs wydawania podłączany przez Code CLI. */
interface PromptRelease {
  turnEnded(signal?: TurnSignal): Promise<ReleaseOutcome>;
  attach(channel: DeliveryChannel): void;
}

interface ReleaseOptions extends QueueOptions {
  channel?: DeliveryChannel;
}

interface Decision {
  item: PromptItem | null;
  reason: ReleaseReason;
  turn: string;
  remaining: number;
}

function turnName(state: QueueState, given: string | undefined): string {
  state.turn_counter += 1;
  if (given === undefined) return "auto-" + state.turn_counter;
  if (given.trim() === "" || given.length > TURN_ID_MAX) throw new ToolError("invalid_argument", "Identyfikator tury musi mieć od 1 do " + TURN_ID_MAX + " znaków.");
  return given;
}

/** Rozstrzyga pod blokadą, czy po tej turze wydać pozycję; wydaje najwyżej jedną. */
function decide(state: QueueState, given: string | undefined, now: number, limits: QueueLimits): Decision {
  const turn = turnName(state, given);
  const idle = (reason: ReleaseReason): Decision => ({ item: null, reason, turn, remaining: state.pending.length });
  if (state.turns.includes(turn)) return idle("turn_used");
  if (state.paused) return idle("paused");
  const item = releaseFirst(state, turn, now, limits);
  return item === null ? idle("empty") : { item, reason: "released", turn, remaining: state.pending.length };
}

/** Nagłówek odróżnia treść Operatora od treści napisanej przez koordynatora. */
function operatorText(item: PromptItem): string {
  const sender = item.origin === OPERATOR_ORIGIN ? "Operatora" : "koordynatora " + item.origin;
  return "[Wiadomość " + sender + " z kolejki, pozycja " + item.id + "]\n" + item.content;
}

function releaseEvent(prompt: ReleasedPrompt): ResultEvent {
  return {
    type: "result",
    id: prompt.id,
    tool: TOOL_NAME,
    command: RELEASE_COMMAND,
    at: prompt.released_at,
    text: prompt.text,
    state: "done",
    isError: false,
    chars: prompt.text.length,
    omitted: 0,
    resultPath: prompt.path,
    durationMs: 0,
    data: { kind: prompt.origin === OPERATOR_ORIGIN ? OPERATOR_MESSAGE : ASSISTANT_MESSAGE, origin: prompt.origin, item_id: prompt.id, turn_id: prompt.turn_id, remaining: prompt.remaining, content: prompt.content },
  };
}

class Releaser implements PromptRelease {
  readonly #queue: PromptQueue;
  #channel: DeliveryChannel | null;

  constructor(options: ReleaseOptions) {
    this.#queue = new PromptQueue(options);
    this.#channel = options.channel ?? null;
  }

  attach(channel: DeliveryChannel): void {
    this.#channel = channel;
  }

  async turnEnded(signal: TurnSignal = {}): Promise<ReleaseOutcome> {
    const store = this.#queue.store;
    if (signal.final_report === false) return { released: null, reason: "not_final", turn_id: signal.turn_id ?? null, remaining: this.#queue.count().pending };
    const decision = await store.transact((state, now) => decide(state, signal.turn_id, now, store.settings));
    const item = decision.item;
    if (item === null) return { released: null, reason: decision.reason, turn_id: decision.turn, remaining: decision.remaining };
    const released: ReleasedPrompt = {
      id: item.id,
      content: item.content,
      origin: item.origin,
      text: operatorText(item),
      turn_id: decision.turn,
      released_at: item.closed_at ?? this.#queue.clock.now(),
      remaining: decision.remaining,
      path: store.writeReleased(item),
    };
    this.#channel?.deliver(releaseEvent(released));
    await store.transact((state, now) => {
      const entry = state.history.find((candidate) => candidate.id === item.id);
      if (entry !== undefined) entry.delivered_at = now;
    });
    return { released, reason: "released", turn_id: decision.turn, remaining: decision.remaining };
  }
}

/** Tworzy mechanizm wydawania dla sesji wskazanej przez `DANACO_SESSION` w `options.env`. */
function createPromptRelease(options: ReleaseOptions): PromptRelease {
  return new Releaser(options);
}

export { TOOL_NAME, RELEASE_COMMAND, OPERATOR_MESSAGE, ASSISTANT_MESSAGE, createPromptRelease };
export type { TurnSignal, ReleaseReason, ReleasedPrompt, ReleaseOutcome, PromptRelease, ReleaseOptions };
