// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-kernel (sektor session Danaco Code).
// Odpowiedzialność: moduł tworzy i odtwarza jądro sesji będące jedynym źródłem tożsamości sesji oraz
//   historii tur. Moduł udostępnia utworzenie jądra nowej sesji, odtworzenie jądra przy wznowieniu z
//   najnowszego obrazu i dalszych zdarzeń dziennika albo z całego dziennika, wyprowadzenie jądra sesji
//   rozwidlonej oraz jądra sesji otwieranej po wyczyszczeniu rozmowy, a także rejestr zdarzeń historii
//   tur uzgadniający stan po przerwanym procesie i przy przywracaniu gałęzi rozmowy.
// Zależności: źródło zmiennych konfiguracji, zegar systemowy z sektora współdzielonego oraz dziennik
//   zdarzeń, magistrala zdarzeń, zegar sesji, konfiguracja rdzenia, magazyn treści, jądro sesji i
//   polecenia historii z sektora rdzenia, a także typy portu obrazów i przepisania magazynów z modułu
//   typów sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../config/index.ts";
import { systemClock } from "../shared/index.ts";
import { AppendOnlyJournal } from "../core/journal.ts";
import { EventBus } from "../core/event-bus.ts";
import { VirtualClock } from "../core/clock.ts";
import { resolveCoreConfig } from "../core/keys.ts";
import { ContentStore } from "../core/content-store.ts";
import { SessionKernel } from "../core/session-kernel.ts";
import { forkOf, historyStore, openTurnOf, sessionIdentityStore } from "../core/history.ts";
import type { HistoryCommand, HistoryState, SessionIdentityCommand, SessionIdentityState } from "../core/history.ts";
import type { BlobRewrite, ImagePort } from "./types.ts";

function sessionBus(journal: AppendOnlyJournal, env: EnvSource): EventBus {
  const config = resolveCoreConfig(env);
  return new EventBus(journal, new VirtualClock(config.clockMode, systemClock), config.backpressure, config.queueMax);
}

function createKernel(sessionId: string, bus: EventBus, env: EnvSource): SessionKernel {
  const kernel = new SessionKernel(sessionId, bus, resolveCoreConfig(env));
  kernel.register(sessionIdentityStore);
  kernel.register(historyStore);
  return kernel;
}

function identity(kernel: SessionKernel, command: Omit<SessionIdentityCommand, "actor">): void {
  kernel.dispatch("session", { ...command, actor: "system" } as SessionIdentityCommand);
}

function history(kernel: SessionKernel, command: Omit<HistoryCommand, "actor">): void {
  kernel.dispatch("history", { ...command, actor: "system" } as HistoryCommand);
}

function identify(kernel: SessionKernel, cwd: string, parentId?: string): void {
  identity(kernel, { type: "session.identify", payload: { id: kernel.sessionId, ...(parentId === undefined ? {} : { parentId }) } });
  identity(kernel, { type: "session.setProject", payload: { originalCwd: cwd, projectRoot: cwd, cwd } });
}

/** Tura otwarta przez proces zakończony w jej trakcie jest zamykana, a tury zapisane wyłącznie w transkrypcie są dopisywane. */
function reconcile(kernel: SessionKernel, turnIds: readonly string[]): void {
  const state = kernel.state<HistoryState>("history");
  const open = openTurnOf(state);
  if (open !== undefined) history(kernel, { type: "history.endTurn", payload: { turnId: open.turnId } });
  const known = new Set(state.turns.map((turn) => turn.turnId));
  const lastKnown = turnIds.reduce((last, id, index) => (known.has(id) ? index : last), -1);
  for (const turnId of turnIds.slice(lastKnown + 1)) {
    history(kernel, { type: "history.beginTurn", payload: { turnId } });
    history(kernel, { type: "history.endTurn", payload: { turnId } });
  }
}

/**
 * Tworzy jądro nowej sesji opartej na podanym dzienniku zdarzeń i nadaje jej tożsamość oraz projekt.
 *
 * @param sessionId Identyfikator nowej sesji.
 * @param journal Dziennik zdarzeń nowej sesji.
 * @param env Źródło zmiennych konfiguracji.
 * @param cwd Katalog roboczy sesji.
 * @returns Jądro nowej sesji.
 */
function newSessionKernel(sessionId: string, journal: AppendOnlyJournal, env: EnvSource, cwd: string): SessionKernel {
  const kernel = createKernel(sessionId, sessionBus(journal, env), env);
  identify(kernel, cwd);
  return kernel;
}

/** Odtworzenie z najnowszego obrazu i dalszych zdarzeń dziennika albo z całego dziennika. */
function rebuild(kernel: SessionKernel, journal: AppendOnlyJournal, images?: ImagePort): void {
  const image = images?.latest(kernel.sessionId);
  if (images !== undefined && image !== undefined) {
    kernel.restore(image, images.store);
    kernel.replay(journal.replay(image.seq + 1));
  } else kernel.replay(journal.replay());
}

