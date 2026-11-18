// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Opakowanie zdarzenia strumienia na potrzeby magistrali zdarzeń i rozliczeń: identyfikator
// żądania stały przez ponowienia, nazwy modelu klienta i dostawcy oraz numer próby.

import type { StreamEvent } from "./stream-events.ts";

/**
 * Zdarzenie strumienia w kopercie: identyfikator żądania (ten sam dla wszystkich prób), model
 * w nazwie klienta i dostawcy, numer próby od zera oraz samo zdarzenie.
 */
interface EnvelopedEvent {
  request_id: string;
  model: string;
  model_upstream: string;
  attempt: number;
  event: StreamEvent;
}

/** Kontekst żądania, z którego powstają koperty kolejnych zdarzeń. */
interface EnvelopeContext {
  requestId: string;
  model: string;
  modelUpstream: string;
  attempt: number;
}

/** Opakowuje zdarzenie w kopertę z danymi kontekstu żądania. */
function envelope(context: EnvelopeContext, event: StreamEvent): EnvelopedEvent {
  return { request_id: context.requestId, model: context.model, model_upstream: context.modelUpstream, attempt: context.attempt, event };
}

export type { EnvelopedEvent, EnvelopeContext };
export { envelope };
