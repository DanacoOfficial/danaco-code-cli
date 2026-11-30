// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: event (sektor core Danaco Code).
// Odpowiedzialność: moduł definiuje kopertę zdarzenia sesji oraz zestaw składalnych filtrów,
//   które pozwalają selekcjonować zdarzenia według typu, identyfikatora sesji oraz identyfikatora
//   żądania. Moduł nie wprowadza efektów ubocznych i udostępnia wyłącznie czyste funkcje oraz typy.
// Zależności: brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Koperta pojedynczego zdarzenia sesji wraz z metadanymi uporządkowania i korelacji.
 *
 * Pole `seq` zawiera rosnący numer sekwencji nadany przez dziennik zdarzeń. Pola `logicalTs`
 * oraz `wallTs` zawierają odpowiednio znacznik czasu logicznego i rzeczywistego. Pole `sessionId`
 * identyfikuje sesję, do której należy zdarzenie. Pole `type` zawiera nazwę typu zdarzenia, a pole
 * `payload` jego ładunek o parametryzowanym typie. Pola opcjonalne `causedBy`, `correlationId`,
 * `requestId` oraz `actor` opisują przyczynę, korelację, przynależność do żądania oraz podmiot,
 * który zdarzenie wywołał.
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
 * Postać wejściowa zdarzenia przekazywana przy publikacji, pozbawiona pól `seq`, `logicalTs`
 * oraz `wallTs`, które nadaje szyna zdarzeń w chwili publikacji.
 */
type EventInput<P = unknown> = Omit<EnvelopedEvent<P>, "seq" | "logicalTs" | "wallTs">;

/**
 * Predykat kwalifikujący zdarzenie. Zwraca wartość prawdziwą, gdy zdarzenie spełnia kryterium
 * filtru, i fałszywą w przeciwnym razie.
 */
type EventFilter = (event: EnvelopedEvent) => boolean;

/**
 * Tworzy filtr dopuszczający zdarzenia o jednym z wymienionych typów.
 *
 * @param types Lista akceptowanych nazw typów zdarzeń.
 * @returns Filtr prawdziwy wyłącznie dla zdarzeń, których typ znajduje się na liście.
 */
function byType(...types: string[]): EventFilter {
  const set = new Set(types);
  return (event) => set.has(event.type);
}

/**
 * Tworzy filtr dopuszczający zdarzenia należące do wskazanej sesji.
 *
 * @param sessionId Identyfikator sesji, której zdarzenia mają być dopuszczone.
 * @returns Filtr prawdziwy dla zdarzeń o zgodnym identyfikatorze sesji.
 */
function bySession(sessionId: string): EventFilter {
  return (event) => event.sessionId === sessionId;
}

/**
 * Tworzy filtr dopuszczający zdarzenia powiązane ze wskazanym żądaniem.
 *
 * @param requestId Identyfikator żądania, którego zdarzenia mają być dopuszczone.
 * @returns Filtr prawdziwy dla zdarzeń o zgodnym identyfikatorze żądania.
 */
function byRequest(requestId: string): EventFilter {
  return (event) => event.requestId === requestId;
}

/**
 * Składa wiele filtrów w jeden filtr wymagający spełnienia wszystkich składowych.
 *
 * @param filters Lista filtrów składowych.
 * @returns Filtr prawdziwy wyłącznie dla zdarzeń spełniających każdy z filtrów składowych.
 */
function allOf(...filters: EventFilter[]): EventFilter {
  return (event) => filters.every((filter) => filter(event));
}

export { byType, bySession, byRequest, allOf };
export type { EnvelopedEvent, EventInput, EventFilter };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
