// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/envelope.ts
// Responsibility:   moduł opakowuje zdarzenia strumienia wspólną kopertą zawierającą identyfikator żądania, nazwę modelu klienta i modelu dostawcy oraz numer próby.
// Dependencies:     typ StreamEvent z modułu zdarzeń strumienia.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { StreamEvent } from "./stream-events.ts";

/** Zdarzenie strumienia w kopercie. */
interface EnvelopedEvent {
  request_id: string;
  model: string;
  model_upstream: string;
  attempt: number;
  event: StreamEvent;
}

/** Kontekst koperty zdarzenia: identyfikator żądania, model, model dostawcy i numer próby. */
interface EnvelopeContext {
  requestId: string;
  model: string;
  modelUpstream: string;
  attempt: number;
}

/** Opakowuje zdarzenie strumienia w kopertę zawierającą kontekst żądania. */
function envelope(context: EnvelopeContext, event: StreamEvent): EnvelopedEvent {
  return { request_id: context.requestId, model: context.model, model_upstream: context.modelUpstream, attempt: context.attempt, event };
}

export type { EnvelopedEvent, EnvelopeContext };
export { envelope };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