/**
 * Odtwarza jądro wznawianej sesji z dziennika i, gdy jest dostępny, z najnowszego obrazu, uzgadnia
 * historię tur z identyfikatorami tur transkryptu i odnotowuje przejście wznowienia.
 *
 * @param sessionId Identyfikator wznawianej sesji.
 * @param journal Dziennik zdarzeń sesji.
 * @param env Źródło zmiennych konfiguracji.
 * @param cwd Katalog roboczy sesji.
 * @param turnIds Identyfikatory tur zapisane w transkrypcie, służące uzgodnieniu historii tur.
 * @param images Opcjonalny port obrazów udostępniający najnowszy obraz sesji.
 * @returns Odtworzone jądro wznawianej sesji.
 */
function resumedKernel(sessionId: string, journal: AppendOnlyJournal, env: EnvSource, cwd: string, turnIds: readonly string[], images?: ImagePort): SessionKernel {
  const kernel = createKernel(sessionId, sessionBus(journal, env), env);
  rebuild(kernel, journal, images);
  if (kernel.state<SessionIdentityState>("session").id !== sessionId) identify(kernel, cwd);
  reconcile(kernel, turnIds);
  identity(kernel, { type: "session.transition", payload: { kind: "resume", nextId: sessionId } });
  return kernel;
}

interface ForkTarget {
  sessionId: string;
  journal: AppendOnlyJournal;
  transition: "fork" | "branch";
}

function forkedIdentity(parent: SessionKernel, sessionId: string): BlobRewrite {
  const forked = forkOf(parent.state<SessionIdentityState>(sessionIdentityStore.id), sessionId);
  return (blobs) => ({ ...blobs, [sessionIdentityStore.id]: sessionIdentityStore.snapshot(forked) });
}

async function forkBase(parentId: string, parentJournal: AppendOnlyJournal, target: ForkTarget, env: EnvSource, cwd: string, images?: ImagePort): Promise<SessionKernel> {
  if (images === undefined) {
    const kernel = createKernel(target.sessionId, sessionBus(target.journal, env), env);
    identify(kernel, cwd, parentId);
    return kernel;
  }
  await parentJournal.load();
  const parent = createKernel(parentId, sessionBus(new AppendOnlyJournal(), env), env);
  rebuild(parent, parentJournal, images);
  return images.derive(parent, target.sessionId, sessionBus(target.journal, env), forkedIdentity(parent, target.sessionId));
}

/**
 * Wyprowadza jądro sesji rozwidlonej z jądra rodzica przez port obrazów albo z samej identyfikacji
 * rodzica, po czym odnotowuje przejście rozwidlenia w dzienniku sesji docelowej.
 *
 * @param parentId Identyfikator sesji rodzica.
 * @param parentJournal Dziennik zdarzeń sesji rodzica.
 * @param target Opis sesji docelowej rozwidlenia wraz z rodzajem przejścia.
 * @param env Źródło zmiennych konfiguracji.
 * @param cwd Katalog roboczy sesji.
 * @param images Opcjonalny port obrazów udostępniający obraz jądra rodzica.
 * @returns Obietnica rozwiązywana jądrem sesji rozwidlonej.
 */
async function forkedKernel(parentId: string, parentJournal: AppendOnlyJournal, target: ForkTarget, env: EnvSource, cwd: string, images?: ImagePort): Promise<SessionKernel> {
  const kernel = await forkBase(parentId, parentJournal, target, env, cwd, images);
  identity(kernel, { type: "session.transition", payload: { kind: target.transition, nextId: target.sessionId } });
  return kernel;
}

/**
 * Sesja po `/clear`: tożsamość bieżącej sesji przechodzi przejściem `clear` na nowy identyfikator z
 * bieżącą sesją jako rodzicem, a historia tur zaczyna się od nowa.
 */
function clearedKernel(parent: SessionKernel, sessionId: string, journal: AppendOnlyJournal, env: EnvSource, images?: ImagePort): SessionKernel {
  const bus = sessionBus(journal, env);
  const rewrite: BlobRewrite = (blobs) => ({ ...blobs, [historyStore.id]: historyStore.snapshot(historyStore.init(parent.config)) });
  const kernel = images === undefined ? parent.fork(sessionId, bus, new ContentStore(parent.config.contentHash), { rewrite }).kernel : images.derive(parent, sessionId, bus, rewrite);
  identity(kernel, { type: "session.transition", payload: { kind: "clear", nextId: sessionId, setCurrentAsParent: true } });
  return kernel;
}

/**
 * Odcina wskazaną liczbę ostatnich tur, rozwidlając historię na ostatniej zachowanej turze i cofając
 * każdą z odciętych tur.
 *
 * @param kernel Jądro sesji, którego historia tur jest modyfikowana.
 * @param removed Liczba ostatnich tur przeznaczonych do odcięcia.
 */
