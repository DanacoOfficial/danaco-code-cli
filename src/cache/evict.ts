// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: evict (sektor cache Danaco Code).
// Odpowiedzialność: moduł obsługuje wariant znacznika żądania usuwającego wpis bufora po
//   zakończeniu, oznaczany nagłówkiem bety interfejsu modelu. Odrzucenie żądania o statusie 400
//   dotyczące tego wariantu trwale wyłącza go w bieżącej sesji, a żądanie jest jednokrotnie
//   ponawiane bez znacznika oraz bez nagłówka bety.
// Zależności: klasa `ApiError` oraz typy koperty zdarzeń, strumienia wiadomości i parametrów
//   żądania z sektora usługi modelu, a także typ `Ttl` z modułu konfiguracji sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ApiError } from "../sdk/errors.ts";
import type { EnvelopedEvent } from "../sdk/envelope.ts";
import type { MessageStreamResult } from "../sdk/messages.ts";
import type { MessageCreateParams } from "../sdk/types.ts";
import type { Ttl } from "./keys.ts";

/** Identyfikator nagłówka bety interfejsu modelu włączającego wariant usuwania wpisu bufora. */
const EVICT_BETA = "prompt-caching-evict-2026-05-12";

/** Funkcja otwierająca strumień wiadomości dla zadanych parametrów żądania. */
type OpenStream = (params: MessageCreateParams) => MessageStreamResult;

/**
 * Rozpoznaje, czy błąd jest odrzuceniem żądania dotyczącym wariantu usuwania wpisu bufora.
 *
 * @param error Błąd zgłoszony przez wywołanie interfejsu modelu.
 * @returns Wartość prawda, gdy błąd ma status 400 i odnosi się do bety tego wariantu.
 */
function evictRejected(error: unknown): boolean {
  return error instanceof ApiError && error.status === 400 && error.message.includes("evict_on_complete") && error.message.includes("beta");
}

/**
 * Usuwa z parametrów żądania znacznik bufora oraz nagłówek bety wariantu usuwania wpisu.
 *
 * @param params Parametry żądania zawierające znacznik oraz nagłówki bety.
 * @returns Parametry żądania bez znacznika bufora i bez nagłówka bety tego wariantu.
 */
function withoutEvict(params: MessageCreateParams): MessageCreateParams {
  const { cache_control: _marker, betas, ...rest } = params;
  const kept = (betas ?? []).filter((beta) => beta !== EVICT_BETA);
  return kept.length > 0 ? { ...rest, betas: kept } : rest;
}

/**
 * Stan wariantu usuwania wpisu bufora po zakończeniu żądania. Wariant może zostać trwale wyłączony
 * w bieżącej sesji po odrzuceniu żądania dotyczącym tej bety.
 */
class EvictOnComplete {
  #active: boolean;

  /**
   * Tworzy stan wariantu w zadanym stanie początkowym.
   *
   * @param enabled Wartość prawda włącza wariant usuwania wpisu bufora.
   */
  constructor(enabled: boolean) {
    this.#active = enabled;
  }

  /** Informuje, czy wariant usuwania wpisu bufora jest obecnie włączony. */
  get active(): boolean {
    return this.#active;
  }

  /**
   * Dołącza do parametrów żądania nagłówek bety oraz znacznik usuwania wpisu bufora.
   *
   * @param params Parametry żądania poddawane uzupełnieniu.
   * @param ttl Czas życia przypisywany znacznikowi albo wartość niezdefiniowana.
   * @param caching Wartość prawda, gdy buforowanie jest aktywne dla danego żądania.
   * @returns Parametry żądania bez zmian, gdy wariant jest wyłączony albo buforowanie nieaktywne;
   *   w przeciwnym przypadku parametry uzupełnione o nagłówek bety i znacznik.
   */
  apply(params: MessageCreateParams, ttl: Ttl | undefined, caching: boolean): MessageCreateParams {
    if (!this.#active || !caching) return params;
    const betas = [...new Set([...(params.betas ?? []), EVICT_BETA])];
    return { ...params, betas, cache_control: { type: "ephemeral", ...(ttl !== undefined && { ttl }), evict_on_complete: true } };
  }

  /**
   * Reaguje na odrzucenie żądania dotyczące wariantu usuwania wpisu bufora, trwale wyłączając
   * wariant i zwracając parametry pozbawione znacznika oraz nagłówka bety.
   *
   * @param error Błąd zgłoszony przez wywołanie interfejsu modelu.
   * @param params Parametry pierwotnego żądania.
   * @returns Parametry żądania do ponowienia bez wariantu albo wartość niezdefiniowana, gdy błąd
   *   nie dotyczy tego wariantu albo wariant jest już wyłączony.
   */
  reject(error: unknown, params: MessageCreateParams): MessageCreateParams | undefined {
    if (!this.#active || !evictRejected(error)) return undefined;
    this.#active = false;
    return withoutEvict(params);
  }
}

/**
 * Otwiera strumień wiadomości z jednokrotnym ponowieniem, gdy błąd wystąpi przed pierwszym
 * zdarzeniem strumienia. Ponowienie następuje wyłącznie wtedy, gdy funkcja decyzyjna zwróci
 * nowe parametry żądania.
 *
 * @param params Parametry pierwotnego żądania.
 * @param open Funkcja otwierająca strumień wiadomości.
 * @param retry Funkcja decyzyjna zwracająca parametry ponowienia albo wartość niezdefiniowaną.
 * @returns Wynik strumienia wiadomości obejmujący iterator zdarzeń oraz wiadomość końcową.
 */
function streamWithRetry(params: MessageCreateParams, open: OpenStream, retry: (error: unknown) => MessageCreateParams | undefined): MessageStreamResult {
  let active = open(params);
  let consuming = false;
  const source = (async function* (): AsyncGenerator<EnvelopedEvent> {
    try {
      yield* active;
    } catch (error) {
      const next = retry(error);
      if (next === undefined) throw error;
      active = open(next);
      yield* active;
    }
  })();
  return {
    get requestId() {
      return active.requestId;
    },
    [Symbol.asyncIterator]: () => {
      consuming = true;
      return source;
    },
    async finalMessage() {
      if (!consuming) {
        consuming = true;
        for await (const _event of source) void _event;
      }
      return active.finalMessage();
    },
  };
}

/**
 * Wysyła żądanie, obejmując je obsługą ponowienia, gdy zawiera znacznik usuwania wpisu bufora.
 *
 * @param evict Stan wariantu usuwania wpisu bufora podejmujący decyzję o ponowieniu.
 * @param params Parametry żądania.
 * @param open Funkcja otwierająca strumień wiadomości.
 * @returns Wynik strumienia wiadomości; gdy żądanie nie zawiera znacznika, strumień jest
 *   otwierany bez obsługi ponowienia.
 */
function sendWithEvict(evict: EvictOnComplete, params: MessageCreateParams, open: OpenStream): MessageStreamResult {
  if (params.cache_control?.evict_on_complete !== true) return open(params);
  return streamWithRetry(params, open, (error) => evict.reject(error, params));
}

export { EVICT_BETA, EvictOnComplete, sendWithEvict };
export type { OpenStream };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
