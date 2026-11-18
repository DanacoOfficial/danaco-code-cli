// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hook trybów pracy może włączyć ciszę czatu w pliku `chat-gate.json`; wtedy tekst modelu nie
// trafia do klienta, a wywołania narzędzi przechodzą, tak jak w przekaźniku launchera.

import { readFileSync, statSync } from "node:fs";

interface GateState {
  silent?: boolean;
  reply_until?: number;
}

// Plik jest czytany ponownie tylko po zmianie czasu modyfikacji; błąd odczytu oznacza brak ciszy.
class ChatGate {
  private checked = Number.NEGATIVE_INFINITY;
  private mtime: number | undefined;
  private data: GateState = {};

  constructor(
    private readonly path: string,
    private readonly now: () => number,
    private readonly monotonic: () => number,
    private readonly checkMs: number,
  ) {}

  private refresh(): void {
    const moment = this.monotonic();
    if (moment - this.checked < this.checkMs) return;
    this.checked = moment;
    let mtime: number;
    try {
      mtime = statSync(this.path).mtimeMs;
    } catch {
      this.mtime = undefined;
      this.data = {};
      return;
    }
    if (mtime === this.mtime) return;
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path, "utf8"));
      this.data = typeof parsed === "object" && parsed !== null ? (parsed as GateState) : {};
      this.mtime = mtime;
    } catch {
      return;
    }
  }

  /** Okno odpowiedzi na wiadomość Danaco Official (`reply_until`, sekundy epoki) znosi ciszę. */
  closed(): boolean {
    if (!this.path) return false;
    this.refresh();
    if (!this.data.silent) return false;
    const until = this.data.reply_until;
    return !(typeof until === "number" && this.now() / 1000 <= until);
  }
}

type Row = Record<string, unknown>;

/**
 * Blok tekstu rozpoczęty w ciszy pozostaje ukryty do końca, nawet gdy cisza się skończy w trakcie,
 * żeby klient nie dostał przyrostów bloku bez jego początku. Zwraca `undefined`, gdy wiersz znika.
 */
function createChatFilter(gate: ChatGate): (row: Row) => Row | undefined {
  const hidden = new Set<unknown>();
  return (row) => {
    if (row.type === "stream_event") {
      const event = (row.event ?? {}) as Row;
      const continues = event.type === "content_block_delta" || event.type === "content_block_stop";
      if (hidden.has(event.index) && continues) {
        if (event.type === "content_block_stop") hidden.delete(event.index);
        return undefined;
      }
      const block = (event.content_block ?? {}) as Row;
      if (event.type === "content_block_start" && block.type === "text" && gate.closed()) {
        hidden.add(event.index);
        return undefined;
      }
      return row;
    }
    if (row.type === "result") {
      const text = typeof row.result === "string" && row.result !== "";
      return text && gate.closed() ? { ...row, result: "" } : row;
    }
    if (row.type !== "assistant") return row;
    const message = row.message as { content?: unknown } | undefined;
    if (!Array.isArray(message?.content) || !gate.closed()) return row;
    const kept = message.content.filter((block: Row) => block?.type !== "text");
    if (kept.length === message.content.length) return row;
    return kept.length > 0 ? { ...row, message: { ...message, content: kept } } : undefined;
  };
}

export { ChatGate, createChatFilter };
