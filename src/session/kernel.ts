// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Jądro sesji jako jedyne źródło tożsamości sesji i historii tur: identyfikacja nowej sesji, odtworzenie
// z dziennika przy wznowieniu, rozwidlenie oraz zdarzenia tur `history.*`.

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

/** Jądro nowej sesji na dzienniku `journal`. */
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

/** Sesja docelowa rozwidlenia przez port obrazów albo z identyfikacją rodzica; przejście `fork` albo `branch` trafia do dziennika. */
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

/** Odcięcie `removed` ostatnich tur: rozwidlenie historii na ostatniej zachowanej turze i cofnięcie każdej odciętej. */
function undoTurns(kernel: SessionKernel, removed: number): void {
  const state = kernel.state<HistoryState>("history");
  const kept = state.turns[state.turns.length - removed - 1];
  const dispatch = (command: HistoryCommand): void => void kernel.dispatch("history", command);
  if (kept !== undefined) dispatch({ type: "history.forkAt", payload: { turnId: kept.turnId }, actor: "operator" });
  for (let count = 0; count < removed; count++) dispatch({ type: "history.undo", payload: null, actor: "operator" });
}

/** Przywrócenie gałęzi rozmowy: tury spoza gałęzi na końcu historii są cofane, a brakujące tury gałęzi dopisywane. */
function restoreTurns(kernel: SessionKernel, turnIds: readonly string[]): void {
  const kept = new Set(turnIds);
  const turns = kernel.state<HistoryState>("history").turns;
  undoTurns(kernel, turns.length - 1 - turns.findLastIndex((turn) => kept.has(turn.turnId)));
  reconcile(kernel, turnIds);
}

/** Zdarzenia tur `history.*` jądra sesji z identyfikatorem tury równym `uuid` wiadomości rozpoczynającej turę. */
class SessionLedger {
  readonly kernel: SessionKernel;
  readonly #images: ImagePort | undefined;

  constructor(kernel: SessionKernel, images?: ImagePort) {
    this.kernel = kernel;
    this.#images = images;
  }

  begin(turnId: string): void {
    const state = this.kernel.state<HistoryState>("history");
    if (state.turns.some((turn) => turn.turnId === turnId)) return;
    const open = openTurnOf(state);
    if (open !== undefined) history(this.kernel, { type: "history.endTurn", payload: { turnId: open.turnId } });
    history(this.kernel, { type: "history.beginTurn", payload: { turnId } });
  }

  attach(turnId: string | undefined, requestId: string): void {
    if (turnId !== undefined && requestId !== "") history(this.kernel, { type: "history.attachRequest", payload: { turnId, requestId } });
  }

  end(turnId: string | undefined, turn: number): void {
    const open = openTurnOf(this.kernel.state<HistoryState>("history"));
    if (open !== undefined && open.turnId === turnId) history(this.kernel, { type: "history.endTurn", payload: { turnId } });
    this.#images?.afterTurn(this.kernel, turn);
  }

  compacted(turnId: string | undefined): void {
    history(this.kernel, { type: "history.markCompacted", payload: turnId === undefined ? {} : { turnId } });
  }
}

export { SessionLedger, clearedKernel, forkedKernel, newSessionKernel, restoreTurns, resumedKernel, undoTurns };
