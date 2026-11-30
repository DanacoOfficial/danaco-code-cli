// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prompt-query/release (wydawanie pozycji po zakończonej turze).
// Odpowiedzialność: moduł wydaje najwyżej jedną pozycję kolejki po każdej turze modelu zakończonej raportem
//   końcowym, zapisuje pełną treść wydanej pozycji w katalogu sesji i doręcza zdarzenie
//   wynikowe przez kanał doręczeń Code CLI.
// Zależności: moduł rdzenia narzędzi (kanał doręczeń, błędy), moduł modelu oraz moduł kolejki.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { DeliveryChannel, ResultEvent } from "../core/index.ts";
import { OPERATOR_ORIGIN, releaseFirst } from "./model.ts";
import type { PromptItem, QueueLimits, QueueState } from "./model.ts";
import { PromptQueue } from "./queue.ts";
import type { QueueOptions } from "./queue.ts";

/**
 * Nazwa narzędzia podawana w zdarzeniach wynikowych.
 */
const TOOL_NAME = "PromptQuery";
/**
 * Nazwa polecenia podawana w zdarzeniu wydania pozycji.
 */
const RELEASE_COMMAND = "release";
/**
 * Wartość pola data.kind zdarzenia niosącego wiadomość Operatora.
 */
const OPERATOR_MESSAGE = "operator_message";
/**
 * Wartość pola data.kind zdarzenia niosącego wiadomość koordynatora; nie jest to wiadomość
 * Operatora.
 */
const ASSISTANT_MESSAGE = "assistant_message";
const TURN_ID_MAX = 200;

/**
 * Sygnał Code CLI informujący, że tura modelu dobiegła końca.
 */
interface TurnSignal {
  /** Identyfikator tury nadany przez Code CLI; ta sama tura wydaje najwyżej jedną pozycję. */
  turn_id?: string;
  /** `false`, gdy tura nie zakończyła się raportem końcowym (przerwanie, błąd); wtedy nic nie jest wydawane. */
  final_report?: boolean;
}

/**
 * Przyczyna wyniku wydawania: wydano, kolejka pusta, wydawanie wstrzymane, tura bez raportu
 * końcowego albo tura już obsłużona.
 */
type ReleaseReason = "released" | "empty" | "paused" | "not_final" | "turn_used";

/**
 * Pozycja wydana po zakończonej turze; pole content zawiera dosłowną treść Operatora.
 */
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

/**
 * Wynik wydawania po turze: wydana pozycja albo brak, przyczyna, identyfikator tury i liczba
 * pozycji pozostałych w kolejce.
 */
interface ReleaseOutcome {
  released: ReleasedPrompt | null;
  reason: ReleaseReason;
  turn_id: string | null;
  remaining: number;
}

/**
 * Wąski interfejs wydawania podłączany przez Code CLI.
 */
interface PromptRelease {
  turnEnded(signal?: TurnSignal): Promise<ReleaseOutcome>;
  /**
   * Podłącza kanał doręczeń, którym zostaną przekazane zdarzenia wydania.
   *
   * @param channel kanał doręczeń Code CLI.
   */
  attach(channel: DeliveryChannel): void;
}

/**
 * Opcje mechanizmu wydawania: opcje kolejki oraz opcjonalny kanał doręczeń.
 */
interface ReleaseOptions extends QueueOptions {
  channel?: DeliveryChannel;
}

interface Decision {
  item: PromptItem | null;
  reason: ReleaseReason;
  turn: string;
  remaining: number;
}

/**
 * Nadaje nazwę turze i zwiększa licznik tur; bez nazwy z Code CLI generuje nazwę automatyczną.
 *
 * @param state stan kolejki.
 * @param given identyfikator tury nadany przez Code CLI.
 * @returns Identyfikator tury.
 * @throws ToolError o kodzie invalid_argument, gdy identyfikator jest pusty albo zbyt długi.
 */
function turnName(state: QueueState, given: string | undefined): string {
  state.turn_counter += 1;
  if (given === undefined) return "auto-" + state.turn_counter;
  if (given.trim() === "" || given.length > TURN_ID_MAX) throw new ToolError("invalid_argument", "Identyfikator tury musi mieć od 1 do " + TURN_ID_MAX + " znaków.");
  return given;
}

/**
 * Rozstrzyga pod blokadą, czy po tej turze wydać pozycję; wydaje najwyżej jedną.
 *
 * @param state stan kolejki.
 * @param given identyfikator tury.
 * @param now bieżąca chwila.
 * @param limits limity kolejki.
 * @returns Rozstrzygnięcie z pozycją albo przyczyną niewydania.
 */
function decide(state: QueueState, given: string | undefined, now: number, limits: QueueLimits): Decision {
  const turn = turnName(state, given);
  const idle = (reason: ReleaseReason): Decision => ({ item: null, reason, turn, remaining: state.pending.length });
  if (state.turns.includes(turn)) return idle("turn_used");
  if (state.paused) return idle("paused");
  const item = releaseFirst(state, turn, now, limits);
  return item === null ? idle("empty") : { item, reason: "released", turn, remaining: state.pending.length };
}

/**
 * Buduje tekst wiadomości z nagłówkiem odróżniającym treść Operatora od treści napisanej przez
 * koordynatora.
 *
 * @param item wydawana pozycja.
 * @returns Tekst wiadomości.
 */
function operatorText(item: PromptItem): string {
  const sender = item.origin === OPERATOR_ORIGIN ? "Operatora" : "koordynatora " + item.origin;
  return "[Wiadomość " + sender + " z kolejki, pozycja " + item.id + "]\n" + item.content;
}

/**
 * Buduje zdarzenie wynikowe doręczane kanałem doręczeń.
 *
 * @param prompt wydana pozycja.
 * @returns Zdarzenie wynikowe.
 */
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

/**
 * Implementacja mechanizmu wydawania oparta na kolejce promptów sesji.
 */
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

  /**
   * Obsługuje koniec tury: wydaje najwyżej jedną pozycję, zapisuje jej treść i doręcza zdarzenie.
   *
   * @param signal sygnał końca tury.
   * @returns Wynik wydawania.
   */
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

/**
 * Tworzy mechanizm wydawania dla sesji wskazanej zmienną DANACO_SESSION w opcjach.
 *
 * @param options opcje mechanizmu wydawania.
 * @returns Mechanizm wydawania.
 */
function createPromptRelease(options: ReleaseOptions): PromptRelease {
  return new Releaser(options);
}

export { TOOL_NAME, RELEASE_COMMAND, OPERATOR_MESSAGE, ASSISTANT_MESSAGE, createPromptRelease };
export type { TurnSignal, ReleaseReason, ReleasedPrompt, ReleaseOutcome, PromptRelease, ReleaseOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