function undoTurns(kernel: SessionKernel, removed: number): void {
  const state = kernel.state<HistoryState>("history");
  const kept = state.turns[state.turns.length - removed - 1];
  const dispatch = (command: HistoryCommand): void => void kernel.dispatch("history", command);
  if (kept !== undefined) dispatch({ type: "history.forkAt", payload: { turnId: kept.turnId }, actor: "operator" });
  for (let count = 0; count < removed; count++) dispatch({ type: "history.undo", payload: null, actor: "operator" });
}

/**
 * Przywraca gałąź rozmowy w historii tur, cofając tury spoza gałęzi znajdujące się na końcu historii
 * i uzgadniając brakujące tury gałęzi.
 *
 * @param kernel Jądro sesji, którego historia tur jest przywracana.
 * @param turnIds Identyfikatory tur należących do przywracanej gałęzi.
 */
function restoreTurns(kernel: SessionKernel, turnIds: readonly string[]): void {
  const kept = new Set(turnIds);
  const turns = kernel.state<HistoryState>("history").turns;
  undoTurns(kernel, turns.length - 1 - turns.findLastIndex((turn) => kept.has(turn.turnId)));
  reconcile(kernel, turnIds);
}

/**
 * Rejestr zdarzeń historii tur jądra sesji, w którym identyfikatorem tury jest identyfikator wpisu
 * wiadomości rozpoczynającej turę.
 *
 * Rejestr otwiera i zamyka tury, dołącza identyfikatory żądań modelu, oznacza tury skompaktowane oraz,
 * gdy dostępny jest port obrazów, zleca utrwalenie obrazu po zakończeniu tury.
 */
class SessionLedger {
  /** Jądro sesji, do którego trafiają polecenia historii tur. */
  readonly kernel: SessionKernel;
  readonly #images: ImagePort | undefined;

  /**
   * Tworzy rejestr działający na wskazanym jądrze sesji z opcjonalnym portem obrazów.
   *
   * @param kernel Jądro sesji przyjmujące polecenia historii tur.
   * @param images Opcjonalny port obrazów zlecający utrwalenie obrazu po zakończeniu tury.
   */
  constructor(kernel: SessionKernel, images?: ImagePort) {
    this.kernel = kernel;
    this.#images = images;
  }

  /**
   * Otwiera nową turę o podanym identyfikatorze, domykając wcześniej turę pozostawioną otwartą.
   * Tura już obecna w historii nie jest otwierana ponownie.
   *
   * @param turnId Identyfikator otwieranej tury.
   */
  begin(turnId: string): void {
    const state = this.kernel.state<HistoryState>("history");
    if (state.turns.some((turn) => turn.turnId === turnId)) return;
    const open = openTurnOf(state);
    if (open !== undefined) history(this.kernel, { type: "history.endTurn", payload: { turnId: open.turnId } });
    history(this.kernel, { type: "history.beginTurn", payload: { turnId } });
  }

  /**
   * Dołącza identyfikator żądania modelu do wskazanej tury. Brak identyfikatora tury albo pusty
   * identyfikator żądania nie wywołuje żadnego skutku.
   *
   * @param turnId Identyfikator tury albo wartość `undefined`.
   * @param requestId Identyfikator żądania modelu.
   */
  attach(turnId: string | undefined, requestId: string): void {
    if (turnId !== undefined && requestId !== "") history(this.kernel, { type: "history.attachRequest", payload: { turnId, requestId } });
  }

  /**
   * Zamyka otwartą turę, gdy jej identyfikator odpowiada wskazanemu, i zleca portowi obrazów
   * utrwalenie obrazu po zakończeniu tury.
   *
   * @param turnId Identyfikator zamykanej tury albo wartość `undefined`.
   * @param turn Numer zakończonej tury przekazywany portowi obrazów.
   */
  end(turnId: string | undefined, turn: number): void {
    const open = openTurnOf(this.kernel.state<HistoryState>("history"));
    if (open !== undefined && open.turnId === turnId) history(this.kernel, { type: "history.endTurn", payload: { turnId } });
    this.#images?.afterTurn(this.kernel, turn);
  }

  /**
   * Oznacza turę jako skompaktowaną. Brak identyfikatora tury oznacza skompaktowanie bez wskazania
   * konkretnej tury.
   *
   * @param turnId Identyfikator skompaktowanej tury albo wartość `undefined`.
   */
  compacted(turnId: string | undefined): void {
    history(this.kernel, { type: "history.markCompacted", payload: turnId === undefined ? {} : { turnId } });
  }
}

export { SessionLedger, clearedKernel, forkedKernel, newSessionKernel, restoreTurns, resumedKernel, undoTurns };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
