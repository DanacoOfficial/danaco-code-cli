// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { StreamEvent } from "./stream-events.ts";

/** Zdarzenie strumienia w kopercie. */
interface EnvelopedEvent {
  request_id: string;
  model: string;
  model_upstream: string;
  attempt: number;
  event: StreamEvent;
}

interface EnvelopeContext {
  requestId: string;
  model: string;
  modelUpstream: string;
  attempt: number;
}

function envelope(context: EnvelopeContext, event: StreamEvent): EnvelopedEvent {
  return { request_id: context.requestId, model: context.model, model_upstream: context.modelUpstream, attempt: context.attempt, event };
}

export type { EnvelopedEvent, EnvelopeContext };
export { envelope };
