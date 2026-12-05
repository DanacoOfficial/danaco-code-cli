// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/transcript.ts
// Responsibility:   moduł zapisuje przebieg rozmowy pętli do transkryptu sesji, rozpoznając wiadomości historii po tożsamości obiektu oraz liczbie bloków, zapisując odpowiedzi modelu wraz z identyfikatorem żądania i wyniki narzędzi bezpośrednio po wykonaniu, a także końce tur oraz granice kompakcji.
// Dependencies:     moduł korzysta z node:crypto, modułu shared, warstwy sdk, modułów loop, turns i signals oraz z warstwy session.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { randomUUID } from "node:crypto";
import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import type { ContentBlockParam, Message, MessageParam, ToolResultBlockParam } from "@danaco-code-cli/sdk/types.ts";
import { toParam, toolResult } from "./loop.ts";
import type { ToolCall, ToolOutcome } from "./loop.ts";
import type { TurnRecord } from "./turns.ts";
import type { TurnEndSignal, TurnStartSignal } from "./signals.ts";
import { blockCount, chainItems, contentBlocks, contentText } from "../session/entries.ts";
import type { TranscriptChain } from "../session/entries.ts";
import type { SessionLedger } from "../session/kernel.ts";
import type { CompactedConversation, CutReason, LoadedTranscript, MessageAnchor, TurnEnd, UserEntry } from "../session/types.ts";

/** Odpowiedź modelu oczekująca na zapis wraz z identyfikatorem żądania oraz znacznikiem zapisania. */
interface PendingReply {
  message: Message;
  requestId: string;
  written: boolean;
}

/** Wyniki narzędzi zapisane przed wejściem do historii wiadomości `user`, która je zawiera. */
interface WrittenResults {
  anchor: MessageAnchor;
  blocks: ToolResultBlockParam[];
}

function hasToolResult(message: MessageParam): boolean {
  return typeof message.content !== "string" && message.content.some((block) => block.type === "tool_result");
}

/** Koniec tury przez kontrolę kontekstu (blokada, wyłącznik, `prompt is too long`) zapisuje się jako `failed`. */
function turnEnd(end: TurnEndSignal["end"]): TurnEnd {
  return end === "completed" || end === "max_turns" || end === "aborted" ? end : "failed";
}

function sameContent(reply: Message, message: MessageParam): boolean {
  return JSON.stringify(reply.content.map(toParam)) === JSON.stringify(message.content);
}

/** Wiadomości zapisane są rozpoznawane po obiekcie; wiadomość usunięta z historii przesuwa liść łańcucha. */
class TranscriptRecorder {
  readonly #chain: TranscriptChain;
  readonly #ledger: SessionLedger;
  readonly #tracked = new WeakMap<MessageParam, MessageAnchor>();
  readonly #turnIds = new Map<number, string>();
  #history: MessageParam[] = [];
  #turns: readonly TurnRecord[] = [];
  #reply: PendingReply | undefined;
  #results: WrittenResults | undefined;
  #deliveryStart: MessageParam | undefined;
  #openTurn: string | undefined;
  #promptId: string | undefined;
  /** Liczba bloków kontynuacji tury przerwanej czekających na zapis; `undefined` poza turą kontynuacji. */
  #continuation: number | undefined;

  constructor(chain: TranscriptChain, ledger: SessionLedger, restored?: LoadedTranscript) {
    this.#chain = chain;
    this.#ledger = ledger;
    if (restored !== undefined) this.#adopt(restored, restored.messages);
  }

  /** Liść przechodzi na gałąź `restored`; wiadomości `messages` historii odpowiadają jej wiadomościom w tej samej kolejności. */
  restore(restored: LoadedTranscript, messages: readonly MessageParam[]): void {
    this.#chain.switchTo(chainItems(restored), "restore");
    this.#adopt(restored, messages);
  }

  /** Dopasowuje zapisane wiadomości do bieżącej historii, odcina rozbieżny koniec i zapisuje nowe wiadomości. */
  sync(history: MessageParam[], turns: readonly TurnRecord[]): void {
    this.#history = history;
    this.#turns = turns;
    const matched = this.#matched(history);
    this.#trim(matched.position);
    const last = history[matched.count - 1];
    if (last !== undefined) this.#extend(last);
    for (let index = matched.count; index < history.length; index++) {
      const message = history[index];
      if (message !== undefined) this.#write(message, index);
    }
  }

