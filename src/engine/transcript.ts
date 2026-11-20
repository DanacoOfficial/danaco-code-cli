// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zapis rozmowy pętli do transkryptu sesji: wiadomości historii rozpoznawane po tożsamości obiektu
// i liczbie bloków, odpowiedzi modelu z identyfikatorem żądania, końce tur i kompakcja.

import { randomUUID } from "node:crypto";
import { DanacoError } from "../shared/index.ts";
import type { ContentBlockParam, Message, MessageParam, ToolResultBlockParam } from "../sdk/types.ts";
import { toParam, toolResult } from "./loop.ts";
import type { ToolCall, ToolOutcome } from "./loop.ts";
import type { TurnRecord } from "./turns.ts";
import type { TurnEndSignal, TurnStartSignal } from "./signals.ts";
import { blockCount, chainItems, contentBlocks, contentText } from "../session/entries.ts";
import type { TranscriptChain } from "../session/entries.ts";
import type { SessionLedger } from "../session/kernel.ts";
import type { CutReason, LoadedTranscript, MessageAnchor, UserEntry } from "../session/types.ts";

interface PendingReply {
  message: Message;
  requestId: string;
  written: boolean;
}

function hasToolResult(message: MessageParam): boolean {
  return typeof message.content !== "string" && message.content.some((block) => block.type === "tool_result");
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
  #results: ToolResultBlockParam[] = [];
  #deliveryStart: MessageParam | undefined;
  #openTurn: string | undefined;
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

  turnStarted(signal: TurnStartSignal, history: MessageParam[], turns: readonly TurnRecord[]): void {
    this.#deliveryStart = signal.origin === "delivery" ? history.at(-1) : undefined;
    this.#continuation = signal.continuation;
    this.sync(history, turns);
    this.#continuation = undefined;
    this.#openTurn = this.#turnIds.get(signal.turn);
    if (this.#openTurn !== undefined) this.#ledger.begin(this.#openTurn);
  }

  turnEnded(signal: TurnEndSignal, history: MessageParam[], turns: readonly TurnRecord[]): void {
    this.sync(history, turns);
    this.#results = [];
    const record = turns.find((turn) => turn.number === signal.turn);
    const durationMs = Math.max(0, signal.at - (record?.startedAt ?? signal.at));
    this.#chain.append({ type: "system", subtype: "turn_duration", turn: signal.turn, end: signal.end, durationMs, messageCount: history.length }, "system");
    this.#ledger.end(this.#openTurn, signal.turn);
  }

  /** Odpowiedź trafia do historii po zdarzeniu, dlatego czeka na zapis z identyfikatorem żądania. */
  responded(message: Message, requestId: string, history: MessageParam[], turns: readonly TurnRecord[]): void {
    this.sync(history, turns);
    this.#results = [];
    this.#reply = { message, requestId, written: false };
    this.#ledger.attach(this.#openTurn, requestId);
  }

  toolFinished(call: ToolCall, outcome: ToolOutcome): void {
    this.#results.push(toolResult(call, outcome));
  }

  /** Historia jest już zastąpiona streszczeniem; odpowiedź i wyniki narzędzi sprzed niej idą z pamięci. */
  compacted(preTokens: number): void {
    this.#flush();
    const summarized = this.#chain.items.filter((item) => item.kind === "message").length;
    this.#chain.compactBoundary(preTokens, summarized);
    const summary = this.#history[0];
    if (summary !== undefined) this.#track(summary, this.#chain.append({ type: "user", message: summary, isCompactSummary: true }, "message").uuid);
    this.#ledger.compacted(this.#openTurn);
  }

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

  /** Liść zostaje po ostatniej zachowanej wiadomości i następujących po niej wpisach `system`. */
  #trim(position: number): void {
    const items = this.#chain.items;
    let leaf = position;
    while (items[leaf + 1]?.kind === "system") leaf++;
    if (leaf < items.length - 1) this.#chain.cutTo(leaf, "rewind");
  }

  #extend(message: MessageParam): void {
    const anchor = this.#tracked.get(message);
    if (anchor === undefined || message.role !== "user") return;
    const blocks = contentBlocks(message.content);
    if (blocks.length <= anchor.blocks) return;
    const added = blocks.slice(anchor.blocks);
    const continued = added.slice(0, this.#continuation ?? 0);
    if (continued.length > 0) anchor.last = this.#appendExtension(continued, { origin: "continuation", isMeta: true });
    if (added.length > continued.length) anchor.last = this.#appendExtension(added.slice(continued.length), this.#continuation === undefined ? { origin: "delivery" } : {});
    anchor.blocks = blocks.length;
  }

  /** Wpis `user` z blokami dodanymi do zapisanej wiadomości; tekst Operatora dołączony do kontynuacji nie ma źródła. */
  #appendExtension(content: ContentBlockParam[], source: Pick<UserEntry, "origin" | "isMeta">): string {
    return this.#chain.append({ type: "user", message: { role: "user", content }, ...source }, "extension").uuid;
  }

  #write(message: MessageParam, index: number): void {
    if (message.role === "assistant") return this.#writeAssistant(message);
    const record = this.#turns.find((turn) => turn.index === index);
    if (record !== undefined) return this.#writeTurnStart(message, record);
    this.#track(message, this.#chain.append({ type: "user", message, ...this.#userSource(message) }, "message").uuid);
  }

  #userSource(message: MessageParam): Pick<UserEntry, "origin" | "sourceToolAssistantUUID"> {
    if (!hasToolResult(message)) return message === this.#deliveryStart ? { origin: "delivery" } : {};
    const assistant = [...this.#chain.items].reverse().find((item) => item.role === "assistant");
    return assistant === undefined ? {} : { sourceToolAssistantUUID: assistant.uuid };
  }

  /** Wiadomość Operatora poprzedza wpis `file-history-snapshot` z punktem kontrolnym sprzed tury. */
  #writeTurnStart(message: MessageParam, record: TurnRecord): void {
    const uuid = randomUUID();
    const operator = record.message !== "";
    if (operator) this.#chain.snapshot(uuid, record.number);
    const text = contentText(message.content) === record.message ? {} : { operatorText: record.message };
    this.#chain.append({ type: "user", message, turn: record.number, origin: operator ? "operator" : "delivery", ...text }, "message", uuid);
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
    if (reply !== undefined && !reply.written) {
      reply.written = true;
      this.#chain.append({ type: "assistant", message: reply.message, requestId: reply.requestId }, "message");
    }
    const last = [...this.#chain.items].reverse().find((item) => item.kind !== "system");
    if (this.#results.length > 0 && last?.role === "assistant") {
      this.#chain.append({ type: "user", message: { role: "user", content: this.#results }, sourceToolAssistantUUID: last.uuid }, "message");
    }
    this.#results = [];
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
