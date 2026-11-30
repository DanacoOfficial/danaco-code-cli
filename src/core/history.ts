// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: history (sektor core Danaco Code).
// Odpowiedzialność: moduł implementuje dwa magazyny stanu. Magazyn tożsamości sesji śledzi
//   identyfikator, rodzica, projekt oraz przejścia między sesjami, a magazyn historii tur śledzi
//   otwieranie i zamykanie tur, przypisywanie żądań, kompaktację, rozgałęzienia oraz cofanie.
// Zależności: konstruktory wyniku `err` i `ok`, generator identyfikatorów `newId` oraz typ `Result`
//   z sektora współdzielonego, typ `CoreConfig`, typ `EnvelopedEvent`, typy magazynu z modułu
//   `store`, wartości `HEALTH_OK` i `violations` oraz klasa błędu `CoreError`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, newId, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";
import type { ContentBlob, HealthReport, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { HEALTH_OK, violations } from "./store.ts";
import { CoreError } from "./errors.ts";

/** Rodzaje przejść między sesjami: wyczyszczenie kontekstu, rozwidlenie, gałąź oraz wznowienie. */
const TRANSITION_KINDS = ["clear", "fork", "branch", "resume"] as const;

/** Rodzaj przejścia między sesjami ograniczony do wartości wymienionych w stałej `TRANSITION_KINDS`. */
type TransitionKind = (typeof TRANSITION_KINDS)[number];

/** Domyślny limit liczby wcześniejszych identyfikatorów sesji zachowywanych po przejściu. */
const DEFAULT_EARLIER_IDS_LIMIT = 8;

/** Przedrostek identyfikatorów sesji nadawanych przez generator identyfikatorów. */
const SESSION_ID_PREFIX = "session-";

/**
 * Katalogi projektu sesji. Pole `originalCwd` zawiera pierwotny katalog roboczy, pole `projectRoot`
 * korzeń projektu, a pole `cwd` bieżący katalog roboczy.
 */
interface Project {
  readonly originalCwd: string;
  readonly projectRoot: string;
  readonly cwd: string;
}

/** Częściowa aktualizacja katalogów projektu; pola nieustawione zachowują wartości dotychczasowe. */
interface ProjectPatch {
  readonly originalCwd?: string;
  readonly projectRoot?: string;
  readonly cwd?: string;
}

/**
 * Zarejestrowane przejście między sesjami. Pole `kind` określa rodzaj przejścia, pola `fromId` oraz
 * `toId` identyfikatory sesji źródłowej i docelowej, a pole `at` znacznik czasu przejścia.
 */
interface Transition {
  readonly kind: TransitionKind;
  readonly fromId: string;
  readonly toId: string;
  readonly at: number;
}

/**
 * Błąd zgłaszany, gdy ustawiono tylko część z trzech katalogów projektu, przez co zestaw katalogów
 * jest niekompletny. Ustala kod maszynowy `ERR_CORE_NO_PROJECT_DIRECTORY`.
 */
class NoProjectDirectoryError extends CoreError {
  constructor() {
    super("ERR_CORE_NO_PROJECT_DIRECTORY", "This session has no working directory.");
    this.name = "NoProjectDirectoryError";
  }
}

/**
 * Łączy dotychczasowe katalogi projektu z częściową aktualizacją.
 *
 * @param previous Dotychczasowe katalogi projektu albo wartość `null`.
 * @param patch Częściowa aktualizacja katalogów projektu.
 * @returns Komplet katalogów projektu; wartość `null`, gdy brak wszystkich trzech wartości.
 * @throws NoProjectDirectoryError, gdy po połączeniu zestaw katalogów jest niekompletny.
 */
function mergeProject(previous: Project | null, patch: ProjectPatch): Project | null {
  const originalCwd = patch.originalCwd ?? previous?.originalCwd;
  const projectRoot = patch.projectRoot ?? previous?.projectRoot;
  const cwd = patch.cwd ?? previous?.cwd;
  if (originalCwd === undefined && projectRoot === undefined && cwd === undefined) return null;
  if (originalCwd === undefined || projectRoot === undefined || cwd === undefined) throw new NoProjectDirectoryError();
  return { originalCwd, projectRoot, cwd };
}

/**
 * Stan magazynu tożsamości sesji. Obejmuje identyfikator sesji, identyfikator rodzica, identyfikator
 * korzenia, rodzaj sesji, katalogi projektu, listę wcześniejszych identyfikatorów oraz przejścia.
 */
interface SessionIdentityState {
  readonly id: string;
  readonly parentId: string | undefined;
  readonly rootId: string;
  readonly kind: "root" | "fork";
  readonly project: Project | null;
  readonly earlierSessionIds: readonly string[];
  readonly transitions: readonly Transition[];
}

/**
 * Suma typów zdarzeń magazynu tożsamości sesji obejmująca zidentyfikowanie sesji, zmianę katalogów
 * projektu oraz przejście między sesjami.
 */
type SessionIdentityEvent =
  | (StoreEvent<{ id: string; parentId: string | undefined }> & { type: "session.identified" })
  | (StoreEvent<{ project: Project | null }> & { type: "session.project.changed" })
  | (StoreEvent<{ kind: TransitionKind; fromId: string; toId: string; earlierIdsLimit: number; setCurrentAsParent: boolean }> & {
      type: "session.transitioned";
    });

/**
 * Suma typów komend magazynu tożsamości sesji stanowiąca postać wejściową zdarzeń przed
 * przetworzeniem przez metodę `apply`.
 */
type SessionIdentityCommand =
  | (StoreCommand<{ id: string; parentId?: string }> & { type: "session.identify" })
  | (StoreCommand<ProjectPatch> & { type: "session.setProject" })
  | (StoreCommand<{ kind: TransitionKind; nextId?: string; earlierIdsLimit?: number; setCurrentAsParent?: boolean }> & {
      type: "session.transition";
    });

/**
 * Model widoku magazynu tożsamości sesji. Udostępnia identyfikatory sesji, rodzica i korzenia,
 * rodzaj sesji, katalogi projektu, listę wcześniejszych identyfikatorów oraz ostatnie przejście.
 */
interface SessionIdentityView extends ViewModel {
  readonly kind: "session";
  readonly id: string;
  readonly parentId: string | undefined;
  readonly rootId: string;
  readonly sessionKind: "root" | "fork";
  readonly project: Project | null;
  readonly earlierSessionIds: readonly string[];
  readonly lastTransition: Transition | undefined;
}

/**
 * Buduje listę identyfikatorów sesji przekazywanych dalej, obejmującą identyfikatory wcześniejsze
 * oraz bieżący.
 *
 * @param state Stan magazynu tożsamości sesji.
 * @returns Identyfikatory wcześniejsze uzupełnione o identyfikator bieżący.
 */
function handedOnSessionIds(state: SessionIdentityState): readonly string[] {
  return [...state.earlierSessionIds, state.id];
}

/**
 * Tworzy stan tożsamości rozwidlonej sesji na podstawie stanu bieżącego.
 *
 * @param state Stan magazynu tożsamości sesji źródłowej.
 * @param id Identyfikator sesji rozwidlonej; domyślnie nowo wygenerowany.
 * @returns Stan tożsamości rozwidlonej sesji.
 */
function forkOf(state: SessionIdentityState, id: string = newId(SESSION_ID_PREFIX)): SessionIdentityState {
  return {
    id,
    parentId: state.id,
    rootId: state.rootId,
    kind: "fork",
    project: state.project,
    earlierSessionIds: [],
    transitions: [],
  };
}

/**
 * Łączy wcześniejsze identyfikatory sesji z nowymi, usuwając powtórzenia i ograniczając listę.
 *
 * @param current Dotychczasowe wcześniejsze identyfikatory.
 * @param added Nowe identyfikatory do dołączenia.
 * @param limit Maksymalna liczba zachowywanych identyfikatorów; wartość niedodatnia daje listę pustą.
 * @returns Połączona lista identyfikatorów ograniczona do limitu.
 */
function appendEarlierIds(current: readonly string[], added: readonly string[], limit: number): readonly string[] {
  const merged: string[] = [];
  for (const id of [...current, ...added]) if (!merged.includes(id)) merged.push(id);
  return limit <= 0 ? [] : merged.slice(-limit);
}

/**
 * Sprawdza, czy tekst jest poprawnym rodzajem przejścia między sesjami.
 *
 * @param value Tekst do sprawdzenia.
 * @returns Wartość prawdziwa, gdy tekst należy do zbioru rodzajów przejść.
 */
function isTransitionKind(value: string): value is TransitionKind {
  return (TRANSITION_KINDS as readonly string[]).includes(value);
}

/**
 * Magazyn stanu tożsamości sesji implementujący kontrakt `StateStore`.
 *
 * Metoda `reduce` stosuje zdarzenia tożsamości do stanu, metoda `apply` przekształca komendy na
 * zdarzenia albo zwraca błąd przy niepoprawnych danych, metoda `selectView` buduje model widoku,
 * metody `snapshot` i `restore` utrwalają oraz odtwarzają stan, a metody `invariants` i
 * `healthProbe` zgłaszają odpowiednio naruszenia niezmienników oraz stan zdrowia magazynu.
 */
const sessionIdentityStore: StateStore<
  SessionIdentityState,
  SessionIdentityEvent,
  SessionIdentityCommand,
  SessionIdentityView
> = {
  id: "session",
  schemaVersion: 1,

  init(): SessionIdentityState {
    const id = newId(SESSION_ID_PREFIX);
    return {
      id,
      parentId: undefined,
      rootId: id,
      kind: "root",
      project: null,
      earlierSessionIds: [],
      transitions: [],
    };
  },

  reduce(state: SessionIdentityState, event: EnvelopedEvent): SessionIdentityState {
    switch (event.type) {
      case "session.identified": {
        const payload = event.payload as { id: string; parentId: string | undefined };
        return { ...state, id: payload.id, parentId: payload.parentId, rootId: state.kind === "root" ? payload.id : state.rootId };
      }
      case "session.project.changed":
        return { ...state, project: (event.payload as { project: Project | null }).project };
      case "session.transitioned": {
        const payload = event.payload as { kind: TransitionKind; fromId: string; toId: string; earlierIdsLimit: number; setCurrentAsParent?: boolean };
        const transition: Transition = { kind: payload.kind, fromId: payload.fromId, toId: payload.toId, at: event.wallTs };
        const changesId = payload.toId !== payload.fromId;
        const handsOn = payload.kind === "clear" || payload.kind === "fork";
        const earlier = !changesId
          ? state.earlierSessionIds
          : handsOn
            ? appendEarlierIds([], handedOnSessionIds(state).filter((id) => id !== payload.toId), payload.earlierIdsLimit)
            : [];
        const parentId = !changesId ? state.parentId : payload.kind === "clear" ? (payload.setCurrentAsParent === true ? payload.fromId : state.parentId) : undefined;
        return {
          ...state,
          id: payload.toId,
          parentId,
          rootId: state.kind === "root" && changesId ? payload.toId : state.rootId,
          earlierSessionIds: earlier,
          transitions: [...state.transitions, transition],
        };
      }
      default:
        return state;
    }
  },

  apply(state: SessionIdentityState, command: SessionIdentityCommand): Result<readonly SessionIdentityEvent[], Error> {
    switch (command.type) {
      case "session.identify":
        if (state.kind === "fork") return err(new Error("A withProject fork cannot re-identify the session"));
        if (command.payload.id === "") return err(new Error("session id must not be empty"));
        return ok([{ type: "session.identified", payload: { id: command.payload.id, parentId: command.payload.parentId } }]);
      case "session.setProject": {
        try {
          return ok([{ type: "session.project.changed", payload: { project: mergeProject(state.project, command.payload) } }]);
        } catch (failure) {
          return err(failure instanceof Error ? failure : new NoProjectDirectoryError());
        }
      }
      case "session.transition": {
        const { kind, nextId } = command.payload;
        if (!isTransitionKind(kind)) return err(new Error(`unknown transition kind: ${String(kind)}`));
        const limit = command.payload.earlierIdsLimit ?? DEFAULT_EARLIER_IDS_LIMIT;
        if (!Number.isInteger(limit) || limit < 0) return err(new Error("earlierIdsLimit must be a non-negative integer"));
        if (nextId === "") return err(new Error("nextId must not be empty"));
        if (kind === "resume" && nextId === undefined) return err(new Error("resume requires nextId"));
        const toId = kind === "clear" || kind === "fork" ? (nextId ?? newId(SESSION_ID_PREFIX)) : (nextId ?? state.id);
        return ok([{ type: "session.transitioned", payload: { kind, fromId: state.id, toId, earlierIdsLimit: limit, setCurrentAsParent: command.payload.setCurrentAsParent === true } }]);
      }
    }
  },

  selectView(state: SessionIdentityState, _config: CoreConfig, seq: number): SessionIdentityView {
    return {
      kind: "session",
      title: "Session identity",
      updatedSeq: seq,
      id: state.id,
      parentId: state.parentId,
      rootId: state.rootId,
      sessionKind: state.kind,
      project: state.project,
      earlierSessionIds: state.earlierSessionIds,
      lastTransition: state.transitions.at(-1),
    };
  },

  snapshot(state: SessionIdentityState): ContentBlob {
    return { schemaVersion: 1, data: state };
  },

  restore(blob: ContentBlob): SessionIdentityState {
    return blob.data as SessionIdentityState;
  },

  invariants(state: SessionIdentityState) {
    const list: string[] = [];
    if (state.id === "") list.push("session id is empty");
    if (state.kind === "root" && state.rootId !== state.id) list.push("root session must be its own root");
    if (state.kind === "fork" && state.parentId === undefined) list.push("fork must have a parent");
    if (state.earlierSessionIds.includes(state.id)) list.push("current id listed among earlier ids");
    if (new Set(state.earlierSessionIds).size !== state.earlierSessionIds.length) list.push("duplicate earlier ids");
    return violations(list);
  },

  healthProbe(): HealthReport {
    return HEALTH_OK;
  },
};

/**
 * Tura rozmowy. Pole `turnId` zawiera identyfikator tury, pola `startedSeq` oraz `endedSeq` numery
 * sekwencji rozpoczęcia i zakończenia, pole `requestIds` przypisane żądania, a pole `compacted`
 * znacznik kompaktacji tury.
 */
interface Turn {
  readonly turnId: string;
  readonly startedSeq: number;
  readonly endedSeq: number | undefined;
  readonly requestIds: readonly string[];
  readonly compacted: boolean;
}

/**
 * Stan magazynu historii tur. Pole `turns` zawiera listę tur, a pole `forks` liczbę dokonanych
 * rozgałęzień.
 */
interface HistoryState {
  readonly turns: readonly Turn[];
  readonly forks: number;
}

/**
 * Suma typów zdarzeń magazynu historii tur obejmująca rozpoczęcie i zakończenie tury, przypisanie
 * żądania, kompaktację tury, rozgałęzienie oraz cofnięcie tury.
 */
type HistoryEvent =
  | (StoreEvent<{ turnId: string }> & { type: "history.turn.begun" })
  | (StoreEvent<{ turnId: string; retentionLimit: number }> & { type: "history.turn.ended" })
  | (StoreEvent<{ turnId: string; requestId: string }> & { type: "history.request.attached" })
  | (StoreEvent<{ turnId: string }> & { type: "history.turn.compacted" })
  | (StoreEvent<{ turnId: string; branchId: string; replay: readonly Turn[] }> & { type: "history.forked" })
  | (StoreEvent<{ turnId: string }> & { type: "history.undone" });

/**
 * Suma typów komend magazynu historii tur stanowiąca postać wejściową zdarzeń przed przetworzeniem
 * przez metodę `apply`.
 */
type HistoryCommand =
  | (StoreCommand<{ turnId?: string }> & { type: "history.beginTurn" })
  | (StoreCommand<{ turnId?: string }> & { type: "history.endTurn" })
  | (StoreCommand<{ requestId: string; turnId?: string }> & { type: "history.attachRequest" })
  | (StoreCommand<{ turnId?: string }> & { type: "history.markCompacted" })
  | (StoreCommand<{ turnId: string; branchId?: string }> & { type: "history.forkAt" })
  | (StoreCommand<null> & { type: "history.undo" });

/**
 * Model widoku magazynu historii tur. Udostępnia listę tur, turę otwartą, liczbę tur
 * skompaktowanych, dostępność cofnięcia oraz liczbę rozgałęzień.
 */
interface HistoryView extends ViewModel {
  readonly kind: "history";
  readonly turns: readonly Turn[];
  readonly openTurn: Turn | undefined;
  readonly compactedTurns: number;
  readonly undoAvailable: boolean;
  readonly forks: number;
}

/** Przedrostek identyfikatorów tur nadawanych przez generator identyfikatorów. */
const TURN_ID_PREFIX = "turn-";
/** Przedrostek identyfikatorów gałęzi nadawanych przez generator identyfikatorów. */
const BRANCH_ID_PREFIX = "branch-";

/**
 * Wyszukuje turę otwartą, czyli ostatnią turę bez numeru sekwencji zakończenia.
 *
 * @param state Stan magazynu historii tur.
 * @returns Otwarta tura albo wartość `undefined`, gdy żadna tura nie jest otwarta.
 */
function openTurnOf(state: HistoryState): Turn | undefined {
  const last = state.turns.at(-1);
  return last !== undefined && last.endedSeq === undefined ? last : undefined;
}

/**
 * Wyszukuje ostatnią zakończoną turę.
 *
 * @param state Stan magazynu historii tur.
 * @returns Ostatnia zakończona tura albo wartość `undefined`, gdy brak zakończonych tur.
 */
function lastEndedTurn(state: HistoryState): Turn | undefined {
  return [...state.turns].reverse().find((turn) => turn.endedSeq !== undefined);
}

/**
 * Ogranicza listę tur do zadanego limitu, zachowując tury najnowsze.
 *
 * @param turns Lista tur.
 * @param limit Maksymalna liczba zachowywanych tur; wartość niedodatnia wyłącza ograniczenie.
 * @returns Lista tur ograniczona do limitu.
 */
function retain(turns: readonly Turn[], limit: number): readonly Turn[] {
  return limit > 0 && turns.length > limit ? turns.slice(-limit) : turns;
}

/**
 * Zwraca tury od początku historii do wskazanej tury włącznie, na potrzeby rozgałęzienia.
 *
 * @param state Stan magazynu historii tur.
 * @param turnId Identyfikator tury końcowej.
 * @returns Tury do wskazanej tury włącznie albo wartość `undefined`, gdy tura nie istnieje.
 */
function replayUpTo(state: HistoryState, turnId: string): readonly Turn[] | undefined {
  const index = state.turns.findIndex((turn) => turn.turnId === turnId);
  return index === -1 ? undefined : state.turns.slice(0, index + 1);
}

/**
 * Magazyn stanu historii tur rozmowy implementujący kontrakt `StateStore`.
 *
 * Metoda `reduce` stosuje zdarzenia historii do stanu z zachowaniem limitu retencji tur, metoda
 * `apply` przekształca komendy na zdarzenia albo zwraca błąd przy niepoprawnych danych, metoda
 * `selectView` buduje model widoku, metody `snapshot` i `restore` utrwalają oraz odtwarzają stan,
 * a metody `invariants` i `healthProbe` zgłaszają odpowiednio naruszenia niezmienników oraz stan
 * zdrowia magazynu.
 */
const historyStore: StateStore<HistoryState, HistoryEvent, HistoryCommand, HistoryView> = {
  id: "history",
  schemaVersion: 1,

  init(): HistoryState {
    return { turns: [], forks: 0 };
  },

  reduce(state: HistoryState, event: EnvelopedEvent): HistoryState {
    switch (event.type) {
      case "history.turn.begun": {
        const { turnId } = event.payload as { turnId: string };
        if (state.turns.some((turn) => turn.turnId === turnId)) return state;
        const turn: Turn = { turnId, startedSeq: event.seq, endedSeq: undefined, requestIds: [], compacted: false };
        return { ...state, turns: [...state.turns, turn] };
      }
      case "history.turn.ended": {
        const { turnId, retentionLimit } = event.payload as { turnId: string; retentionLimit: number };
        const ended = state.turns.map((turn) => (turn.turnId === turnId && turn.endedSeq === undefined ? { ...turn, endedSeq: event.seq } : turn));
        return { ...state, turns: retain(ended, retentionLimit) };
      }
      case "history.request.attached": {
        const { turnId, requestId } = event.payload as { turnId: string; requestId: string };
        return {
          ...state,
          turns: state.turns.map((turn) =>
            turn.turnId !== turnId || turn.requestIds.includes(requestId) ? turn : { ...turn, requestIds: [...turn.requestIds, requestId] },
          ),
        };
      }
      case "history.turn.compacted": {
        const { turnId } = event.payload as { turnId: string };
        return { ...state, turns: state.turns.map((turn) => (turn.turnId === turnId ? { ...turn, compacted: true } : turn)) };
      }
      case "history.forked":
        return { ...state, forks: state.forks + 1 };
      case "history.undone": {
        const { turnId } = event.payload as { turnId: string };
        return { ...state, turns: state.turns.filter((turn) => turn.turnId !== turnId) };
      }
      default:
        return state;
    }
  },

  apply(state: HistoryState, command: HistoryCommand, config: CoreConfig): Result<readonly HistoryEvent[], Error> {
    switch (command.type) {
      case "history.beginTurn": {
        if (openTurnOf(state) !== undefined) return err(new Error("a turn is already open"));
        const turnId = command.payload.turnId ?? newId(TURN_ID_PREFIX);
        if (turnId === "") return err(new Error("turnId must not be empty"));
        if (state.turns.some((turn) => turn.turnId === turnId)) return err(new Error(`turn already exists: ${turnId}`));
        return ok([{ type: "history.turn.begun", payload: { turnId } }]);
      }
      case "history.endTurn": {
        const target = command.payload.turnId === undefined ? openTurnOf(state) : state.turns.find((turn) => turn.turnId === command.payload.turnId);
        if (target === undefined) return err(new Error("no open turn to end"));
        if (target.endedSeq !== undefined) return err(new Error(`turn already ended: ${target.turnId}`));
        return ok([{ type: "history.turn.ended", payload: { turnId: target.turnId, retentionLimit: config.historyRetentionTurns } }]);
      }
      case "history.attachRequest": {
        if (command.payload.requestId === "") return err(new Error("requestId must not be empty"));
        const target = command.payload.turnId === undefined ? openTurnOf(state) : state.turns.find((turn) => turn.turnId === command.payload.turnId);
        if (target === undefined) return err(new Error("no turn to attach the request to"));
        return ok([{ type: "history.request.attached", payload: { turnId: target.turnId, requestId: command.payload.requestId } }]);
      }
      case "history.markCompacted": {
        const target = command.payload.turnId === undefined ? (openTurnOf(state) ?? lastEndedTurn(state)) : state.turns.find((turn) => turn.turnId === command.payload.turnId);
        if (target === undefined) return err(new Error("no turn to mark as compacted"));
        return ok([{ type: "history.turn.compacted", payload: { turnId: target.turnId } }]);
      }
      case "history.forkAt": {
        const replay = replayUpTo(state, command.payload.turnId);
        if (replay === undefined) return err(new Error(`unknown turn: ${command.payload.turnId}`));
        const branchId = command.payload.branchId ?? newId(BRANCH_ID_PREFIX);
        if (branchId === "") return err(new Error("branchId must not be empty"));
        return ok([{ type: "history.forked", payload: { turnId: command.payload.turnId, branchId, replay } }]);
      }
      case "history.undo": {
        if (openTurnOf(state) !== undefined) return err(new Error("cannot undo while a turn is open"));
        const target = lastEndedTurn(state);
        if (target === undefined) return err(new Error("no ended turn to undo"));
        return ok([{ type: "history.undone", payload: { turnId: target.turnId } }]);
      }
    }
  },

  selectView(state: HistoryState, _config: CoreConfig, seq: number): HistoryView {
    const turns = state.turns;
    return {
      kind: "history",
      title: "Turn history",
      updatedSeq: seq,
      turns,
      openTurn: openTurnOf(state),
      compactedTurns: turns.filter((turn) => turn.compacted).length,
      undoAvailable: openTurnOf(state) === undefined && lastEndedTurn(state) !== undefined,
      forks: state.forks,
    };
  },

  snapshot(state: HistoryState): ContentBlob {
    return { schemaVersion: 1, data: state };
  },

  restore(blob: ContentBlob): HistoryState {
    return blob.data as HistoryState;
  },

  invariants(state: HistoryState) {
    const list: string[] = [];
    const ids = new Set<string>();
    let open = 0;
    for (const turn of state.turns) {
      if (ids.has(turn.turnId)) list.push(`duplicate turn id ${turn.turnId}`);
      ids.add(turn.turnId);
      if (turn.endedSeq === undefined) open++;
      else if (turn.endedSeq < turn.startedSeq) list.push(`turn ${turn.turnId} ends before it starts`);
    }
    if (open > 1) list.push("more than one open turn");
    return violations(list);
  },

  healthProbe(): HealthReport {
    return HEALTH_OK;
  },
};

export {
  TRANSITION_KINDS,
  DEFAULT_EARLIER_IDS_LIMIT,
  SESSION_ID_PREFIX,
  NoProjectDirectoryError,
  mergeProject,
  handedOnSessionIds,
  forkOf,
  appendEarlierIds,
  isTransitionKind,
  sessionIdentityStore,
  openTurnOf,
  lastEndedTurn,
  retain,
  replayUpTo,
  historyStore,
};
export type {
  TransitionKind,
  Project,
  ProjectPatch,
  Transition,
  SessionIdentityState,
  SessionIdentityEvent,
  SessionIdentityCommand,
  SessionIdentityView,
  Turn,
  HistoryState,
  HistoryEvent,
  HistoryCommand,
  HistoryView,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
