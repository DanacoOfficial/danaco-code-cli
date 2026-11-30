// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: request-context (sektor cache Danaco Code).
// Odpowiedzialność: moduł buduje kontekst żądania buforowania sesji: nakłada plan bufora z czasem
//   życia wyznaczonym z danych sesji, dołącza wariant usuwania wpisu bufora po zakończeniu oraz
//   utrwala podjętą decyzję zdarzeniem dziennika.
// Zależności: typ dziennika dopisującego z sektora rdzenia, typy strumienia wiadomości i parametrów
//   żądania z sektora usługi modelu oraz funkcje i typy modułów usuwania wpisu bufora, zaczepu
//   żądania, polityki czasu życia, podziału konfiguracji systemowej, źródła czasu życia i planisty.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { AppendOnlyJournal } from "../core/journal.ts";
import type { MessageStreamResult } from "../sdk/messages.ts";
import type { MessageCreateParams } from "../sdk/types.ts";
import { EvictOnComplete, sendWithEvict } from "./evict.ts";
import type { OpenStream } from "./evict.ts";
import { applyRequestPlan } from "./request-hook.ts";
import type { RequestHookOptions } from "./request-hook.ts";
import { resolveMessagesTtl } from "./ttl-policy.ts";
import { wireTtl } from "./system-blocks.ts";
import type { TtlContext } from "./ttl-policy.ts";
import { createTtlSource, isSubagent } from "./ttl-source.ts";
import type { TtlSourceOptions } from "./ttl-source.ts";
import type { PlannedRequest } from "./planner.ts";

/**
 * Dostęp do dziennika sesji. Pole `journal` udostępnia dziennik dopisujący, a `sessionId`
 * identyfikator bieżącej sesji.
 */
interface JournalPort {
  journal: AppendOnlyJournal;
  sessionId: string;
}

/**
 * Parametry utworzenia kontekstu żądania buforowania. Rozszerzają parametry źródła czasu życia
 * o znacznik wznowienia sesji, dostęp do dziennika oraz opcjonalny selektor znaczników.
 */
interface CacheRequestOptions extends TtlSourceOptions {
  resumed: boolean;
  journal(): JournalPort;
  selectMarkers?: RequestHookOptions["selectMarkers"];
}

/** Wskazówka Code CLI: źródło zapytania, pominięcie zapisu przy kompaktacji oraz stan degradacji sesji. */
type PrepareHint = Pick<RequestHookOptions, "querySource" | "skipCacheWrite" | "canMarkApiSystem" | "scopeRefused">;

/**
 * Kontekst żądania buforowania. Metoda `prepare` nakłada plan bufora na parametry żądania, a metoda
 * `send` wysyła żądanie z obsługą wariantu usuwania wpisu bufora.
 */
interface CacheRequestContext {
  prepare(params: MessageCreateParams, hint?: PrepareHint): MessageCreateParams;
  send(params: MessageCreateParams, open: OpenStream): MessageStreamResult;
}

/**
 * Rozpoznaje, czy wariant usuwania wpisu bufora ma zastosowanie. Wariant obejmuje podagenta
 * uruchomionego od początku, z wyłączeniem sesji wznowionej.
 *
 * @param options Parametry utworzenia kontekstu żądania buforowania.
 * @returns Wartość prawda, gdy wariant usuwania wpisu bufora jest włączony dla danego żądania.
 */
function evictEnabled(options: CacheRequestOptions): boolean {
  return options.keys.subagentEvict && isSubagent(options.env) && !options.resumed;
}

/**
 * Buduje ładunek zdarzenia dziennika opisujący podjętą decyzję o buforowaniu.
 *
 * @param ttl Kontekst decyzji o czasie życia.
 * @param plan Zaplanowane żądanie.
 * @param params Parametry żądania po nałożeniu planu.
 * @returns Ładunek zdarzenia dziennika z informacjami o czasie życia, koncie oraz betach.
 */
function plannedPayload(ttl: TtlContext, plan: PlannedRequest, params: MessageCreateParams): Record<string, unknown> {
  return {
    querySource: ttl.querySource,
    systemTtl: plan.systemTtl.ttl,
    messagesTtl: plan.messagesTtl ?? null,
    reason: plan.systemTtl.reason,
    subscriber: ttl.subscriber,
    usingOverage: ttl.usingOverage,
    betas: params.betas ?? [],
    evictOnComplete: params.cache_control?.evict_on_complete === true,
  };
}

/**
 * Tworzy kontekst żądania buforowania na podstawie parametrów sesji.
 *
 * @param options Parametry utworzenia kontekstu żądania buforowania.
 * @returns Kontekst żądania buforowania z metodami przygotowania oraz wysłania żądania.
 */
function createCacheRequestContext(options: CacheRequestOptions): CacheRequestContext {
  const source = createTtlSource(options);
  const evict = new EvictOnComplete(evictEnabled(options));
  const record = (payload: Record<string, unknown>): void => {
    const { journal, sessionId } = options.journal();
    const now = Date.now();
    journal.append({ seq: journal.lastSeq + 1, logicalTs: now, wallTs: now, sessionId, type: "cache.planned", actor: "system", payload });
  };
  return {
    prepare: (params, hint = {}) => {
      const querySource = hint.querySource ?? source.querySource;
      const ttl: TtlContext = { ...source.context(params.model), querySource };
      const caching = ttl.cachingDisabledForModel !== true && !source.keys.simulateProxy;
      const hookOptions: RequestHookOptions & { requestLevelMarker: boolean } = {
        ...hint,
        querySource,
        ttl,
        requestLevelMarker: evict.active && caching,
        ...(options.selectMarkers !== undefined ? { selectMarkers: options.selectMarkers } : {}),
      };
      const { params: planned, plan } = applyRequestPlan(params, source.keys, hookOptions);
      const next = evict.apply(planned, wireTtl(resolveMessagesTtl(source.keys, plan.systemTtl.ttl, true)), caching);
      record(plannedPayload(ttl, plan, next));
      return next;
    },
    send: (params, open) => sendWithEvict(evict, params, open),
  };
}

export { createCacheRequestContext };
export type { CacheRequestContext, CacheRequestOptions, JournalPort, PrepareHint };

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
