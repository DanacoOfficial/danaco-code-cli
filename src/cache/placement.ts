// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: placement (sektor cache Danaco Code).
// Odpowiedzialność: moduł rozmieszcza znaczniki bufora w transkrypcie: rozstrzyga, które
//   wiadomości mogą nieść znacznik, wyznacza położenie ostatniego oraz drugiego znacznika i nakłada
//   znacznik na treść wiadomości użytkownika oraz asystenta.
// Zależności: typy kontroli bufora oraz bloku treści z sektora usługi modelu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CacheControl, ContentBlockParam } from "../sdk/types.ts";

/** Rodzaj wpisu transkryptu: wiadomość użytkownika, asystenta albo wpis konfiguracji systemowej. */
type EntryType = "user" | "assistant" | "api_system";

/**
 * Wpis transkryptu. Pola obejmują rodzaj wpisu, opcjonalny identyfikator, znacznik ulotności,
 * opcjonalny ulotny suffiks, treść wiadomości oraz opcjonalne listy dodanych i usuniętych narzędzi.
 */
interface TranscriptEntry {
  type: EntryType;
  uuid?: string;
  ephemeral?: boolean;
  ephemeralSuffix?: string;
  message: { id?: string; content: string | ContentBlockParam[] };
  toolAdditions?: string[];
  toolRemovals?: string[];
}

/**
 * Dane wejściowe rozmieszczania znaczników. Pola obejmują wpisy transkryptu, znacznik aktywności
 * buforowania, pominięcie zapisu bufora, możliwość oznaczenia ogona konfiguracji systemowej,
 * przypięcie punktu rozwidlenia, regułę oznaczania białych znaków, znacznik żądania oraz dane
 * dotyczące punktu rozwidlenia i rozejścia się historii.
 */
interface PlacementInput {
  entries: readonly TranscriptEntry[];
  cachingEnabled: boolean;
  skipCacheWrite: boolean;
  canMarkApiSystem: boolean;
  forkCachePin: boolean;
  whitespaceUnstampable: boolean;
  requestLevelMarker: boolean;
  forkPinStepBack: boolean;
  forkPointUuid?: string;
  divergesAtMessageId?: string;
  parentReplyId?: string;
}

/**
 * Rozmieszczenie znaczników. Pole `markerIndices` zawiera indeksy oznaczonych wpisów, `lastMarkerIndex`
 * indeks ostatniego znacznika, `forkPointPinned` znacznik przypięcia punktu rozwidlenia, a
 * `parentPromptEndMarked` znacznik oznaczenia końca promptu nadrzędnego.
 */
interface Placement {
  markerIndices: Set<number>;
  lastMarkerIndex: number;
  forkPointPinned: boolean;
  parentPromptEndMarked: boolean;
}

/** Token zastępczy treści dla wiadomości pozbawionej niepustego bloku tekstu. */
const EMPTY_TEXT_PLACEHOLDER = "(no content)";

/**
 * Rozpoznaje, czy blok treści może nieść znacznik bufora. Bloku znacznika nie może nieść blok
 * myślenia ani pusty tekst.
 *
 * @param block Blok treści.
 * @param whitespaceUnstampable Wartość prawda, gdy blok złożony wyłącznie z białych znaków nie
 *   podlega oznaczeniu.
 * @returns Wartość prawda, gdy blok może nieść znacznik.
 */
function isStampableBlock(block: ContentBlockParam, whitespaceUnstampable: boolean): boolean {
  if (block.type === "text") {
    if (typeof block.text !== "string" || block.text === "") return false;
    return !whitespaceUnstampable || block.text.trim() !== "";
  }
  return block.type !== "thinking" && block.type !== "redacted_thinking";
}

/**
 * Rozpoznaje, czy wpis transkryptu może nieść znacznik bufora na swoim ostatnim bloku treści.
 *
 * @param entry Wpis transkryptu.
 * @param whitespaceUnstampable Wartość prawda, gdy blok złożony wyłącznie z białych znaków nie
 *   podlega oznaczeniu.
 * @returns Wartość prawda, gdy wpis może nieść znacznik.
 */
