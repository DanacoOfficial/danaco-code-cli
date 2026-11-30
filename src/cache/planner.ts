// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: planner (sektor cache Danaco Code).
// Odpowiedzialność: moduł łączy reguły sektora buforowania w jedno wejście dla sektora usługi
//   modelu: rozstrzyga czas życia, dzieli konfigurację systemową na bloki, rozmieszcza znaczniki
//   transkryptu w limicie znaczników żądania oraz wyznacza bety wymagane przez czas życia.
//   Definicje narzędzi nie otrzymują znacznika.
// Zależności: typy kontroli bufora, parametrów wiadomości i bloku tekstu z sektora usługi modelu,
//   konfiguracja i typ czasu życia sektora oraz funkcje i typy polityki czasu życia, podziału
//   konfiguracji systemowej i rozmieszczania znaczników.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CacheControl, MessageParam, TextBlockParam } from "../sdk/types.ts";
import type { CacheKeys, Ttl } from "./keys.ts";
import { resolveMessagesTtl, resolveTtl } from "./ttl-policy.ts";
import type { TtlContext, TtlDecision } from "./ttl-policy.ts";
import { splitSystemBlocks, systemBlocksToParams, wireTtl } from "./system-blocks.ts";
import type { SystemSplitOptions } from "./system-blocks.ts";
import { applyAssistantMarker, applyUserMarker, selectMarkerIndices } from "./placement.ts";
import type { Placement, PlacementInput, TranscriptEntry } from "./placement.ts";

/**
 * Dane wejściowe planowania żądania. Pola obejmują części konfiguracji systemowej, wpisy transkryptu,
 * kontekst decyzji o czasie życia, parametry podziału konfiguracji systemowej oraz rozmieszczania
 * znaczników, a także opcjonalny znacznik odmowy zasięgu.
 */
interface PlanRequestInput {
  systemParts: readonly (string | undefined)[];
  entries: readonly TranscriptEntry[];
  ttl: TtlContext;
  system: Omit<SystemSplitOptions, "boundaryMarker" | "billingHeaderPrefix">;
  placement: Omit<PlacementInput, "entries" | "whitespaceUnstampable">;
  scopeRefused?: boolean;
  /** Wybór indeksów wiadomości; domyślnie reguły bazowe (`selectMarkerIndices`). */
  selectMarkers?: (input: PlacementInput) => Placement;
}

/**
 * Zaplanowane żądanie. Pola zawierają bloki konfiguracji systemowej, wiadomości, decyzję o czasie
 * życia konfiguracji systemowej oraz wiadomości, wymagane bety oraz znacznik obecności buforowania.
 */
interface PlannedRequest {
  system: TextBlockParam[];
  messages: MessageParam[];
  systemTtl: TtlDecision;
  messagesTtl: Ttl | undefined;
  requiredBetas: string[];
  /** Żądanie niesie znaczniki bufora; przy wyłączonym buforowaniu nie ma znaczników ani bet. */
  caching: boolean;
}

/** Domyślna nazwa bety wymaganej dla długiego czasu życia; wartość można nadpisać parametrem. */
const ONE_HOUR_BETA = "extended-cache-ttl-2025-04-11";

/** Limit znaczników kontroli bufora w jednym żądaniu po stronie interfejsu usługi modelu. */
const API_MAX_BREAKPOINTS = 4;

/**
 * Liczby znaczników w kolejności pierwszeństwa. Znacznik żądania usuwający wpis bufora po
 * zakończeniu powstaje po utworzeniu planu i nie jest tu zliczany.
 */
interface MarkerCounts {
  request: number;
  last: number;
  system: number;
  extra: number;
}

/**
 * Przydziela znaczniki w ramach limitu według kolejności pierwszeństwa: znacznik żądania, ostatnia
 * wiadomość, bloki konfiguracji systemowej, a następnie przypięcie punktu rozwidlenia albo drugi slot.
 *
 * @param limit Łączny limit dostępnych znaczników.
 * @param wanted Żądane liczby znaczników poszczególnych kategorii.
 * @returns Przyznane liczby znaczników nieprzekraczające limitu.
 */
function allotMarkers(limit: number, wanted: MarkerCounts): MarkerCounts {
  let left = Math.max(0, limit);
  const take = (count: number): number => {
    const kept = Math.min(count, left);
    left -= kept;
    return kept;
  };
  return { request: take(wanted.request), last: take(wanted.last), system: take(wanted.system), extra: take(wanted.extra) };
}

/**
 * Zachowuje znaczniki w początkowych blokach konfiguracji systemowej, a z pozostałych je usuwa.
 *
 * @param blocks Bloki konfiguracji systemowej.
 * @param keep Liczba znaczników konfiguracji systemowej do zachowania.
 * @returns Bloki z zachowanymi znacznikami do zadanej liczby.
 */
function keepSystemMarkers(blocks: readonly TextBlockParam[], keep: number): TextBlockParam[] {
  let marked = 0;
  return blocks.map((block) => {
    if (block.cache_control === undefined) return block;
    marked++;
    if (marked <= keep) return block;
    const { cache_control: _, ...rest } = block;
    return rest;
  });
}

/**
 * Dostosowuje rozmieszczenie znaczników wiadomości do rzeczywiście przyznanych znaczników. Brak
 * znacznika ostatniej wiadomości usuwa wszystkie znaczniki, a niedobór znaczników dodatkowych
 * pozostawia wyłącznie znacznik ostatniej wiadomości.
 *
 * @param placement Wyjściowe rozmieszczenie znaczników.
 * @param kept Przyznane liczby znaczników.
 * @param wanted Żądane liczby znaczników.
 * @returns Rozmieszczenie znaczników dostosowane do przyznanego budżetu.
 */
