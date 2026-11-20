// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Port operacji sesji (A2). Fasada nad magazynami tożsamości i historii (`history.ts`), obrazami
// sesji (`snapshot.ts`) oraz jądrem (`session-kernel.ts`): granice tury, cofnięcie rozmowy (rewind),
// rozwidlenie sesji (fork) i przywrócenie przerwanej tury przy wznowieniu (snapshot/restore).
// Kontrakt: /danaco-nexus/danaco-projects/danaco-code/docs/pipeline-wiring-contract.md

import { systemClock } from "../shared/index.ts";
import {
  AppendOnlyJournal,
  EventBus,
  SessionKernel,
  VirtualClock,
  forkOf,
  historyStore,
  lastEndedTurn,
  openContentStore,
  openTurnOf,
  replayUpTo,
  sessionIdentityStore,
} from "../core/index.ts";
import type {
  ContentStore,
  CoreConfig,
  HistoryState,
  SessionIdentityState,
  SessionIdentityView,
  SessionImage,
  Turn,
} from "../core/index.ts";
import type { MessageParam } from "../sdk/types.ts";
import type { SessionOps, SessionOpsFactory } from "./pipeline-ports.ts";

type Actor = "operator" | "model" | "system" | "agent";

// Wejście fabryki zgodne z `SessionOpsFactory` z pipeline-ports.
interface SessionOpsInput {
  sessionId: string;
  resume: string | undefined;
  cwd: string;
  config: CoreConfig;
}

// Rozszerza port kontraktu o metody pomocnicze, których integrator używa przy synchronizacji
// rozmowy i wykrywaniu przerwanej tury przy wznowieniu.
interface SessionOpsRuntime extends SessionOps {
  readonly sessionId: string;
  resumed(): boolean;
  recordMessages(messages: readonly MessageParam[]): void;
  openTurn(): Turn | undefined;
  turns(): readonly Turn[];
}

// Migawka projekcji rozmowy powiązana z obrazem sesji; pozwala `restore` odtworzyć granice tur i
// treść rozmowy spójnie z przywróconym stanem jądra.
interface Checkpoint {
  readonly image: SessionImage;
  readonly conversation: readonly MessageParam[];
  readonly turnStart: ReadonlyArray<readonly [string, number]>;
}

class SessionOpsImpl implements SessionOpsRuntime {
  readonly sessionId: string;
  readonly #kernel: SessionKernel;
  readonly #contentStore: ContentStore;
  readonly #resumed: boolean;
  readonly #checkpoints = new Map<string, Checkpoint>();
  // Kopia rozmowy utrzymywana przez integratora (`recordMessages`) oraz granice tur: turnId ->
  // indeks pierwszej wiadomości tury w rozmowie.
  #conversation: MessageParam[] = [];
  #turnStart = new Map<string, number>();

  constructor(input: SessionOpsInput) {
    this.sessionId = input.sessionId;
    this.#resumed = input.resume !== undefined;
    const clock = new VirtualClock(input.config.clockMode, systemClock);
    const bus = new EventBus(new AppendOnlyJournal(), clock, input.config.backpressure, input.config.queueMax);
    this.#kernel = new SessionKernel(input.sessionId, bus, input.config);
    this.#kernel.register(sessionIdentityStore);
    this.#kernel.register(historyStore);
    this.#contentStore = openContentStore(input.config);
    this.#dispatch("session", { type: "session.identify", payload: { id: input.sessionId }, actor: "system" });
    this.#dispatch("session", { type: "session.setProject", payload: { originalCwd: input.cwd, projectRoot: input.cwd, cwd: input.cwd }, actor: "system" });
  }

  identityView(): SessionIdentityView {
    return this.#kernel.view<SessionIdentityView>("session");
  }

