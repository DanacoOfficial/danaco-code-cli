// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/events.ts
// Responsibility:   Moduł events.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

type MainEventKind = "turn_start" | "operator_message" | "tool_call" | "tool_result" | "agent_text" | "turn_end";

/** Zdarzenie tury agenta głównego dostarczane na bieżąco przez Code CLI. */
interface MainEvent {
  /** Numer rosnący w obrębie sesji głównej; nadaje go strumień. */
  seq: number;
  at: number;
  turn: number;
  kind: MainEventKind;
  /** To wiadomość Operatora, tekst agenta, wynik narzędzia albo raport końcowy tury (`turn_end`). */
  text?: string;
  tool?: string;
  command?: string;
  call_id?: string;
  input?: Record<string, unknown>;
  /** Skutki uboczne narzędzia; brak przy wywołaniu narzędzia oznacza zdarzenie zmieniające. */
  side_effects?: "read" | "write" | "exec" | "network";
  is_error?: boolean;
  paths?: string[];
  /** To katalog roboczy wywołania; podstawa rozwiązywania ścieżek względnych. */
  cwd?: string;
}

type MainListener = (event: MainEvent) => void;

/** Strumień zdarzeń sesji głównej; `subscribe` zwraca funkcję kończącą subskrypcję. */
interface MainSessionStream {
  subscribe(listener: MainListener): () => void;
}

interface ReadSummary {
  count: number;
  first_seq: number;
  last_seq: number;
  tools: Record<string, number>;
}

interface Batch {
  events: MainEvent[];
  summary: ReadSummary | null;
}

/** Zdarzenie odczytu (skutki `read`); wyłącznie takie wolno streszczać. */
function isReadEvent(event: MainEvent): boolean {
  return (event.kind === "tool_call" || event.kind === "tool_result") && event.side_effects === "read";
}

function isChangingEvent(event: MainEvent): boolean {
  return !isReadEvent(event);
}

const TEXT_FLOOR = 160;

function cut(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, limit) + "…[+" + (text.length - limit) + " zn.]";
}

/** To skrót zachowujący początek i koniec. */
function cutMiddle(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  return text.slice(0, half) + "…[+" + (text.length - 2 * half) + " zn.]…" + text.slice(text.length - half);
}

/** To treść jako dane: bez znaków znaczników zlecenia. */
function inert(text: string): string {
  return text.replace(/</g, "‹").replace(/>/g, "›");
}

const CUT_MARK = /…\[\+\d+ zn\.\]$/;

/** Skraca tekst zdarzenia; zdarzenie już skrócone pozostaje bez zmiany. */
function trimmed(event: MainEvent, textLimit: number): MainEvent {
  if (event.text === undefined || event.text.length <= textLimit) return event;
  if (event.text.length <= textLimit + 24 && CUT_MARK.test(event.text)) return event;
  return { ...event, text: cut(event.text, textLimit) };
}

/** Kolejka zdarzeń z łączeniem: po przekroczeniu limitu najstarsze zdarzenia odczytu przechodzą do streszczenia. */
class EventQueue {
  readonly #limit: number;
  #events: MainEvent[] = [];
  #summary: ReadSummary | null = null;

  constructor(limit: number) {
    this.#limit = Math.max(1, limit);
  }

  get size(): number {
    return this.#events.length;
  }

  get summarized(): number {
    return this.#summary?.count ?? 0;
  }

  push(event: MainEvent): void {
    this.#events.push(event);
    while (this.#events.length > this.#limit) {
      const index = this.#events.findIndex(isReadEvent);
      if (index < 0) return;
      this.#summarize(this.#events.splice(index, 1)[0] as MainEvent);
    }
  }

  #summarize(event: MainEvent): void {
    const summary = this.#summary ?? { count: 0, first_seq: event.seq, last_seq: event.seq, tools: {} };
    summary.count += 1;
    summary.first_seq = Math.min(summary.first_seq, event.seq);
    summary.last_seq = Math.max(summary.last_seq, event.seq);
    const tool = event.tool ?? "?";
    summary.tools[tool] = (summary.tools[tool] ?? 0) + 1;
    this.#summary = summary;
  }

  /** Oddaje wszystko, co napłynęło od poprzedniego pobrania, i opróżnia kolejkę. */
  take(): Batch {
    const batch: Batch = { events: this.#events, summary: this.#summary };
    this.#events = [];
    this.#summary = null;
    return batch;
  }
}

function eventLine(event: MainEvent, textLimit: number): string {
  const head = "#" + event.seq + " t" + event.turn + " " + event.kind;
  const tool = event.tool === undefined ? "" : " " + event.tool + (event.command === undefined ? "" : "." + event.command) + (event.side_effects === undefined ? "" : " [" + event.side_effects + "]");
  const input = event.input === undefined ? "" : " " + inert(cutMiddle(JSON.stringify(event.input), textLimit));
  const paths = event.paths === undefined || event.paths.length === 0 ? "" : " ścieżki: " + inert(event.paths.join(", "));
  const failed = event.is_error === true ? " (błąd)" : "";
  const text = event.text === undefined || event.text === "" ? "" : "\n" + inert(cut(event.text, textLimit));
  return head + tool + failed + input + paths + text;
}

function fittedLimit(batch: Batch, textLimit: number, budget: number): number {
  const fields = batch.events.reduce((sum, event) => sum + (event.text === undefined ? 0 : 1) + (event.input === undefined ? 0 : 1), 0);
  if (fields === 0) return textLimit;
  return Math.min(textLimit, Math.max(TEXT_FLOOR, Math.floor(budget / fields)));
}

/** Po przekroczeniu budżetu skracane są teksty zdarzeń, nie ich lista. */
function renderBatch(batch: Batch, textLimit: number, budget: number = Number.MAX_SAFE_INTEGER): string {
  const limit = fittedLimit(batch, textLimit, budget);
  const lines: string[] = [];
  const summary = batch.summary;
  if (summary !== null) {
    const tools = Object.entries(summary.tools).map(([name, count]) => name + "×" + count);
    lines.push("[streszczono " + summary.count + " zdarzeń odczytu #" + summary.first_seq + "–#" + summary.last_seq + ": " + tools.join(", ") + "]");
  }
  for (const event of batch.events) lines.push(eventLine(event, limit));
  return lines.join("\n");
}

export { TEXT_FLOOR, EventQueue, isReadEvent, isChangingEvent, trimmed, inert, cutMiddle, renderBatch };
export type { MainEventKind, MainEvent, MainListener, MainSessionStream, ReadSummary, Batch };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
