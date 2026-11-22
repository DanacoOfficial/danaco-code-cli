// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: recovery (sektor cache Danaco Code).
// Odpowiedzialność: moduł obsługuje degradację znaczników bufora po odrzuceniu żądania o statusie
//   400 dotyczącym znacznika na ogonie konfiguracji systemowej albo bety zasięgu, decyduje
//   o ponowieniu żądania oraz utrwala każdą zmianę stanu zdarzeniem dziennika. Stan degradacji
//   obowiązuje w obrębie sesji.
// Zależności: klasa `ApiError` oraz typy parametrów żądania, wiadomości i danych rozliczeniowych
//   z sektora usługi modelu, konfiguracja sektora, funkcja rozpoznawania braku pokrycia, nazwa
//   bety zasięgu oraz klasa i funkcje modułu błędów odpowiedzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ApiError } from "../sdk/errors.ts";
import type { MessageCreateParams, MessageParam, Usage } from "../sdk/types.ts";
import type { CacheKeys } from "./keys.ts";
import { apiSystemMarkerUnsupported } from "./coverage.ts";
import { SCOPE_BETA } from "./request-hook.ts";
import { MarkerDegradation, classifyWireError, isBetaRefusal } from "./wire-errors.ts";
import type { DegradationState, WireErrorKind } from "./wire-errors.ts";

/** Działanie degradacji: ponowienie z degradacją ogona konfiguracji systemowej, ponowienie po odmowie bety zasięgu albo oznaczenie ogona jako niewspieranego. */
type DegradedAction = "retry:api-system-cache-demote" | "retry:beta-rejected:prompt_caching_scope" | "api-system-unsupported";

/**
 * Zdarzenie degradacji. Pole `requestId` zawiera identyfikator żądania, `action` podjęte działanie,
 * opcjonalne `kind` rozpoznany rodzaj błędu, a `state` migawkę stanu degradacji.
 */
interface DegradedEvent {
  requestId: string | null;
  action: DegradedAction;
  kind?: WireErrorKind;
  state: DegradationState;
}

/**
 * Informacja o rozmieszczeniu znaczników na żądaniu. Pole `apiSystemMarked` wskazuje obecność
 * oznaczonej wiadomości roli systemowej.
 */
interface WirePlacement {
  apiSystemMarked: boolean;
}

/**
 * Rozpoznaje obecność znacznika kontroli bufora w treści wiadomości.
 *
 * @param content Treść wiadomości dowolnego typu.
 * @returns Wartość prawda, gdy treść zawiera blok z polem kontroli bufora.
 */
function hasMarker(content: unknown): boolean {
  return Array.isArray(content) && content.some((block: unknown) => typeof block === "object" && block !== null && (block as { cache_control?: unknown }).cache_control != null);
}

/**
 * Wyznacza indeksy wiadomości zawierających znacznik kontroli bufora.
 *
 * @param messages Parametry wiadomości żądania.
 * @returns Lista indeksów oznaczonych wiadomości.
 */
function markedMessages(messages: readonly MessageParam[]): number[] {
  const indices: number[] = [];
  messages.forEach((message, index) => {
    if (hasMarker(message.content)) indices.push(index);
  });
  return indices;
}

/**
 * Wyznacza informację o rozmieszczeniu znaczników na podstawie parametrów żądania.
 *
 * @param params Parametry żądania.
 * @returns Informacja o rozmieszczeniu znaczników ze wskazaniem oznaczenia roli systemowej.
 */
function wirePlacement(params: MessageCreateParams): WirePlacement {
  return { apiSystemMarked: markedMessages(params.messages).some((index) => (params.messages[index]?.role as string) === "system") };
}

/**
 * Koordynator odzyskiwania po degradacji znaczników bufora. Wątek główny nie traci znacznika końca
 * promptu, dlatego odrzucenie o statusie 400 bez znacznika ogona konfiguracji systemowej jest
 * przekazywane dalej jako błąd, a nie obsługiwane degradacją.
 */
class CacheRecovery {
  readonly #degradation = new MarkerDegradation();
  readonly #keys: CacheKeys;
  readonly #note: (event: DegradedEvent) => void;

  /**
   * Tworzy koordynatora odzyskiwania z opcjonalnym odtworzeniem stanu degradacji.
   *
   * @param keys Konfiguracja sektora buforowania.
   * @param note Funkcja odnotowująca zdarzenie degradacji w dzienniku.
   * @param state Opcjonalna migawka stanu degradacji do odtworzenia.
   */
  constructor(keys: CacheKeys, note: (event: DegradedEvent) => void, state?: Partial<DegradationState>) {
    this.#keys = keys;
    this.#note = note;
    if (state !== undefined) this.#degradation.restore(state);
  }