  /** Otwiera turę: nadaje identyfikator promptu, ustala źródło i liczbę bloków kontynuacji oraz synchronizuje zapis. */
  turnStarted(signal: TurnStartSignal, history: MessageParam[], turns: readonly TurnRecord[]): void {
    this.#promptId = randomUUID();
    this.#deliveryStart = signal.origin === "delivery" ? history.at(-1) : undefined;
    this.#continuation = signal.continuation;
    this.sync(history, turns);
    this.#continuation = undefined;
    this.#openTurn = this.#turnIds.get(signal.turn);
    if (this.#openTurn !== undefined) this.#ledger.begin(this.#openTurn);
  }

  /** Zamyka turę: synchronizuje zapis, dopisuje wpis o czasie trwania oraz domyka turę w rejestrze sesji. */
  turnEnded(signal: TurnEndSignal, history: MessageParam[], turns: readonly TurnRecord[]): void {
    this.sync(history, turns);
    const record = turns.find((turn) => turn.number === signal.turn);
    const durationMs = Math.max(0, signal.at - (record?.startedAt ?? signal.at));
    this.#chain.append({ type: "system", subtype: "turn_duration", turn: signal.turn, end: turnEnd(signal.end), durationMs, messageCount: history.length }, "system");
    this.#ledger.end(this.#openTurn, signal.turn);
  }

  /** Odpowiedź trafia do historii po zdarzeniu, dlatego czeka na zapis z identyfikatorem żądania. */
  responded(message: Message, requestId: string, history: MessageParam[], turns: readonly TurnRecord[]): void {
    this.sync(history, turns);
    this.#reply = { message, requestId, written: false };
    this.#ledger.attach(this.#openTurn, requestId);
  }

  /**
   * Wynik narzędzia trafia do pliku od razu jako wpis `user`, zanim pętla wyśle kolejne żądanie; kolejne
   * wyniki tej samej odpowiedzi są dalszymi wpisami tej samej wiadomości.
   */
  toolFinished(call: ToolCall, outcome: ToolOutcome): void {
    const block = toolResult(call, outcome);
    const assistant = [...this.#chain.items].reverse().find((item) => item.role === "assistant");
    const fields = { type: "user" as const, message: { role: "user" as const, content: [block] }, ...this.#prompt(), ...(assistant === undefined ? {} : { sourceToolAssistantUUID: assistant.uuid }) };
    const written = this.#results;
    if (written === undefined) {
      const uuid = this.#chain.append(fields, "message").uuid;
      this.#results = { anchor: { first: uuid, last: uuid, blocks: 1 }, blocks: [block] };
      return;
    }
    written.anchor.last = this.#chain.append(fields, "extension").uuid;
    written.anchor.blocks += 1;
    written.blocks.push(block);
  }

  /**
   * Historia jest już zastąpiona wynikiem kompakcji; odpowiedź sprzed niej idzie z pamięci. Po granicy
   * nowy łańcuch dostaje streszczenie i wiadomości zachowane dosłownie, z początkami tur po przeindeksowaniu.
   */
  compacted(outcome: CompactedConversation): void {
    this.#flush();
    this.#results = undefined;
    const { trigger, preTokens, messagesSummarized } = outcome.boundary.compactMetadata;
    this.#chain.compactBoundary({ trigger: trigger === "manual" ? "manual" : "auto", preTokens, messagesSummarized });
    this.#history.forEach((message, index) => {
      if (message === outcome.summary) this.#track(message, this.#chain.append({ type: "user", message, isCompactSummary: true }, "message").uuid);
      else this.#write(message, index);
    });
    this.#ledger.compacted(this.#openTurn);
  }

  /** Odcina łańcuch transkryptu do wskazanego liścia z podanym powodem. */
  cut(leafUuid: string, reason: CutReason): void {
    const position = this.#chain.position(leafUuid);
    if (position === undefined) throw new DanacoError("ERR_ENGINE_SESSION", `The entry ${leafUuid} is not in the conversation chain.`);
    this.#chain.cutTo(position, reason);
  }

  #matched(history: readonly MessageParam[]): { count: number; position: number } {
    let position = -1;
    let count = 0;
    for (const message of history) {
      const anchor = this.#tracked.get(message);
      const at = anchor === undefined ? undefined : this.#chain.position(anchor.last);
      if (at === undefined || at <= position) break;
      position = at;
      count++;
    }
    return { count, position };
  }

