// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: request-journal (sektor core Danaco Code).
// Odpowiedzialność: moduł implementuje magazyn stanu dziennika żądań wątku głównego. Śledzi
//   numerację promptów, identyfikatory ostatniego żądania i odpowiedzi, czas życia prefiksu
//   pamięci podręcznej wraz z odnowieniami, ziarno wznowienia sesji oraz stan po kompaktacji.
// Zależności: konstruktory wyniku `err` i `ok` z sektora współdzielonego, typ `CoreConfig`, typ
//   `EnvelopedEvent`, typy magazynu z modułu `store` oraz wartości `HEALTH_OK` i `violations`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";
import type { ContentBlob, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { HEALTH_OK, violations } from "./store.ts";

/**
 * Zapytanie o prefiks pamięci podręcznej. Pole `ttlMs` zawiera czas życia prefiksu, pole `model`
 * identyfikator modelu, pole `requestAt` znacznik czasu żądania, a pole `askedAt` znacznik czasu
 * zapytania o prefiks.
 */
interface CacheAsk {
  readonly ttlMs: number;
  readonly model: string;
  readonly requestAt: number;
  readonly askedAt: number;
}

/**
 * Ziarno wznowienia sesji przenoszące stan prefiksu pamięci podręcznej między sesjami. Pole
 * `sessionId` identyfikuje sesję, pole `ttlMs` czas życia prefiksu, pole `requestAt` znacznik czasu
 * żądania, pole `contextTokens` liczbę tokenów kontekstu, a opcjonalne pole `ask` zapytanie o
 * prefiks bez znaczników czasu.
 */
interface ResumeSeed {
  readonly sessionId: string;
  readonly ttlMs: number | null;
  readonly requestAt: number | null;
  readonly contextTokens: number | null;
  readonly ask?: Omit<CacheAsk, "requestAt" | "askedAt">;
}

/**
 * Stan magazynu dziennika żądań wątku głównego. Obejmuje identyfikator oraz indeks bieżącego
 * promptu, ostatni prompt osoby, ostatni anulowany komunikat, identyfikatory ostatniego żądania i
 * odpowiedzi, licznik zwolnień łańcucha głównego, parametry prefiksu pamięci podręcznej wraz z
 * odnowieniami, ziarno wznowienia, znacznik zakończenia wywołania interfejsu oraz stan oczekiwania
 * po kompaktacji.
 */
interface RequestJournalState {
  readonly promptId: string | null;
  readonly promptIndex: number;
  readonly lastPersonPrompt: string | null;
  readonly lastCancelledMessageId: string | null;
  readonly lastMainRequestId: string | undefined;
  readonly lastMainResponseId: string | undefined;
  readonly mainChainReleaseCount: number;
  readonly lastMainThreadCacheTtlMs: number | null;
  readonly lastMainThreadRequestAt: number | null;
  readonly lastLiveMainThreadRequestAt: number | null;
  readonly lastAsk: CacheAsk | null;
  readonly lastRenewal: { requestAt: number; at: number } | null;
  readonly mainThreadRequestedInProcess: boolean;
  readonly lastMainThreadContextTokens: number | null;
  readonly stagedResumeSeed: ResumeSeed | null;
  readonly lastApiCompletionAt: number | null;
  readonly pendingPostCompaction: boolean;
}

/**
 * Suma typów zdarzeń magazynu dziennika żądań wątku głównego obejmująca rozpoczęcie promptu,
 * zmianę numeracji, wysłanie i zastąpienie żądania głównego, dostosowanie oraz odnowienie prefiksu
 * pamięci podręcznej, zarejestrowanie ziarna wznowienia, zakończenie wywołania interfejsu oraz
 * zdarzenia związane z kompaktacją i resetem.
 */
type RequestJournalEvent =
  | (StoreEvent<{ promptId: string | null }> & { type: "request.prompt.started" })
  | (StoreEvent<{ index: number }> & { type: "request.prompt.index" })
  | (StoreEvent<{ text: string | null }> & { type: "request.person_prompt" })
  | (StoreEvent<{ messageId: string | null }> & { type: "request.cancelled" })
  | (StoreEvent<{ requestId: string | undefined; responseId: string | undefined }> & { type: "request.main.replaced" })
  | (StoreEvent<{ ttlMs: number; model: string; keepAskedAt: boolean }> & { type: "request.main.sent" })
  | (StoreEvent<{ ttlMs: number }> & { type: "request.main.ttl_adjusted" })
  | (StoreEvent<{ at: number }> & { type: "request.main.cache_renewed" })
  | (StoreEvent<{ contextTokens: number | null }> & { type: "request.main.context_tokens" })
  | (StoreEvent<null> & { type: "request.main.turn_started" })
  | (StoreEvent<{ seed: ResumeSeed }> & { type: "request.resume.staged" })
  | (StoreEvent<{ seed: ResumeSeed }> & { type: "request.resume.applied" })
  | (StoreEvent<{ sessionId: string | undefined }> & { type: "request.main.cleared" })
  | (StoreEvent<{ at: number | null }> & { type: "request.api.completed" })
  | (StoreEvent<{ contextTokens: number | null; keepsCachedPrefix: boolean }> & { type: "request.compaction.pending" })
  | (StoreEvent<null> & { type: "request.compaction.consumed" })
  | (StoreEvent<null> & { type: "request.reset" });

/**
 * Suma typów komend magazynu dziennika żądań wątku głównego stanowiąca postać wejściową zdarzeń
 * przed przetworzeniem przez metodę `apply`.
 */
type RequestJournalCommand =
  | (StoreCommand<{ promptId: string | null }> & { type: "request.startPrompt" })
  | (StoreCommand<null> & { type: "request.incrementPromptIndex" })
  | (StoreCommand<{ index: number }> & { type: "request.setPromptIndex" })
  | (StoreCommand<{ text: string | null }> & { type: "request.setPersonPrompt" })
  | (StoreCommand<{ messageId: string | null }> & { type: "request.setCancelled" })
  | (StoreCommand<{ requestId: string | undefined; responseId?: string | undefined }> & { type: "request.replaceMain" })
  | (StoreCommand<{ ttlMs: number; model: string; keepAskedAt?: boolean }> & { type: "request.recordMainSent" })
  | (StoreCommand<{ ttlMs: number }> & { type: "request.adjustTtl" })
  | (StoreCommand<{ at: number }> & { type: "request.recordCacheRenewal" })
  | (StoreCommand<{ contextTokens: number | null }> & { type: "request.setContextTokens" })
  | (StoreCommand<null> & { type: "request.markTurnStarted" })
  | (StoreCommand<{ seed: ResumeSeed; currentSessionId: string }> & { type: "request.seedResume" })
  | (StoreCommand<{ sessionId?: string | undefined }> & { type: "request.clearMain" })
  | (StoreCommand<{ at: number | null }> & { type: "request.recordApiCompletion" })
  | (StoreCommand<{ contextTokens: number | null; keepsCachedPrefix?: boolean }> & { type: "request.markPostCompaction" })
  | (StoreCommand<null> & { type: "request.consumePostCompaction" })
  | (StoreCommand<null> & { type: "request.reset" });

/**
 * Model widoku magazynu dziennika żądań wątku głównego. Udostępnia indeks promptu, identyfikator
 * ostatniego żądania, licznik zwolnień łańcucha, czas życia i czas ciepła prefiksu pamięci
 * podręcznej, liczbę tokenów kontekstu, stan oczekiwania po kompaktacji oraz znacznik wywołania w toku.
 */
interface RequestJournalView extends ViewModel {
  readonly kind: "request-journal";
  readonly promptIndex: number;
  readonly lastMainRequestId: string | undefined;
  readonly mainChainReleaseCount: number;
  readonly cacheTtlMs: number | null;
  readonly cacheWarmUntil: number | null;
  readonly contextTokens: number | null;
  readonly pendingPostCompaction: boolean;
  readonly inProcess: boolean;
}

/** Początkowy stan magazynu dziennika żądań wątku głównego, używany przy inicjalizacji oraz resecie. */
const INITIAL: RequestJournalState = {
  promptId: null,
  promptIndex: 0,
  lastPersonPrompt: null,
  lastCancelledMessageId: null,
  lastMainRequestId: undefined,
  lastMainResponseId: undefined,
  mainChainReleaseCount: 0,
  lastMainThreadCacheTtlMs: null,
  lastMainThreadRequestAt: null,
  lastLiveMainThreadRequestAt: null,
  lastAsk: null,
  lastRenewal: null,
  mainThreadRequestedInProcess: false,
  lastMainThreadContextTokens: null,
  stagedResumeSeed: null,
  lastApiCompletionAt: null,
  pendingPostCompaction: false,
};

/**
 * Odtwarza zapytanie o prefiks pamięci podręcznej z ziarna wznowienia.
 *
 * Zapytanie jest odtwarzane wyłącznie wtedy, gdy ziarno zawiera zapytanie oraz znacznik czasu
 * żądania nie późniejszy niż chwila bieżąca.
 *
 * @param seed Ziarno wznowienia albo wartość `null`.
 * @param now Bieżący znacznik czasu.
 * @returns Odtworzone zapytanie o prefiks albo wartość `null`, gdy odtworzenie nie jest możliwe.
 */
function askFromSeed(seed: ResumeSeed | null, now: number): CacheAsk | null {
  if (seed === null || seed.ask === undefined || seed.requestAt === null || seed.requestAt > now) return null;
  return { ...seed.ask, requestAt: seed.requestAt, askedAt: seed.requestAt };
}

/**
 * Ocenia, czy zapytanie o prefiks pamięci podręcznej jest nadal aktualne dla zadanych parametrów.
 *
 * @param state Stan magazynu dziennika żądań.
 * @param ttlMs Oczekiwany czas życia prefiksu.
 * @param model Oczekiwany identyfikator modelu.
 * @param now Bieżący znacznik czasu.
 * @returns Wartość prawdziwa, gdy ostatnie zapytanie dotyczy bieżącego żądania, zgadza się co do
 *   czasu życia i modelu oraz nie wygasło.
 */
function isAskLive(state: RequestJournalState, ttlMs: number, model: string, now: number): boolean {
  const ask = state.lastAsk;
  return ask !== null && ask.requestAt === state.lastMainThreadRequestAt && ask.ttlMs === ttlMs && ask.model === model && now - ask.askedAt < ttlMs;
}

/**
 * Zwraca znacznik czasu odnowienia prefiksu pamięci podręcznej dla bieżącego żądania.
 *
 * @param state Stan magazynu dziennika żądań.
 * @returns Znacznik czasu odnowienia albo wartość `null`, gdy odnowienie nie dotyczy bieżącego żądania.
 */
function renewedAt(state: RequestJournalState): number | null {
  const renewal = state.lastRenewal;
  return renewal !== null && renewal.requestAt === state.lastMainThreadRequestAt ? renewal.at : null;
}

/**
 * Wyznacza znacznik czasu, do którego prefiks pamięci podręcznej pozostaje ciepły.
 *
 * @param state Stan magazynu dziennika żądań.
 * @returns Znacznik czasu wygaśnięcia ciepła prefiksu albo wartość `null`, gdy brak aktywnego
 *   żądania albo czasu życia prefiksu.
 */
function cacheWarmUntil(state: RequestJournalState): number | null {
  if (state.lastMainThreadRequestAt === null || state.lastMainThreadCacheTtlMs === null) return null;
  return Math.max(state.lastMainThreadRequestAt, renewedAt(state) ?? 0) + state.lastMainThreadCacheTtlMs;
}

/**
 * Magazyn stanu dziennika żądań wątku głównego implementujący kontrakt `StateStore`.
 *
 * Metoda `reduce` stosuje zdarzenia żądań do stanu, metoda `apply` przekształca komendy na
 * zdarzenia albo zwraca błąd przy niepoprawnych danych, metoda `selectView` buduje model widoku,
 * metody `snapshot` i `restore` utrwalają oraz odtwarzają stan, a metody `invariants` i
 * `healthProbe` zgłaszają odpowiednio naruszenia niezmienników oraz stan zdrowia magazynu.
 */
const requestJournalStore: StateStore<RequestJournalState, RequestJournalEvent, RequestJournalCommand, RequestJournalView> = {
  id: "request-journal",
  schemaVersion: 1,

  init(): RequestJournalState {
    return INITIAL;
  },

  reduce(state: RequestJournalState, event: EnvelopedEvent): RequestJournalState {
    switch (event.type) {
      case "request.prompt.started":
        return { ...state, promptId: (event.payload as { promptId: string | null }).promptId };
      case "request.prompt.index":
        return { ...state, promptIndex: (event.payload as { index: number }).index };
      case "request.person_prompt":
        return { ...state, lastPersonPrompt: (event.payload as { text: string | null }).text };
      case "request.cancelled":
        return { ...state, lastCancelledMessageId: (event.payload as { messageId: string | null }).messageId };
      case "request.main.replaced": {
        const payload = event.payload as { requestId: string | undefined; responseId: string | undefined };
        return {
          ...state,
          lastMainRequestId: payload.requestId,
          lastMainResponseId: payload.responseId,
          mainChainReleaseCount: payload.requestId === undefined ? state.mainChainReleaseCount + 1 : state.mainChainReleaseCount,
        };
      }
      case "request.main.sent": {
        const payload = event.payload as { ttlMs: number; model: string; keepAskedAt: boolean };
        const askedAt = payload.keepAskedAt ? (state.lastAsk?.askedAt ?? event.wallTs) : event.wallTs;
        return {
          ...state,
          lastMainThreadCacheTtlMs: payload.ttlMs,
          lastMainThreadRequestAt: event.wallTs,
          lastLiveMainThreadRequestAt: event.wallTs,
          lastAsk: { ttlMs: payload.ttlMs, model: payload.model, requestAt: event.wallTs, askedAt },
          mainThreadRequestedInProcess: true,
        };
      }
      case "request.main.ttl_adjusted":
        return { ...state, lastMainThreadCacheTtlMs: (event.payload as { ttlMs: number }).ttlMs };
      case "request.main.cache_renewed": {
        if (state.lastMainThreadRequestAt === null) return state;
        const at = (event.payload as { at: number }).at;
        return { ...state, lastRenewal: { requestAt: state.lastMainThreadRequestAt, at: Math.max(at, renewedAt(state) ?? Number.NEGATIVE_INFINITY) } };
      }
      case "request.main.context_tokens":
        return { ...state, lastMainThreadContextTokens: (event.payload as { contextTokens: number | null }).contextTokens };
      case "request.main.turn_started":
        return { ...state, mainThreadRequestedInProcess: true };
      case "request.resume.staged":
        return { ...state, stagedResumeSeed: (event.payload as { seed: ResumeSeed }).seed };
      case "request.resume.applied": {
        const seed = (event.payload as { seed: ResumeSeed }).seed;
        return {
          ...state,
          stagedResumeSeed: null,
          lastMainThreadCacheTtlMs: seed.ttlMs,
          lastMainThreadRequestAt: seed.requestAt,
          lastAsk: askFromSeed(seed, event.wallTs),
          lastMainThreadContextTokens: seed.contextTokens,
        };
      }
      case "request.main.cleared": {
        const sessionId = (event.payload as { sessionId: string | undefined }).sessionId;
        const seed = sessionId !== undefined && state.stagedResumeSeed?.sessionId === sessionId ? state.stagedResumeSeed : null;
        return {
          ...state,
          stagedResumeSeed: null,
          lastMainThreadCacheTtlMs: seed?.ttlMs ?? null,
          lastMainThreadRequestAt: seed?.requestAt ?? null,
          lastAsk: askFromSeed(seed, event.wallTs),
          lastMainThreadContextTokens: seed?.contextTokens ?? null,
          lastLiveMainThreadRequestAt: null,
          mainThreadRequestedInProcess: false,
        };
      }
      case "request.api.completed":
        return { ...state, lastApiCompletionAt: (event.payload as { at: number | null }).at };
      case "request.compaction.pending": {
        const payload = event.payload as { contextTokens: number | null; keepsCachedPrefix: boolean };
        const cleared = payload.keepsCachedPrefix ? {} : { lastMainThreadRequestAt: null, lastMainThreadCacheTtlMs: null };
        return { ...state, ...cleared, pendingPostCompaction: true, lastMainThreadContextTokens: payload.contextTokens };
      }
      case "request.compaction.consumed":
        return { ...state, pendingPostCompaction: false };
      case "request.reset":
        return { ...INITIAL, mainChainReleaseCount: state.mainChainReleaseCount + 1 };
      default:
        return state;
    }
  },

  apply(state: RequestJournalState, command: RequestJournalCommand): Result<readonly RequestJournalEvent[], Error> {
    switch (command.type) {
      case "request.startPrompt":
        return ok([{ type: "request.prompt.started", payload: { promptId: command.payload.promptId } }]);
      case "request.incrementPromptIndex":
        return ok([{ type: "request.prompt.index", payload: { index: state.promptIndex + 1 } }]);
      case "request.setPromptIndex":
        if (!Number.isInteger(command.payload.index) || command.payload.index < 0) return err(new Error("prompt index must be a non-negative integer"));
        return ok([{ type: "request.prompt.index", payload: { index: command.payload.index } }]);
      case "request.setPersonPrompt":
        return ok([{ type: "request.person_prompt", payload: { text: command.payload.text } }]);
      case "request.setCancelled":
        return ok([{ type: "request.cancelled", payload: { messageId: command.payload.messageId } }]);
      case "request.replaceMain":
        return ok([{ type: "request.main.replaced", payload: { requestId: command.payload.requestId, responseId: command.payload.responseId } }]);
      case "request.recordMainSent":
        if (!(command.payload.ttlMs > 0)) return err(new Error("ttlMs must be positive"));
        if (command.payload.model === "") return err(new Error("model must not be empty"));
        return ok([{ type: "request.main.sent", payload: { ttlMs: command.payload.ttlMs, model: command.payload.model, keepAskedAt: command.payload.keepAskedAt ?? false } }]);
      case "request.adjustTtl":
        if (!(command.payload.ttlMs > 0)) return err(new Error("ttlMs must be positive"));
        return ok([{ type: "request.main.ttl_adjusted", payload: { ttlMs: command.payload.ttlMs } }]);
      case "request.recordCacheRenewal":
        if (state.lastMainThreadRequestAt === null) return err(new Error("no main thread request to renew"));
        return ok([{ type: "request.main.cache_renewed", payload: { at: command.payload.at } }]);
      case "request.setContextTokens":
        if (command.payload.contextTokens !== null && command.payload.contextTokens < 0) return err(new Error("contextTokens must be >= 0 or null"));
        return ok([{ type: "request.main.context_tokens", payload: { contextTokens: command.payload.contextTokens } }]);
      case "request.markTurnStarted":
        return ok([{ type: "request.main.turn_started", payload: null }]);
      case "request.seedResume":
        return ok([
          command.payload.seed.sessionId === command.payload.currentSessionId
            ? { type: "request.resume.applied", payload: { seed: command.payload.seed } }
            : { type: "request.resume.staged", payload: { seed: command.payload.seed } },
        ]);
      case "request.clearMain":
        return ok([{ type: "request.main.cleared", payload: { sessionId: command.payload.sessionId } }]);
      case "request.recordApiCompletion":
        return ok([{ type: "request.api.completed", payload: { at: command.payload.at } }]);
      case "request.markPostCompaction":
        return ok([{ type: "request.compaction.pending", payload: { contextTokens: command.payload.contextTokens, keepsCachedPrefix: command.payload.keepsCachedPrefix ?? false } }]);
      case "request.consumePostCompaction":
        return ok([{ type: "request.compaction.consumed", payload: null }]);
      case "request.reset":
        return ok([{ type: "request.reset", payload: null }]);
    }
  },

  selectView(state: RequestJournalState, _config: CoreConfig, seq: number): RequestJournalView {
    return {
      kind: "request-journal",
      title: "Main thread requests",
      updatedSeq: seq,
      promptIndex: state.promptIndex,
      lastMainRequestId: state.lastMainRequestId,
      mainChainReleaseCount: state.mainChainReleaseCount,
      cacheTtlMs: state.lastMainThreadCacheTtlMs,
      cacheWarmUntil: cacheWarmUntil(state),
      contextTokens: state.lastMainThreadContextTokens,
      pendingPostCompaction: state.pendingPostCompaction,
      inProcess: state.mainThreadRequestedInProcess,
    };
  },

  snapshot(state: RequestJournalState): ContentBlob {
    return { schemaVersion: 1, data: state };
  },

  restore(blob: ContentBlob): RequestJournalState {
    return blob.data as RequestJournalState;
  },

  invariants(state: RequestJournalState) {
    const list: string[] = [];
    if (state.promptIndex < 0) list.push("promptIndex below zero");
    if (state.lastMainThreadCacheTtlMs !== null && state.lastMainThreadCacheTtlMs <= 0) list.push("cache ttl must be positive");
    if (state.lastAsk !== null && state.lastAsk.askedAt > state.lastAsk.requestAt) list.push("askedAt after requestAt");
    return violations(list);
  },

  healthProbe() {
    return HEALTH_OK;
  },
};

export { requestJournalStore, isAskLive, renewedAt, cacheWarmUntil };
export type { CacheAsk, ResumeSeed, RequestJournalState, RequestJournalEvent, RequestJournalCommand, RequestJournalView };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