  beginTurn(startedSeq: number): Turn {
    this.#dispatch("history", { type: "history.beginTurn", payload: {}, actor: "system" });
    const turn = openTurnOf(this.#history());
    if (turn === undefined) throw new Error("beginTurn: no open turn after dispatch");
    this.#turnStart.set(turn.turnId, startedSeq);
    return turn;
  }

  endTurn(requestIds: readonly string[], compacted: boolean): Turn {
    for (const requestId of requestIds) this.#dispatch("history", { type: "history.attachRequest", payload: { requestId }, actor: "system" });
    if (compacted) this.#dispatch("history", { type: "history.markCompacted", payload: {}, actor: "system" });
    const open = openTurnOf(this.#history());
    this.#dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" });
    const state = this.#history();
    const ended = (open === undefined ? undefined : state.turns.find((turn) => turn.turnId === open.turnId)) ?? lastEndedTurn(state);
    if (ended === undefined) throw new Error("endTurn: no ended turn");
    return ended;
  }

  fork(atTurnId?: string): { newSessionId: string; replay: MessageParam[] } {
    const child = forkOf(this.#kernel.state<SessionIdentityState>("session"));
    const boundary = atTurnId === undefined ? this.#conversation.length : this.#boundaryFor(atTurnId);
    return { newSessionId: child.id, replay: this.#conversation.slice(0, boundary) };
  }

  rewindTo(turnId: string): { replay: MessageParam[] } {
    const boundary = this.#boundaryFor(turnId);
    this.#truncateTurns(turnId);
    const surviving = new Set(this.#history().turns.map((turn) => turn.turnId));
    for (const id of [...this.#turnStart.keys()]) if (!surviving.has(id)) this.#turnStart.delete(id);
    this.#conversation = this.#conversation.slice(0, boundary);
    return { replay: [...this.#conversation] };
  }

  snapshot(): SessionImage {
    const image = this.#kernel.snapshot(this.#contentStore);
    this.#checkpoints.set(image.imageHash, {
      image,
      conversation: [...this.#conversation],
      turnStart: [...this.#turnStart.entries()],
    });
    return image;
  }

  restore(imageHash: string): { replay: MessageParam[] } {
    const checkpoint = this.#checkpoints.get(imageHash);
    if (checkpoint === undefined) throw new Error(`unknown session image: ${imageHash}`);
    this.#kernel.restore(checkpoint.image, this.#contentStore);
    this.#conversation = [...checkpoint.conversation];
    this.#turnStart = new Map(checkpoint.turnStart);
    return { replay: [...this.#conversation] };
  }

  resumed(): boolean {
    return this.#resumed;
  }

  recordMessages(messages: readonly MessageParam[]): void {
    this.#conversation = [...messages];
  }

  openTurn(): Turn | undefined {
    return openTurnOf(this.#history());
  }

  turns(): readonly Turn[] {
    return this.#history().turns;
  }

  #history(): HistoryState {
    return this.#kernel.state<HistoryState>("history");
  }

  // Granica końca tury: indeks pierwszej wiadomości następnej tury, a dla ostatniej tury długość
  // rozmowy. Replay zachowuje turę `turnId` włącznie (parytet `replayUpTo`).
  #boundaryFor(turnId: string): number {
    const state = this.#history();
    const kept = replayUpTo(state, turnId);
    if (kept === undefined) throw new Error(`unknown turn: ${turnId}`);
    const next = state.turns[kept.length];
    if (next === undefined) return this.#conversation.length;
    return this.#turnStart.get(next.turnId) ?? this.#conversation.length;
  }

  // Zdejmuje tury z końca historii, aż `turnId` stanie się ostatnią turą; otwarta tura jest wpierw
  // domykana, aby cofnięcie (`history.undo`) mogło ją usunąć.
  #truncateTurns(turnId: string): void {
    for (;;) {
      const state = this.#history();
      const index = state.turns.findIndex((turn) => turn.turnId === turnId);
      if (index === -1 || index === state.turns.length - 1) return;
      if (openTurnOf(state) !== undefined) this.#dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" });
      this.#dispatch("history", { type: "history.undo", payload: null, actor: "system" });
    }
  }

  #dispatch(storeId: string, command: { type: string; payload: unknown; actor: Actor }): void {
    const result = this.#kernel.dispatch(storeId, command);
    if (!result.ok) throw result.error;
  }
}

function createSessionOps(input: SessionOpsInput): SessionOpsRuntime {
  return new SessionOpsImpl(input);
}

// Zgodność fabryki z portem kontraktu pipeline-ports.
const _portGuard: SessionOpsFactory = createSessionOps;
void _portGuard;

export { createSessionOps };
export type { SessionOpsInput, SessionOpsRuntime };