function isStampableEntry(entry: TranscriptEntry, whitespaceUnstampable: boolean): boolean {
  if (entry.type !== "assistant") return true;
  const content = entry.message.content;
  if (typeof content === "string") return true;
  const last = content.at(-1);
  return last !== undefined && isStampableBlock(last, whitespaceUnstampable);
}

/**
 * Wyznacza rozmieszczenie znaczników w transkrypcie. Ostatni znacznik stoi na ostatnim wpisie
 * zdolnym go nieść; przy pominiętym zapisie bufora jest cofany, a gdy jest to dozwolone, przenoszony
 * na niepusty ogon konfiguracji systemowej. Drugi znacznik stoi przed odpowiedzią w punkcie
 * rozwidlenia, a przypięcie punktu rozwidlenia jest uwzględniane zgodnie z konfiguracją.
 *
 * @param input Dane wejściowe rozmieszczania znaczników.
 * @returns Rozmieszczenie znaczników z indeksami oznaczonych wpisów oraz dodatkowymi znacznikami
 *   stanu.
 */
function selectMarkerIndices(input: PlacementInput): Placement {
  const entries = input.entries;
  const stampable = (entry: TranscriptEntry): boolean => isStampableEntry(entry, input.whitespaceUnstampable);
  const skipped = (entry: TranscriptEntry): boolean =>
    entry.type === "api_system" || (entry.type === "user" && entry.ephemeral === true) || !stampable(entry);
  const backTo = (from: number): number => {
    let index = from;
    while (index >= 0 && skipped(entries[index]!)) index--;
    return index;
  };
  let last = backTo(entries.length - 1);
  if (input.skipCacheWrite) last = backTo(last - 1);
  const apiSystemTail = (index: number, after: number): boolean => {
    const entry = entries[index];
    return (
      entry !== undefined &&
      entry.type === "api_system" &&
      entry.ephemeral !== true &&
      !entries.slice(after + 1, index).some((between) => between.type === "user" && between.ephemeral === true) &&
      typeof entry.message.content === "string" &&
      entry.message.content.trim() !== ""
    );
  };
  const tail = entries.length - 1;
  const lastMarker =
    input.canMarkApiSystem && input.cachingEnabled && !input.skipCacheWrite && last >= 0 && apiSystemTail(tail, last) ? tail : last;
  const markers = new Set<number>();
  if (lastMarker >= 0) markers.add(lastMarker);
  const findAssistant = (id: string | undefined): number =>
    id === undefined || !input.cachingEnabled ? -1 : entries.findIndex((entry) => entry.type === "assistant" && entry.message.id === id);
  const divergeIndex = findAssistant(input.divergesAtMessageId);
  const parentIndex = findAssistant(input.parentReplyId);
  const anchor = divergeIndex >= 0 ? divergeIndex : parentIndex;
  const before = anchor <= 0 || input.requestLevelMarker ? -1 : backTo(anchor - 1);
  const second = input.canMarkApiSystem && before >= 0 && apiSystemTail(anchor - 1, before) ? anchor - 1 : before;
  const secondAdded = second >= 0 && second < lastMarker;
  if (secondAdded) markers.add(second);
  let forkPointPinned = false;
  if (input.forkCachePin && !input.requestLevelMarker && !secondAdded) {
    if (input.forkPointUuid !== undefined) {
      const forkIndex = entries.findLastIndex((entry) => entry.uuid === input.forkPointUuid);
      if (forkIndex >= 0 && forkIndex <= last) {
        const pin =
          input.skipCacheWrite && forkIndex === last && input.forkPinStepBack
            ? backTo(forkIndex - 1)
            : stampable(entries[forkIndex]!)
              ? forkIndex
              : backTo(forkIndex - 1);
        if (pin >= 0) {
          markers.add(pin);
          forkPointPinned = true;
        }
      }
    } else if (!input.skipCacheWrite) {
      const pin = backTo(last - 1);
      if (pin >= 0) {
        markers.add(pin);
        forkPointPinned = true;
      }
    }
  }
  return { markerIndices: markers, lastMarkerIndex: lastMarker, forkPointPinned, parentPromptEndMarked: parentIndex === anchor && anchor >= 0 && markers.has(second) };
}

