// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { appendFileSync } from "node:fs";
import { isoStamp } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { readAreaText, writeAreaText } from "./common.ts";
import type { VoiceClientPort, VoiceEvent, VoiceState } from "./ports.ts";
import { AREA } from "./settings.ts";

type VoiceKind = "listen" | "speak" | "talk";

interface VoiceSession {
  id: string;
  kind: VoiceKind;
  /** Identyfikator zadania prowadzącego sesję głosową. */
  work: string;
  state: VoiceState;
  startedAt: string;
  updatedAt: string;
  turns: number;
  voice: string;
  /** Kod błędu sesji zakończonej stanem `failed`. */
  error?: string;
}

interface VoiceStateFile {
  counter: number;
  sessions: VoiceSession[];
}

const STATE_FILE = "voice/state.json";
const EVENTS_FILE = "voice/events.jsonl";
const KEPT_SESSIONS = 50;
const ENDED: readonly VoiceState[] = ["finished", "stopped", "failed"];

function loadVoiceState(context: ToolContext): VoiceStateFile {
  const stored = readAreaText(context, STATE_FILE);
  return stored === null ? { counter: 0, sessions: [] } : (JSON.parse(stored) as VoiceStateFile);
}

function saveVoiceState(context: ToolContext, state: VoiceStateFile): void {
  state.sessions = state.sessions.slice(-KEPT_SESSIONS);
  writeAreaText(context, STATE_FILE, JSON.stringify(state, null, 2));
}

function isActive(session: VoiceSession): boolean {
  return !ENDED.includes(session.state);
}

/** Łącze sesji głosowej: zapis stanu i dziennika zdarzeń w katalogu sesji oraz doręczenie zdarzeń klientowi. */
class VoiceLink {
  readonly session: VoiceSession;
  private readonly context: ToolContext;
  private readonly client: VoiceClientPort | null;
  private sequence = 0;

  constructor(context: ToolContext, kind: VoiceKind, voice: string, client: VoiceClientPort | null) {
    this.context = context;
    this.client = client;
    const state = loadVoiceState(context);
    state.counter += 1;
    const stamp = isoStamp(context.clock.now());
    this.session = { id: "voice-" + state.counter, kind, work: context.call.id, state: "listening", startedAt: stamp, updatedAt: stamp, turns: 0, voice };
    state.sessions.push(this.session);
    saveVoiceState(context, state);
  }

  get connected(): boolean {
    return this.client !== null;
  }

  /** Zmienia stan sesji; stan zakończony przez polecenie `stop` nie jest nadpisywany. */
  state(next: VoiceState): void {
    const state = loadVoiceState(this.context);
    const stored = state.sessions.find((session) => session.id === this.session.id);
    if (stored !== undefined && stored.state === "stopped") this.session.state = "stopped";
    else this.session.state = next;
    this.session.updatedAt = isoStamp(this.context.clock.now());
    state.sessions = state.sessions.map((session) => (session.id === this.session.id ? this.session : session));
    saveVoiceState(this.context, state);
    this.emit({ type: "state", session: this.session.id, state: this.session.state });
  }

  /** Kończy sesję błędem: stan `failed` z kodem błędu, a przy przerwaniu wywołania stan `stopped`. */
  fail(code: string): void {
    if (this.context.signal.aborted) return this.state("stopped");
    this.session.error = code;
    this.state("failed");
  }

  turn(): void {
    this.session.turns += 1;
  }

  /** Wysyła zdarzenie klientowi i dopisuje je do dziennika; dźwięk trafia do dziennika jako liczba znaków. */
  emit(event: VoiceEvent): void {
    const logged = event.type === "audio" ? { ...event, data: event.data.length } : event;
    appendFileSync(this.context.session.path(AREA, EVENTS_FILE), JSON.stringify({ at: isoStamp(this.context.clock.now()), ...logged }) + "\n");
    this.client?.emit(event);
  }

  nextSequence(): number {
    this.sequence += 1;
    return this.sequence;
  }
}

export { EVENTS_FILE, STATE_FILE, VoiceLink, isActive, loadVoiceState, saveVoiceState };
export type { VoiceKind, VoiceSession, VoiceStateFile };
