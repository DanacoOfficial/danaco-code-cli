// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/operator/signals.ts
// Responsibility:   Moduł signals.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: operator/signals — kontrakt pętli agenta i funkcji Operatora.
 *
 * Odpowiedzialność: moduł definiuje kontrakt między pętlą agenta a funkcjami Operatora: sygnały
 * tury, sterowanie sesją główną, strumień zdarzeń sesji głównej oraz atestację kanału Operatora,
 * która odróżnia wywołania Operatora od pozostałych.
 *
 * Zależności: moduł korzysta z typów pętli, protokołu SDK i sesji głównej asystentów bocznych oraz z
 * błędu `DanacoError` modułu współdzielonego.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import type { LoopSignal } from "../engine/signals.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";
import type { MainEvent, MainListener, MainSessionContext, MainSessionStream } from "../tools/native/sub-assist/index.ts";

/**
 * Kanał, którym nadchodzi polecenie Operatora: terminal albo sterowanie usługą.
 */
type OperatorChannel = "terminal" | "service-control";

/**
 * Atestacja kanału Operatora; obiekt jest niezmienny i rozpoznawany wyłącznie po wydaniu przez moduł.
 */
interface OperatorAttestation {
  readonly channel: OperatorChannel;
}

/** Obiekt odtworzony z tekstu albo JSON nigdy nie należy do zbioru. */
const issued = new WeakSet<object>();

/**
 * Wydaje atestację dla wskazanego kanału Operatora i zapisuje ją w zbiorze wydanych atestacji.
 *
 * @param channel Kanał, z którego pochodzi polecenie.
 * @returns Niezmienny obiekt atestacji.
 */
function attestOperatorChannel(channel: OperatorChannel): OperatorAttestation {
  const attestation: OperatorAttestation = Object.freeze({ channel });
  issued.add(attestation);
  return attestation;
}

/**
 * Ustala, czy wartość jest atestacją wydaną przez ten moduł.
 *
 * @param value Sprawdzana wartość.
 * @returns Wartość true, gdy wartość jest wydaną atestacją.
 */
function isAttested(value: unknown): value is OperatorAttestation {
  return typeof value === "object" && value !== null && issued.has(value);
}

/**
 * Wymaga atestacji kanału Operatora.
 *
 * @param value Sprawdzana wartość.
 * @returns Ta sama wartość, rozpoznana jako atestacja.
 * @throws DanacoError z kodem OPERATOR_REQUIRED, gdy wartość nie jest wydaną atestacją.
 */
function requireAttested(value: unknown): OperatorAttestation {
  if (!isAttested(value)) throw new DanacoError("OPERATOR_REQUIRED", "The call does not come from an attested Operator channel.");
  return value;
}

/**
 * To źródło wiadomości kierowanej do pętli: Operator, kolejka, asystent, głos albo cofnięcie.
 */
type MessageSource = "operator" | "queue" | "assistant" | "voice" | "rewind";

/**
 * To pochodzenie wiadomości kierowanej do pętli: źródło oraz opcjonalna etykieta.
 */
interface MessageOrigin {
  source: MessageSource;
  label?: string;
}

/**
 * To skutki uboczne narzędzia zapisane w zdarzeniu sesji głównej.
 */
type SideEffects = NonNullable<MainEvent["side_effects"]>;

/** Źródło sygnałów pętli we wspólnym typie `LoopSignal`; spełnia je klasa `LoopSignals` pętli agenta. */
interface SignalSource {
  onAny(listener: (signal: LoopSignal) => void): () => void;
}

/**
 * To port pętli agenta: przekazanie wiadomości, zatrzymanie tury oraz odczyt kontekstu sesji głównej.
 */
interface LoopPort {
  /** W trakcie tury wiadomość wchodzi do niej natychmiast, między turami otwiera turę. */
  message(text: string, origin: MessageOrigin): void | Promise<void>;
  stopTurn(reason: string): void | Promise<void>;
  context(): MainSessionContext | Promise<MainSessionContext>;
}

/**
 * To port modelu sesji: strumieniowanie odpowiedzi, nazwa modelu sesji oraz limit tokenów.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
