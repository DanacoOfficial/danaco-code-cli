// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: presence (sektor core Danaco Code).
// Odpowiedzialność: moduł implementuje magazyn stanu obecności operatora. Śledzi czas ostatniej
//   interakcji oraz zatwierdzenia, fokus terminala, aktywność przewijania oraz stan pętli głównej,
//   udostępniając komendy, zdarzenia, model widoku oraz funkcje pomocnicze oceny aktywności.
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
 * Czas w ms, po którym przewijanie uznaje się za zakończone, jeśli nie przyszły kolejne
 * zdarzenia.
 */
const DEFAULT_SCROLL_IDLE_MS = 150;

/**
 * Czas w ms bez interakcji, po którym operator jest uznawany za nieobecnego przy nieznanym fokusie.
 */
const DEFAULT_IDLE_THRESHOLD_MS = 60000;

/**
 * Stan pętli głównej sesji: `idle` bezczynność, `running` praca w toku, `busy` przetwarzanie
 * blokujące dalsze interakcje.
 */
type LoopStatus = "idle" | "running" | "busy";

/** Znacznik `dirty` oznacza interakcję czekającą na zatwierdzenie przez `flush`. */
interface PresenceState {
  readonly lastInteractionAt: number;
  readonly dirty: boolean;
  readonly lastSubmitAt: number;
  readonly personWroteAt: number;
  readonly terminalFocus: boolean | undefined;
  readonly scrollActiveAt: number | null;
  readonly loopStatus: LoopStatus;
  readonly interactionEpoch: number;
}

/**
 * Suma typów zdarzeń magazynu obecności. Poszczególne warianty odwzorowują zarejestrowanie
 * interakcji, zatwierdzenie oczekującej interakcji, zgłoszenie wysłania, zapis interakcji osoby,
 * zmianę fokusu terminala, rozpoczęcie i zakończenie przewijania, zmianę stanu pętli oraz reset.
 */
type PresenceEvent =
  | (StoreEvent<{ immediate: boolean }> & { type: "presence.interaction.recorded" })
  | (StoreEvent<null> & { type: "presence.flushed" })
  | (StoreEvent<null> & { type: "presence.submitted" })
  | (StoreEvent<{ monotonicAt: number }> & { type: "presence.person_wrote" })
  | (StoreEvent<{ focused: boolean | undefined }> & { type: "presence.focus.changed" })
  | (StoreEvent<null> & { type: "presence.scroll.active" })
  | (StoreEvent<null> & { type: "presence.scroll.settled" })
  | (StoreEvent<{ status: LoopStatus }> & { type: "presence.loop.status" })
  | (StoreEvent<null> & { type: "presence.reset" });

/**
 * Suma typów komend magazynu obecności. Poszczególne warianty odpowiadają zdarzeniom magazynu i
 * stanowią ich postać wejściową przed przetworzeniem przez metodę `apply`.
 */
type PresenceCommand =
  | (StoreCommand<{ immediate: boolean }> & { type: "presence.interaction" })
  | (StoreCommand<null> & { type: "presence.flush" })
  | (StoreCommand<null> & { type: "presence.submit" })
  | (StoreCommand<{ monotonicAt: number }> & { type: "presence.personWrote" })
  | (StoreCommand<{ focused: boolean | undefined }> & { type: "presence.focus" })
  | (StoreCommand<null> & { type: "presence.scroll" })
  | (StoreCommand<null> & { type: "presence.scrollSettled" })
  | (StoreCommand<{ status: LoopStatus }> & { type: "presence.loopStatus" })
  | (StoreCommand<null> & { type: "presence.reset" });

/**
 * Model widoku magazynu obecności. Udostępnia czas ostatniej interakcji i wysłania, fokus
 * terminala, informację o trwającym przewijaniu, stan pętli głównej wraz z oznaczeniem jej
 * zajętości oraz znacznik oczekującej interakcji.
 */
interface PresenceView extends ViewModel {
  readonly kind: "presence";
  readonly lastInteractionAt: number;
  readonly lastSubmitAt: number;
  readonly terminalFocus: boolean | undefined;
  readonly scrollDraining: boolean;
  readonly loopStatus: LoopStatus;
  readonly loopBusy: boolean;
  readonly dirty: boolean;
}

/**
 * Ocenia, czy przewijanie jest nadal aktywne.
 *
 * @param state Stan magazynu obecności.
 * @param now Bieżący znacznik czasu.
 * @param scrollIdleMs Czas bezczynności w milisekundach, po którym przewijanie uznaje się za
 *   zakończone.
 * @returns Wartość prawdziwa, gdy od ostatniego zdarzenia przewijania upłynął czas krótszy od
 *   progu bezczynności.
 */
function isScrollDraining(state: PresenceState, now: number, scrollIdleMs = DEFAULT_SCROLL_IDLE_MS): boolean {
  return state.scrollActiveAt !== null && now - state.scrollActiveAt < scrollIdleMs;
}

/**
 * Ocenia, czy operator jest aktywny. Fokus terminala rozstrzyga, gdy jest znany; w przeciwnym
 * razie decyduje czas od ostatniej interakcji względem progu bezczynności.
 *
 * @param state Stan magazynu obecności.
 * @param now Bieżący znacznik czasu.
 * @param idleThresholdMs Próg bezczynności w milisekundach stosowany przy nieznanym fokusie.
 * @returns Wartość prawdziwa, gdy operator jest uznawany za aktywnego.
 */
function isPersonActive(state: PresenceState, now: number, idleThresholdMs = DEFAULT_IDLE_THRESHOLD_MS): boolean {
  if (state.terminalFocus !== undefined) return state.terminalFocus;
  return now - state.lastInteractionAt < idleThresholdMs;
}

