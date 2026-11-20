// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Sterowanie rozmową dla narzędzia SessionRewind: tury, zatrzymanie, odcięcie i przywrócenie końca rozmowy.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConversationCut, TurnDriver } from "./turns.ts";

interface ConversationTurn {
  number: number;
  message: string;
  startedAt: number;
  endedAt: number | null;
}

/** Kształt zgodny z interfejsem `conversation` narzędzi natywnych. */
interface ConversationControl {
  turns(): readonly ConversationTurn[];
  stop(reason: string): Promise<void>;
  truncate(turn: number): Promise<{ branch: string | null; removed: number }>;
  inject(message: string): Promise<void>;
  restore(branch: string): Promise<{ restored: boolean; branch: string | null }>;
}

interface ConversationOptions {
  driver: TurnDriver;
  /** Katalog sesji; odcięte części rozmowy leżą w jego podkatalogu `branches`. */
  dir(): string;
  /** Przekazuje wiadomość Operatora, która zaczyna nową turę. */
  inject(message: string): void;
  saved(): void;
  now(): number;
}

const BRANCHES_DIRECTORY = "branches";
const controls = new Map<string, ConversationControl>();

function createConversation(options: ConversationOptions): ConversationControl {
  let counter = 0;
  const keep = (cut: ConversationCut): string | null => {
    if (cut.messages.length === 0) return null;
    const directory = join(options.dir(), BRANCHES_DIRECTORY);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, "branch-" + String(options.now()) + "-" + String(++counter) + ".json");
    writeFileSync(path, JSON.stringify(cut), { mode: 0o600 });
    return path;
  };
  const read = (branch: string): ConversationCut | undefined => {
    if (!branch.startsWith(join(options.dir(), BRANCHES_DIRECTORY) + "/")) return undefined;
    try {
      const cut = JSON.parse(readFileSync(branch, "utf8")) as Partial<ConversationCut>;
      return typeof cut.index === "number" && Array.isArray(cut.messages) && Array.isArray(cut.turns) ? (cut as ConversationCut) : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    turns: () => options.driver.turns().map(({ number, message, startedAt, endedAt }) => ({ number, message, startedAt, endedAt })),
    stop: (reason) => options.driver.interrupt(reason),
    async truncate(turn) {
      const cut = options.driver.truncate(turn);
      if (cut === undefined) return { branch: null, removed: 0 };
      const branch = keep(cut);
      options.saved();
      return { branch, removed: cut.turns.length };
    },
    async inject(message) {
      options.inject(message);
    },
    async restore(branch) {
      const kept = read(branch);
      if (kept === undefined || kept.index > options.driver.length) return { restored: false, branch: null };
      const replaced = keep(options.driver.cut(kept.index));
      options.driver.graft(kept);
      options.saved();
      return { restored: true, branch: replaced };
    },
  };
}

function registerConversation(sessionId: string, control: ConversationControl): void {
  controls.set(sessionId, control);
}

function conversationFor(sessionId: string): ConversationControl | undefined {
  return controls.get(sessionId);
}

function releaseConversation(sessionId: string): void {
  controls.delete(sessionId);
}

export { conversationFor, createConversation, registerConversation, releaseConversation };
export type { ConversationControl, ConversationOptions, ConversationTurn };