function trimPlacement(placement: Placement, kept: MarkerCounts, wanted: MarkerCounts): Placement {
  if (kept.last < wanted.last) return { markerIndices: new Set(), lastMarkerIndex: -1, forkPointPinned: false, parentPromptEndMarked: false };
  if (kept.extra >= wanted.extra) return placement;
  const markerIndices = new Set(placement.lastMarkerIndex >= 0 ? [placement.lastMarkerIndex] : []);
  return { markerIndices, lastMarkerIndex: placement.lastMarkerIndex, forkPointPinned: false, parentPromptEndMarked: false };
}

/**
 * Wyznacza żądane liczby znaczników poszczególnych kategorii na podstawie danych wejściowych oraz
 * wybranego rozmieszczenia.
 *
 * @param input Dane wejściowe planowania żądania.
 * @param caching Wartość prawda, gdy buforowanie jest aktywne.
 * @param system Bloki konfiguracji systemowej.
 * @param selected Wybrane rozmieszczenie znaczników wiadomości.
 * @param messageMarks Wartość prawda, gdy znaczniki wiadomości są stosowane.
 * @returns Żądane liczby znaczników poszczególnych kategorii.
 */
function wantedMarkers(input: PlanRequestInput, caching: boolean, system: readonly TextBlockParam[], selected: Placement, messageMarks: boolean): MarkerCounts {
  const last = messageMarks && selected.lastMarkerIndex >= 0 ? 1 : 0;
  return {
    request: caching && input.placement.requestLevelMarker ? 1 : 0,
    last,
    system: system.filter((block) => block.cache_control !== undefined).length,
    extra: messageMarks ? selected.markerIndices.size - last : 0,
  };
}

/**
 * Przekształca wpisy transkryptu w parametry wiadomości, nakładając znacznik bufora na oznaczone
 * pozycje. Wpis konfiguracji systemowej jest przekazywany jako wiadomość roli systemowej w miejscu
 * wynikającym z historii.
 *
 * @param entries Wpisy transkryptu.
 * @param placement Rozmieszczenie znaczników wiadomości.
 * @param control Opis kontroli bufora nakładany na oznaczone pozycje albo wartość niezdefiniowana.
 * @param whitespaceUnstampable Wartość prawda, gdy wpis złożony wyłącznie z białych znaków nie
 *   podlega oznaczeniu.
 * @returns Lista parametrów wiadomości gotowych do wysłania.
 */
function transcriptMessages(entries: readonly TranscriptEntry[], placement: Placement, control: CacheControl | undefined, whitespaceUnstampable: boolean): MessageParam[] {
  return entries.map((entry, index): MessageParam => {
    const marked = placement.markerIndices.has(index) ? control : undefined;
    if (entry.type === "assistant") return { role: "assistant", content: applyAssistantMarker(entry.message.content, marked, whitespaceUnstampable) };
    const content = applyUserMarker(entry.message.content, marked);
    return entry.type === "user" ? { role: "user", content } : ({ role: "system", content } as unknown as MessageParam);
  });
}

/**
 * Buduje zaplanowane żądanie na podstawie danych wejściowych oraz konfiguracji sektora. Wyłączone
 * buforowanie oznacza brak znaczników oraz bet, a łączna liczba znaczników nie przekracza limitu
 * interfejsu usługi modelu.
 *
 * @param input Dane wejściowe planowania żądania.
 * @param keys Konfiguracja sektora buforowania.
 * @param oneHourBeta Nazwa bety wymaganej dla długiego czasu życia.
 * @returns Zaplanowane żądanie z blokami konfiguracji systemowej, wiadomościami, decyzjami o czasie
 *   życia oraz wymaganymi betami.
 */
function planRequest(input: PlanRequestInput, keys: CacheKeys, oneHourBeta: string = ONE_HOUR_BETA): PlannedRequest {
  const systemTtl = resolveTtl(keys, input.ttl);
  const caching = input.placement.cachingEnabled && systemTtl.reason !== "caching_disabled" && !keys.simulateProxy;
  const messagesTtl = resolveMessagesTtl(keys, systemTtl.ttl, caching);
  const split = splitSystemBlocks(input.systemParts, { ...input.system, boundaryMarker: keys.boundaryMarker, billingHeaderPrefix: keys.billingHeaderPrefix });
  const scoped = systemBlocksToParams(split.blocks, { caching, ttl: systemTtl.ttl, scopeRefused: input.scopeRefused === true });
  const select = input.selectMarkers ?? selectMarkerIndices;
  const selected = select({ ...input.placement, entries: input.entries, cachingEnabled: caching, whitespaceUnstampable: keys.whitespaceUnstampable });
  const onWire = wireTtl(messagesTtl);
  const control: CacheControl | undefined = caching && messagesTtl !== undefined ? { type: "ephemeral", ...(onWire !== undefined && { ttl: onWire }) } : undefined;
  const wanted = wantedMarkers(input, caching, scoped, selected, control !== undefined);
  const kept = allotMarkers(Math.min(keys.maxBreakpoints, API_MAX_BREAKPOINTS), wanted);
  const system = keepSystemMarkers(scoped, kept.system);
  const placement = trimPlacement(selected, kept, wanted);
  const messages = transcriptMessages(input.entries, placement, control, keys.whitespaceUnstampable);
  const requiredBetas = caching && (systemTtl.ttl === "1h" || messagesTtl === "1h") ? [oneHourBeta] : [];
  return { system, messages, systemTtl, messagesTtl, requiredBetas, caching };
}

export { ONE_HOUR_BETA, planRequest };
export type { PlanRequestInput, PlannedRequest };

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