/**
 * Tworzy początkowy stan magazynu obecności.
 *
 * @param now Znacznik czasu przyjmowany jako czas ostatniej interakcji w stanie początkowym.
 * @returns Początkowy stan magazynu obecności.
 */
function initialPresence(now: number): PresenceState {
  return {
    lastInteractionAt: now,
    dirty: false,
    lastSubmitAt: 0,
    personWroteAt: Number.NEGATIVE_INFINITY,
    terminalFocus: undefined,
    scrollActiveAt: null,
    loopStatus: "idle",
    interactionEpoch: 0,
  };
}

/** Dopuszczalne wartości stanu pętli głównej wykorzystywane przy weryfikacji komend i niezmienników. */
const LOOP_STATUSES: readonly LoopStatus[] = ["idle", "running", "busy"];

/**
 * Magazyn stanu obecności operatora implementujący kontrakt `StateStore`.
 *
 * Metoda `reduce` stosuje zdarzenia obecności do stanu, metoda `apply` przekształca komendy na
 * zdarzenia albo zwraca błąd przy niepoprawnych danych, metoda `selectView` buduje model widoku,
 * metody `snapshot` i `restore` utrwalają oraz odtwarzają stan, a metody `invariants` i
 * `healthProbe` zgłaszają odpowiednio naruszenia niezmienników oraz stan zdrowia magazynu.
 */
const presenceStore: StateStore<PresenceState, PresenceEvent, PresenceCommand, PresenceView> = {
  id: "presence",
  schemaVersion: 1,

  init(): PresenceState {
    return initialPresence(0);
  },

  reduce(state: PresenceState, event: EnvelopedEvent): PresenceState {
    switch (event.type) {
      case "presence.interaction.recorded": {
        const immediate = (event.payload as { immediate: boolean }).immediate;
        if (!immediate) return { ...state, dirty: true };
        return { ...state, lastInteractionAt: event.wallTs, dirty: false, interactionEpoch: state.interactionEpoch + 1 };
      }
      case "presence.flushed":
        return state.dirty ? { ...state, lastInteractionAt: event.wallTs, dirty: false, interactionEpoch: state.interactionEpoch + 1 } : state;
      case "presence.submitted":
        return { ...state, lastSubmitAt: event.wallTs };
      case "presence.person_wrote":
        return { ...state, personWroteAt: (event.payload as { monotonicAt: number }).monotonicAt };
      case "presence.focus.changed":
        return { ...state, terminalFocus: (event.payload as { focused: boolean | undefined }).focused };
      case "presence.scroll.active":
        return { ...state, scrollActiveAt: event.wallTs };
      case "presence.scroll.settled":
        return { ...state, scrollActiveAt: null };
      case "presence.loop.status":
        return { ...state, loopStatus: (event.payload as { status: LoopStatus }).status };
      case "presence.reset":
        return { ...initialPresence(event.wallTs), loopStatus: state.loopStatus, interactionEpoch: state.interactionEpoch };
      default:
        return state;
    }
  },

  apply(_state: PresenceState, command: PresenceCommand): Result<readonly PresenceEvent[], Error> {
    switch (command.type) {
      case "presence.interaction":
        return ok([{ type: "presence.interaction.recorded", payload: { immediate: command.payload.immediate } }]);
      case "presence.flush":
        return ok([{ type: "presence.flushed", payload: null }]);
      case "presence.submit":
        return ok([{ type: "presence.submitted", payload: null }]);
      case "presence.personWrote":
        if (!Number.isFinite(command.payload.monotonicAt)) return err(new Error("monotonicAt must be a finite number"));
        return ok([{ type: "presence.person_wrote", payload: { monotonicAt: command.payload.monotonicAt } }]);
      case "presence.focus":
        return ok([{ type: "presence.focus.changed", payload: { focused: command.payload.focused } }]);
      case "presence.scroll":
        return ok([{ type: "presence.scroll.active", payload: null }]);
      case "presence.scrollSettled":
        return ok([{ type: "presence.scroll.settled", payload: null }]);
      case "presence.loopStatus":
        if (!LOOP_STATUSES.includes(command.payload.status)) return err(new Error("loop status must be idle, running or busy"));
        return ok([{ type: "presence.loop.status", payload: { status: command.payload.status } }]);
      case "presence.reset":
        return ok([{ type: "presence.reset", payload: null }]);
    }
  },

  selectView(state: PresenceState, _config: CoreConfig, seq: number): PresenceView {
    return {
      kind: "presence",
      title: "Operator presence",
      updatedSeq: seq,
      lastInteractionAt: state.lastInteractionAt,
      lastSubmitAt: state.lastSubmitAt,
      terminalFocus: state.terminalFocus,
      scrollDraining: state.scrollActiveAt !== null,
      loopStatus: state.loopStatus,
      loopBusy: state.loopStatus !== "idle",
      dirty: state.dirty,
    };
  },

  snapshot(state: PresenceState): ContentBlob {
    return { schemaVersion: 1, data: state };
  },

  restore(blob: ContentBlob): PresenceState {
    return blob.data as PresenceState;
  },

  invariants(state: PresenceState) {
    const list: string[] = [];
    if (state.lastSubmitAt < 0) list.push("lastSubmitAt below zero");
    if (!LOOP_STATUSES.includes(state.loopStatus)) list.push("unknown loop status");
    return violations(list);
  },

  healthProbe() {
    return HEALTH_OK;
  },
};

export { presenceStore, isScrollDraining, isPersonActive, initialPresence, DEFAULT_SCROLL_IDLE_MS, DEFAULT_IDLE_THRESHOLD_MS };
export type { LoopStatus, PresenceState, PresenceEvent, PresenceCommand, PresenceView };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
