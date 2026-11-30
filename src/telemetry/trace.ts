// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/trace (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł definiuje prymitywy śledzenia w konwencji OpenTelemetry: kontekst spanu
//   oparty na identyfikatorze śladu o długości szesnastu bajtów i identyfikatorze spanu o długości
//   ośmiu bajtów, strukturę spanu wraz z nazwą, rodzajem, znacznikami czasu, atrybutami, zdarzeniami
//   i statusem, procedury generacji identyfikatorów ze wstrzykiwanego źródła losowości oraz
//   serializację spanu do postaci eksportowej.
// Zależności: typ atrybutów z modułu rekordu dziennika telemetrii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Attributes } from "./log.ts";

/** Rodzaj spanu w konwencji OpenTelemetry. */
type SpanKind = "internal" | "server" | "client" | "producer" | "consumer";

/** Kod statusu spanu w konwencji OpenTelemetry. */
type SpanStatusCode = "unset" | "ok" | "error";

/** Funkcja generująca ciąg bajtów losowych o zadanej długości. */
type RandomBytes = (length: number) => Uint8Array;

/**
 * Kontekst spanu. Pole `traceId` zawiera identyfikator śladu w postaci szesnastkowej, a pole
 * `spanId` identyfikator spanu w postaci szesnastkowej.
 */
interface SpanContext {
  readonly traceId: string;
  readonly spanId: string;
}

/**
 * Zdarzenie zarejestrowane w obrębie spanu. Pole `name` zawiera nazwę zdarzenia, pole `timeUnixMs`
 * znacznik czasu w milisekundach ery uniksowej, a pole `attributes` towarzyszące atrybuty.
 */
interface SpanEvent {
  readonly name: string;
  readonly timeUnixMs: number;
  readonly attributes: Attributes;
}

/**
 * Status spanu. Pole `code` zawiera kod statusu, a opcjonalne pole `message` dodatkowy opis, zwykle
 * istotny dla statusu błędu.
 */
interface SpanStatus {
  readonly code: SpanStatusCode;
  readonly message?: string;
}

/**
 * Zakończony lub trwający span. Pola opisują nazwę, rodzaj, kontekst, opcjonalny identyfikator
 * spanu nadrzędnego, znaczniki czasu rozpoczęcia i zakończenia, atrybuty, listę zdarzeń oraz status.
 */
interface Span {
  readonly name: string;
  readonly kind: SpanKind;
  readonly context: SpanContext;
  readonly parentSpanId?: string;
  readonly startUnixMs: number;
  readonly endUnixMs?: number;
  readonly attributes: Attributes;
  readonly events: readonly SpanEvent[];
  readonly status: SpanStatus;
}

/** Długość identyfikatora śladu wyrażona w bajtach. */
const TRACE_ID_BYTES = 16;

/** Długość identyfikatora spanu wyrażona w bajtach. */
const SPAN_ID_BYTES = 8;

/** Wartość identyfikatora śladu uznawana za niepoprawną. */
const INVALID_TRACE_ID = "";

/** Wartość identyfikatora spanu uznawana za niepoprawną. */
const INVALID_SPAN_ID = "";

/**
 * Domyślne źródło bajtów losowych oparte na kryptograficznym generatorze liczb losowych.
 *
 * @param length Liczba bajtów do wygenerowania.
 * @returns Ciąg bajtów losowych o zadanej długości.
 */
function defaultRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Konwertuje ciąg bajtów na reprezentację szesnastkową z dopełnieniem zerami.
 *
 * @param bytes Ciąg bajtów do przekształcenia.
 * @returns Napis szesnastkowy o długości równej podwojonej liczbie bajtów wejściowych.
 */
function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/**
 * Generuje nowy identyfikator śladu.
 *
 * @param random Źródło bajtów losowych; domyślnie generator kryptograficzny.
 * @returns Nowy identyfikator śladu w postaci szesnastkowej.
 */
function newTraceId(random: RandomBytes = defaultRandomBytes): string {
  return toHex(random(TRACE_ID_BYTES));
}

/**
 * Generuje nowy identyfikator spanu.
 *
 * @param random Źródło bajtów losowych; domyślnie generator kryptograficzny.
 * @returns Nowy identyfikator spanu w postaci szesnastkowej.
 */
function newSpanId(random: RandomBytes = defaultRandomBytes): string {
  return toHex(random(SPAN_ID_BYTES));
}

/**
 * Tworzy nowy kontekst spanu, opcjonalnie dziedzicząc identyfikator śladu po spanie nadrzędnym.
 *
 * @param random Źródło bajtów losowych; domyślnie generator kryptograficzny.
 * @param traceId Opcjonalny identyfikator śladu do odziedziczenia; jego pominięcie powoduje
 *   wygenerowanie nowego identyfikatora śladu.
 * @returns Kontekst spanu z identyfikatorem śladu i nowym identyfikatorem spanu.
 */
function newSpanContext(random: RandomBytes = defaultRandomBytes, traceId?: string): SpanContext {
  return { traceId: traceId ?? newTraceId(random), spanId: newSpanId(random) };
}

/**
 * Sprawdza, czy kontekst spanu zawiera poprawne identyfikatory śladu i spanu.
 *
 * @param context Kontekst spanu podlegający kontroli.
 * @returns Wartość prawdziwa, gdy oba identyfikatory są różne od wartości niepoprawnej.
 */
function isValidSpanContext(context: SpanContext): boolean {
  return context.traceId !== INVALID_TRACE_ID && context.spanId !== INVALID_SPAN_ID;
}

/**
 * Serializuje span do postaci eksportowej zgodnej z kodowaniem OTLP/JSON, zachowując identyfikatory,
 * znaczniki czasu oraz status. Pola opcjonalne są uwzględniane wyłącznie wtedy, gdy są obecne.
 *
 * @param span Span do serializacji.
 * @returns Obiekt opisujący span w postaci przystosowanej do eksportu.
 */
function spanToJson(span: Span): Record<string, unknown> {
  return {
    name: span.name,
    kind: span.kind,
    traceId: span.context.traceId,
    spanId: span.context.spanId,
    ...(span.parentSpanId !== undefined ? { parentSpanId: span.parentSpanId } : {}),
    startUnixMs: span.startUnixMs,
    ...(span.endUnixMs !== undefined ? { endUnixMs: span.endUnixMs } : {}),
    attributes: span.attributes,
    events: span.events,
    status: span.status,
  };
}

export {
  defaultRandomBytes,
  toHex,
  newTraceId,
  newSpanId,
  newSpanContext,
  isValidSpanContext,
  spanToJson,
  TRACE_ID_BYTES,
  SPAN_ID_BYTES,
  INVALID_TRACE_ID,
  INVALID_SPAN_ID,
};
export type { SpanKind, SpanStatusCode, SpanContext, SpanEvent, SpanStatus, Span, RandomBytes };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
