// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Sterowanie rozmową dla narzędzia SessionRewind i przewijania sesji: tury, zatrzymanie, odcięcie i
// przywrócenie końca rozmowy. Odcięta część zostaje w transkrypcie poza łańcuchem; gałąź wskazuje
// identyfikator liścia łańcucha sprzed odcięcia.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MessageParam } from "../sdk/types.ts";
import type { ConversationCut, TurnDriver, TurnRecord } from "./turns.ts";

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

/**
 * `leaf` podaje liść łańcucha przed odcięciem albo `null` bez zapisu rozmowy; `cut` zapisuje odcięcie, a
 * `restore` przestawia liść na gałąź, której wiadomości `messages` wróciły do historii.
 */
interface ConversationLedger {
  leaf(): string | null;
  cut(cut: ConversationCut): void;
  chain(leaf: string): { messages: MessageParam[]; turns: TurnRecord[] } | undefined;
  restore(leaf: string, messages: readonly MessageParam[]): void;
}

interface ConversationOptions {
  driver: TurnDriver;
  ledger: ConversationLedger;
  /** Katalog sesji; gałęzie sesji zapisanych w `history.json` leżą w jego podkatalogu `branches`. */
  dir(): string;
  inject(message: string): void;
}

const LEGACY_BRANCHES = "branches";
const controls = new Map<string, ConversationControl>();

/** Odcięta część rozmowy sesji sprzed transkryptu JSONL, wskazana w rejestrze prób SessionRewind. */
function legacyBranch(dir: string, branch: string): ConversationCut | undefined {
  if (!branch.startsWith(join(dir, LEGACY_BRANCHES) + "/")) return undefined;
  try {
    const cut = JSON.parse(readFileSync(branch, "utf8")) as Partial<ConversationCut>;
    return typeof cut.index === "number" && Array.isArray(cut.messages) && Array.isArray(cut.turns) ? (cut as ConversationCut) : undefined;
  } catch {
    return undefined;
  }
}

function restoreLegacy(options: ConversationOptions, kept: ConversationCut): { restored: boolean; branch: string | null } {
  if (kept.index > options.driver.length) return { restored: false, branch: null };
  const replaced = options.ledger.leaf();
  options.ledger.cut(options.driver.cut(kept.index));
  options.driver.graft(kept);
  return { restored: true, branch: replaced };
}

function restoreLeaf(options: ConversationOptions, leaf: string): { restored: boolean; branch: string | null } {
  const chain = options.ledger.chain(leaf);
  if (chain === undefined) return { restored: false, branch: null };
  const replaced = options.ledger.leaf();
  options.driver.cut(0);
  options.driver.graft({ index: 0, messages: chain.messages, turns: chain.turns });
  options.ledger.restore(leaf, chain.messages);
  return { restored: true, branch: replaced };
}

function createConversation(options: ConversationOptions): ConversationControl {
  return {
    turns: () => options.driver.turns().map(({ number, message, startedAt, endedAt }) => ({ number, message, startedAt, endedAt })),
    stop: (reason) => options.driver.interrupt(reason),
    async truncate(turn) {
      const branch = options.ledger.leaf();
      const cut = options.driver.truncate(turn);
      if (cut === undefined) return { branch: null, removed: 0 };
      options.ledger.cut(cut);
      return { branch, removed: cut.turns.length };
    },
    async inject(message) {
      options.inject(message);
    },
    async restore(branch) {
      const legacy = legacyBranch(options.dir(), branch);
      return legacy === undefined ? restoreLeaf(options, branch) : restoreLegacy(options, legacy);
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
export type { ConversationControl, ConversationLedger, ConversationOptions, ConversationTurn };
