// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł koperty zdarzenia. Odpowiada za kształt zdarzenia na magistrali: numer sekwencji, czas
// logiczny i ścienny, sesja, typ, ładunek, przyczyna i korelacja, oraz za filtry zdarzeń.
// --- Koperta zdarzenia i dane wejściowe przed nadaniem numeru ---
/**
 * Koperta zdarzenia na magistrali. `seq` rośnie o jeden bez luk, `logicalTs` to licznik zegara,
 * `wallTs` czas ścienny nadania. Pola `causedBy`, `correlationId` i `requestId` wiążą zdarzenie z
 * przyczyną, łańcuchem operacji i żądaniem do modelu; `actor` mówi, kto je wywołał.
 */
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

/**
 * Dane wejściowe zdarzenia przed nadaniem numeru i stempli czasu; wypełnia je magistrala.
 */
type EventInput<P = unknown> = Omit<EnvelopedEvent<P>, "seq" | "logicalTs" | "wallTs">;

// --- Filtry zdarzeń dla subskrypcji ---
/**
 * Predykat subskrypcji: zwraca prawdę dla zdarzeń, które mają trafić do odbiorcy.
 */
type EventFilter = (event: EnvelopedEvent) => boolean;

/**
 * Filtr przepuszczający zdarzenia o jednym z podanych typów; pusta lista nie przepuszcza nic.
 */
function byType(...types: string[]): EventFilter {
  const set = new Set(types);
  return (event) => set.has(event.type);
}

/**
 * Filtr przepuszczający zdarzenia jednej sesji po dokładnym identyfikatorze.
 */
function bySession(sessionId: string): EventFilter {
  return (event) => event.sessionId === sessionId;
}

/**
 * Filtr przepuszczający zdarzenia jednego żądania do modelu; zdarzenia bez `requestId` odpadają.
 */
function byRequest(requestId: string): EventFilter {
  return (event) => event.requestId === requestId;
}

/**
 * Koniunkcja filtrów: zdarzenie przechodzi, gdy każdy filtr je przepuszcza; brak filtrów
 * przepuszcza wszystko.
 */
function allOf(...filters: EventFilter[]): EventFilter {
  return (event) => filters.every((filter) => filter(event));
}

export { byType, bySession, byRequest, allOf };
export type { EnvelopedEvent, EventInput, EventFilter };
