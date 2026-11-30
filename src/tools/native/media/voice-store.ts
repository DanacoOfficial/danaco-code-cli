// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: voice-store (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł przechowuje stan sesji głosowych oraz dziennik ich zdarzeń w obszarze
//   roboczym sesji i udostępnia łącze zarządzające cyklem życia pojedynczej sesji głosowej wraz
//   z doręczaniem zdarzeń klientowi.
// Zależności: funkcja znacznika czasu i typ `ToolContext` z sektora rdzenia, moduł `common`,
//   porty sesji głosowej, ustawienia obszaru oraz moduł `node:fs`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { appendFileSync } from "node:fs";
import { isoStamp } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { readAreaText, writeAreaText } from "./common.ts";
import type { VoiceClientPort, VoiceEvent, VoiceState } from "./ports.ts";
import { AREA } from "./settings.ts";

/**
 * Rodzaj sesji głosowej: dyktowanie, odczyt tekstu albo tura rozmowy.
 */
type VoiceKind = "listen" | "speak" | "talk";

/**
 * Opis pojedynczej sesji głosowej. Pola określają identyfikator, rodzaj, zadanie prowadzące, stan,
 * znaczniki czasu utworzenia i aktualizacji, liczbę tur, głos oraz ewentualny kod błędu.
 */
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

/**
 * Zawartość pliku stanu sesji głosowych. Pole `counter` przechowuje licznik wydanych
 * identyfikatorów, a pole `sessions` listę opisów sesji.
 */
interface VoiceStateFile {
  counter: number;
  sessions: VoiceSession[];
}

/** Ścieżka pliku stanu sesji głosowych w obszarze roboczym sesji. */
const STATE_FILE = "voice/state.json";
/** Ścieżka pliku dziennika zdarzeń sesji głosowych w obszarze roboczym sesji. */
const EVENTS_FILE = "voice/events.jsonl";
/** Liczba najnowszych sesji zachowywanych w pliku stanu. */
const KEPT_SESSIONS = 50;
/** Stany oznaczające zakończenie sesji głosowej. */
const ENDED: readonly VoiceState[] = ["finished", "stopped", "failed"];

/**
 * Wczytuje stan sesji głosowych z obszaru roboczego sesji.
 *
 * @param context Kontekst narzędzia udostępniający obszar roboczy sesji.
 * @returns Wczytany stan sesji głosowych albo stan początkowy, gdy plik nie istnieje.
 */
function loadVoiceState(context: ToolContext): VoiceStateFile {
  const stored = readAreaText(context, STATE_FILE);
  return stored === null ? { counter: 0, sessions: [] } : (JSON.parse(stored) as VoiceStateFile);
}

/**
 * Zapisuje stan sesji głosowych w obszarze roboczym sesji, zachowując jedynie najnowsze sesje.
 *
 * @param context Kontekst narzędzia udostępniający obszar roboczy sesji.
 * @param state Stan sesji głosowych do zapisania.
 * @returns Brak wartości; funkcja działa przez efekt uboczny zapisu pliku stanu.
 */
function saveVoiceState(context: ToolContext, state: VoiceStateFile): void {
  state.sessions = state.sessions.slice(-KEPT_SESSIONS);
  writeAreaText(context, STATE_FILE, JSON.stringify(state, null, 2));
}

/**
 * Sprawdza, czy sesja głosowa nie osiągnęła jeszcze stanu końcowego.
 *
 * @param session Opis sesji głosowej.
 * @returns Wartość logiczna informująca, czy sesja jest nadal aktywna.
 */
function isActive(session: VoiceSession): boolean {
  return !ENDED.includes(session.state);
}

/**
 * Łącze pojedynczej sesji głosowej.
 *
 * Łącze zapisuje stan sesji oraz dziennik jej zdarzeń w obszarze roboczym sesji, zarządza
 * zmianami stanu oraz doręcza zdarzenia klientowi, gdy jest on podłączony.
 */
class VoiceLink {
  readonly session: VoiceSession;
  private readonly context: ToolContext;
  private readonly client: VoiceClientPort | null;
  private sequence = 0;

  /**
   * Tworzy łącze nowej sesji głosowej, nadaje jej identyfikator oraz zapisuje stan początkowy.
   *
   * @param context Kontekst narzędzia udostępniający obszar roboczy sesji oraz zegar.
   * @param kind Rodzaj sesji głosowej.
   * @param voice Identyfikator głosu stosowanego w sesji.
   * @param client Port klienta sesji głosowej albo wartość `null`, gdy klient nie jest podłączony.
   */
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

  /** Informuje, czy do łącza podłączony jest klient odbierający zdarzenia. */
  get connected(): boolean {
    return this.client !== null;
  }

  /**
   * Zmienia stan sesji i utrwala go, zachowując stan zakończony poleceniem zatrzymania.
   *
   * @param next Nowy stan sesji głosowej.
   * @returns Brak wartości; funkcja utrwala stan oraz zgłasza zdarzenie zmiany stanu.
   */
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

  /**
   * Kończy sesję błędem: ustawia stan niepowodzenia z kodem błędu albo stan zatrzymania, gdy
   * wywołanie zostało przerwane.
   *
   * @param code Kod błędu kończącego sesję.
   * @returns Brak wartości; funkcja utrwala stan końcowy sesji.
   */
  fail(code: string): void {
    if (this.context.signal.aborted) return this.state("stopped");
    this.session.error = code;
    this.state("failed");
  }

  /**
   * Zwiększa licznik tur sesji o jeden.
   *
   * @returns Brak wartości; funkcja aktualizuje licznik tur sesji.
   */
  turn(): void {
    this.session.turns += 1;
  }

  /**
   * Wysyła zdarzenie klientowi i dopisuje je do dziennika zdarzeń; w dzienniku dźwięk zapisywany
   * jest jako liczba znaków zamiast treści.
   *
   * @param event Zdarzenie sesji głosowej.
   * @returns Brak wartości; funkcja zapisuje zdarzenie oraz przekazuje je klientowi.
   */
  emit(event: VoiceEvent): void {
    const logged = event.type === "audio" ? { ...event, data: event.data.length } : event;
    appendFileSync(this.context.session.path(AREA, EVENTS_FILE), JSON.stringify({ at: isoStamp(this.context.clock.now()), ...logged }) + "\n");
    this.client?.emit(event);
  }

  /**
   * Zwraca kolejny numer sekwencyjny zdarzeń sesji.
   *
   * @returns Kolejna wartość licznika sekwencyjnego.
   */
  nextSequence(): number {
    this.sequence += 1;
    return this.sequence;
  }
}

export { EVENTS_FILE, STATE_FILE, VoiceLink, isActive, loadVoiceState, saveVoiceState };
export type { VoiceKind, VoiceSession, VoiceStateFile };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
