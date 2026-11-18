// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł koperty zdarzenia. Odpowiada za kształt zdarzenia na magistrali: numer sekwencji, czas
// logiczny i ścienny, sesja, typ, ładunek, przyczyna i korelacja, oraz za filtry zdarzeń.
// --- Koperta zdarzenia i dane wejściowe przed nadaniem numeru ---
interface EnvelopedEvent<P = unknown> {
  readonly seq: number;
  readonly logicalTs: number;
  readonly wallTs: number;
  readonly sessionId: string;
  readonly type: string;
  readonly payload: P;
  readonly causedBy?: number;
  readonly correlationId?: string;
  readonly requestId?: string;
  readonly actor?: "operator" | "model" | "system" | "agent";
}

type EventInput<P = unknown> = Omit<EnvelopedEvent<P>, "seq" | "logicalTs" | "wallTs">;

// --- Filtry zdarzeń dla subskrypcji ---
type EventFilter = (event: EnvelopedEvent) => boolean;

function byType(...types: string[]): EventFilter {
  const set = new Set(types);
  return (event) => set.has(event.type);
}

function bySession(sessionId: string): EventFilter {
  return (event) => event.sessionId === sessionId;
}

function byRequest(requestId: string): EventFilter {
  return (event) => event.requestId === requestId;
}

function allOf(...filters: EventFilter[]): EventFilter {
  return (event) => filters.every((filter) => filter(event));
}

export { byType, bySession, byRequest, allOf };
export type { EnvelopedEvent, EventInput, EventFilter };