  /** Liść zostaje po ostatniej zachowanej wiadomości, zapisanych po niej wynikach narzędzi i wpisach `system`. */
  #trim(position: number): void {
    const items = this.#chain.items;
    let leaf = this.#resultsEnd(position);
    while (items[leaf + 1]?.kind === "system") leaf++;
    if (leaf < items.length - 1) this.#chain.cutTo(leaf, "rewind");
  }

  /** Pozycja ostatniego wyniku zapisanego tuż po wiadomości `position`; wyniki w innym miejscu przestają czekać. */
  #resultsEnd(position: number): number {
    const written = this.#results;
    const first = written === undefined ? undefined : this.#chain.position(written.anchor.first);
    const last = written === undefined ? undefined : this.#chain.position(written.anchor.last);
    const between = first === undefined ? [] : this.#chain.items.slice(position + 1, first);
    if (first === undefined || last === undefined || first <= position || between.some((item) => item.kind !== "system")) {
      this.#results = undefined;
      return position;
    }
    return last;
  }

  /** Wiadomość `user` z wynikami zapisanymi wcześniej przejmuje ich wpisy; dalsze bloki są rozszerzeniem. */
  #adoptResults(message: MessageParam): boolean {
    const written = this.#results;
    if (written === undefined || message.role !== "user") return false;
    const blocks = contentBlocks(message.content);
    if (JSON.stringify(blocks.slice(0, written.blocks.length)) !== JSON.stringify(written.blocks)) return false;
    this.#results = undefined;
    this.#tracked.set(message, { ...written.anchor });
    this.#extend(message);
    return true;
  }

  #prompt(): Pick<UserEntry, "promptId"> {
    return this.#promptId === undefined ? {} : { promptId: this.#promptId };
  }

  #extend(message: MessageParam): void {
    const anchor = this.#tracked.get(message);
    if (anchor === undefined || message.role !== "user") return;
    const blocks = contentBlocks(message.content);
    if (blocks.length <= anchor.blocks) return;
    const added = blocks.slice(anchor.blocks);
    const continued = added.slice(0, this.#continuation ?? 0);
    if (continued.length > 0) anchor.last = this.#appendExtension(continued, { origin: { kind: "auto-continuation" }, isMeta: true });
    if (added.length > continued.length) anchor.last = this.#appendExtension(added.slice(continued.length), this.#continuation === undefined ? { origin: { kind: "task-notification" } } : {});
    anchor.blocks = blocks.length;
  }

  /** Wpis `user` z blokami dodanymi do zapisanej wiadomości; tekst Operatora dołączony do kontynuacji nie ma źródła. */
  #appendExtension(content: ContentBlockParam[], source: Pick<UserEntry, "origin" | "isMeta">): string {
    return this.#chain.append({ type: "user", message: { role: "user", content }, ...this.#prompt(), ...source }, "extension").uuid;
  }

  #write(message: MessageParam, index: number): void {
    if (message.role === "assistant") return this.#writeAssistant(message);
    const record = this.#turns.find((turn) => turn.index === index);
    if (record !== undefined) return this.#writeTurnStart(message, record);
    if (this.#adoptResults(message)) return;
    this.#track(message, this.#chain.append({ type: "user", message, ...this.#prompt(), ...this.#userSource(message) }, "message").uuid);
  }

  #userSource(message: MessageParam): Pick<UserEntry, "origin" | "sourceToolAssistantUUID"> {
    if (!hasToolResult(message)) return message === this.#deliveryStart ? { origin: { kind: "task-notification" } } : {};
    const assistant = [...this.#chain.items].reverse().find((item) => item.role === "assistant");
    return assistant === undefined ? {} : { sourceToolAssistantUUID: assistant.uuid };
  }

  /** Wiadomość Operatora poprzedza wpis `file-history-snapshot` z punktem kontrolnym sprzed tury. */
  #writeTurnStart(message: MessageParam, record: TurnRecord): void {
    const uuid = randomUUID();
    const operator = record.message !== "";
    if (operator) this.#chain.snapshot(uuid, record.number);
    const text = contentText(message.content) === record.message ? {} : { operatorText: record.message };
    const origin = operator ? { kind: "human" as const } : { kind: "task-notification" as const };
    this.#chain.append({ type: "user", message, turn: record.number, ...this.#prompt(), origin, ...text }, "message", uuid);
    this.#track(message, uuid);
    this.#turnIds.set(record.number, uuid);
  }

  #writeAssistant(message: MessageParam): void {
    const reply = this.#reply;
    const full = reply !== undefined && !reply.written && sameContent(reply.message, message);
    if (full) reply.written = true;
    const fields = full ? { message: reply.message, requestId: reply.requestId } : { message };
    this.#track(message, this.#chain.append({ type: "assistant", ...fields }, "message").uuid);
  }

  #flush(): void {
    const reply = this.#reply;
    if (reply === undefined || reply.written) return;
    reply.written = true;
    this.#chain.append({ type: "assistant", message: reply.message, requestId: reply.requestId }, "message");
  }

  #adopt(restored: LoadedTranscript, messages: readonly MessageParam[]): void {
    messages.forEach((message, index) => {
      const anchor = restored.anchors[index];
      if (anchor !== undefined) this.#tracked.set(message, { ...anchor });
    });
    restored.turns.forEach((turn, index) => {
      const id = restored.turnIds[index];
      if (id !== undefined) this.#turnIds.set(turn.number, id);
    });
  }

  #track(message: MessageParam, uuid: string): void {
    this.#tracked.set(message, { first: uuid, last: uuid, blocks: blockCount(message) });
  }
}

export { TranscriptRecorder };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