  /** Zwraca bieżącą migawkę stanu degradacji. */
  get state(): DegradationState {
    return this.#degradation.state();
  }

  /**
   * Informuje, czy znacznik ogona konfiguracji systemowej może zostać nałożony.
   *
   * @returns Wartość prawda, gdy ogon nie został zdegradowany ani uznany za niewspierany.
   */
  canMarkApiSystem(): boolean {
    return this.#degradation.canMarkApiSystem();
  }

  /**
   * Informuje, czy beta zasięgu została odrzucona.
   *
   * @returns Wartość prawda, gdy beta zasięgu została odrzucona.
   */
  scopeRefused(): boolean {
    return this.#degradation.scopeRefused;
  }

  /**
   * Podejmuje próbę odzyskania po błędzie żądania. W zależności od rodzaju błędu następuje
   * ponowienie po odmowie bety zasięgu albo po degradacji ogona konfiguracji systemowej, przy czym
   * każde działanie jest odnotowywane w dzienniku.
   *
   * @param error Błąd zgłoszony przez wywołanie interfejsu modelu.
   * @param params Parametry pierwotnego żądania.
   * @param reprepare Funkcja przygotowująca parametry ponowionego żądania.
   * @returns Parametry żądania do ponowienia albo wartość niezdefiniowana, gdy odzyskanie nie ma
   *   zastosowania.
   */
  recover(error: unknown, params: MessageCreateParams, reprepare: () => MessageCreateParams): MessageCreateParams | undefined {
    if (!(error instanceof ApiError) || error.status === null) return undefined;
    if (this.#refusesScope(error.status, error, params)) return reprepare();
    const action = this.#degradation.onError(error.status, error.message, wirePlacement(params));
    if (action === undefined) return undefined;
    this.#emit(error.requestId, action, classifyWireError(error.status, error.message));
    return reprepare();
  }

  /**
   * Obserwuje dane rozliczeniowe odpowiedzi; brak dowodu buforowania przy oznaczonym ogonie
   * konfiguracji systemowej wyłącza ten znacznik na czas rozmowy i odnotowuje zdarzenie.
   *
   * @param params Parametry żądania.
   * @param usage Dane rozliczeniowe odpowiedzi.
   * @param requestId Identyfikator żądania.
   */
  observe(params: MessageCreateParams, usage: Usage, requestId: string): void {
    if (!wirePlacement(params).apiSystemMarked || !this.#degradation.canMarkApiSystem()) return;
    if (!apiSystemMarkerUnsupported(usage, this.#keys)) return;
    this.#degradation.markApiSystemUnsupported();
    this.#emit(requestId, "api-system-unsupported");
  }

  /**
   * Rozpoznaje odmowę bety zasięgu i w takim przypadku odnotowuje odmowę oraz zleca jedno ponowienie
   * bez pola zasięgu i bez bety.
   *
   * @param status Kod statusu odpowiedzi.
   * @param error Błąd zgłoszony przez wywołanie interfejsu modelu.
   * @param params Parametry żądania.
   * @returns Wartość prawda, gdy rozpoznano odmowę bety zasięgu i zlecono ponowienie.
   */
  #refusesScope(status: number, error: ApiError, params: MessageCreateParams): boolean {
    if (this.#degradation.scopeRefused || !(params.betas ?? []).includes(SCOPE_BETA) || !isBetaRefusal(status, error.message, SCOPE_BETA)) return false;
    this.#degradation.refuseScope();
    this.#emit(error.requestId, "retry:beta-rejected:prompt_caching_scope");
    return true;
  }

  /**
   * Odnotowuje zdarzenie degradacji wraz z bieżącą migawką stanu.
   *
   * @param requestId Identyfikator żądania albo wartość pusta.
   * @param action Podjęte działanie degradacji.
   * @param kind Opcjonalny rozpoznany rodzaj błędu.
   */
  #emit(requestId: string | null, action: DegradedAction, kind?: WireErrorKind): void {
    this.#note({ requestId, action, ...(kind !== undefined ? { kind } : {}), state: this.#degradation.state() });
  }
}

export { CacheRecovery, markedMessages, wirePlacement };
export type { DegradedAction, DegradedEvent, WirePlacement };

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