/**
 * Usuwa z końca listy bloków bloki tekstu pozbawione niepustej treści. Gdy po usunięciu nie pozostaje
 * żaden blok, zwracany jest pojedynczy blok z tokenem zastępczym treści.
 *
 * @param blocks Lista bloków treści.
 * @returns Lista bloków bez końcowych bloków pustego tekstu.
 */
function trimTrailingEmptyText(blocks: readonly ContentBlockParam[]): ContentBlockParam[] {
  let kept: ContentBlockParam[] | undefined;
  blocks.forEach((block, index) => {
    if (block.type === "text" && (typeof block.text !== "string" || block.text.trim() === "")) kept ??= blocks.slice(0, index);
    else kept?.push(block);
  });
  if (kept === undefined) return [...blocks];
  return kept.length > 0 ? kept : [{ type: "text", text: EMPTY_TEXT_PLACEHOLDER }];
}

/**
 * Nakłada znacznik bufora na ostatni blok listy, z pominięciem bloku myślenia.
 *
 * @param blocks Lista bloków treści.
 * @param control Opis kontroli bufora albo wartość niezdefiniowana.
 * @returns Lista bloków z oznaczonym ostatnim blokiem albo lista niezmieniona.
 */
function markLast(blocks: ContentBlockParam[], control: CacheControl | undefined): ContentBlockParam[] {
  if (control === undefined || blocks.length === 0) return blocks;
  const last = blocks[blocks.length - 1]!;
  if (last.type === "thinking" || last.type === "redacted_thinking") return blocks;
  return [...blocks.slice(0, -1), { ...last, cache_control: control }];
}

/**
 * Nakłada znacznik bufora na treść wiadomości użytkownika, sprowadzając treść tekstową do bloku
 * oraz usuwając końcowe bloki pustego tekstu.
 *
 * @param content Treść wiadomości w postaci tekstu albo listy bloków.
 * @param control Opis kontroli bufora albo wartość niezdefiniowana.
 * @returns Lista bloków treści z nałożonym znacznikiem.
 */
function applyUserMarker(content: string | ContentBlockParam[], control: CacheControl | undefined): ContentBlockParam[] {
  if (typeof content === "string") return markLast([{ type: "text", text: content }], control);
  return markLast(trimTrailingEmptyText(content), control);
}

/**
 * Nakłada znacznik bufora na treść wiadomości asystenta, gdy ostatni blok treści może go nieść.
 *
 * @param content Treść wiadomości w postaci tekstu albo listy bloków.
 * @param control Opis kontroli bufora albo wartość niezdefiniowana.
 * @param whitespaceUnstampable Wartość prawda, gdy blok złożony wyłącznie z białych znaków nie
 *   podlega oznaczeniu.
 * @returns Lista bloków treści z nałożonym znacznikiem albo lista niezmieniona.
 */
function applyAssistantMarker(content: string | ContentBlockParam[], control: CacheControl | undefined, whitespaceUnstampable: boolean): ContentBlockParam[] {
  if (typeof content === "string") return markLast([{ type: "text", text: content }], control);
  const last = content.at(-1);
  if (control === undefined || last === undefined || !isStampableBlock(last, whitespaceUnstampable)) return [...content];
  return markLast([...content], control);
}

export { EMPTY_TEXT_PLACEHOLDER, applyAssistantMarker, applyUserMarker, isStampableBlock, isStampableEntry, selectMarkerIndices, trimTrailingEmptyText };
export type { Placement, PlacementInput, TranscriptEntry };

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
