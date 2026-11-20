// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Migracja zapisu `history.json` w wersji 1 albo 2 do wpisów transkryptu JSONL przy pierwszym wznowieniu.

import { readFileSync } from "node:fs";
import { DanacoError } from "../shared/index.ts";
import type { MessageParam } from "../sdk/types.ts";
import type { TurnRecord } from "../engine/turns.ts";
import { TranscriptChain, contentText } from "./entries.ts";
import type { ConversationFields } from "./entries.ts";
import type { TranscriptEntry } from "./types.ts";

const LEGACY_FILE = "history.json";
// Wersja 2 dokłada do wersji 1 tytuł sesji i metadane łańcucha; łańcuch transkryptu powstaje od nowa.
const LEGACY_VERSIONS: readonly number[] = [1, 2];

interface LegacyHistory {
  version: number;
  sessionId?: string;
  model?: string;
  cwd?: string;
  savedAt?: string;
  title?: string;
  messages: MessageParam[];
  turns?: TurnRecord[];
}

function readLegacyHistory(path: string): LegacyHistory {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf-8"));
  } catch (failure) {
    throw new DanacoError("ERR_ENGINE_RESUME", `No saved conversation could be read from ${path}.`, { cause: failure });
  }
  const history = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Partial<LegacyHistory>;
  if (typeof history.version !== "number" || !LEGACY_VERSIONS.includes(history.version) || !Array.isArray(history.messages)) {
    throw new DanacoError("ERR_ENGINE_RESUME", `The saved conversation in ${path} has an unsupported format.`);
  }
  return history as LegacyHistory;
}

function turnFields(message: MessageParam, record: TurnRecord): ConversationFields {
  const differs = contentText(message.content) !== record.message;
  return {
    type: "user",
    message,
    turn: record.number,
    origin: { kind: record.message === "" ? "task-notification" : "human" },
    ...(differs ? { operatorText: record.message } : {}),
  };
}

function hasToolResult(message: MessageParam): boolean {
  return typeof message.content !== "string" && message.content.some((block) => block.type === "tool_result");
}

class LegacyWriter {
  readonly chain: TranscriptChain;
  #lastAssistant: string | undefined;

  constructor(chain: TranscriptChain) {
    this.chain = chain;
  }

  ended(record: TurnRecord | undefined, messageCount: number): void {
    if (record === undefined || record.endedAt === null) return;
    const durationMs = Math.max(0, record.endedAt - record.startedAt);
    this.chain.append({ type: "system", subtype: "turn_duration", turn: record.number, end: "completed", durationMs, messageCount }, "system");
  }

  message(message: MessageParam, record: TurnRecord | undefined, summary: boolean): void {
    if (message.role === "assistant") {
      this.#lastAssistant = this.chain.append({ type: "assistant", message }, "message").uuid;
      return;
    }
    if (record !== undefined) {
      this.chain.append(turnFields(message, record), "message");
      return;
    }
    const source = hasToolResult(message) && this.#lastAssistant !== undefined ? { sourceToolAssistantUUID: this.#lastAssistant } : {};
    this.chain.append({ type: "user", message, ...(summary ? { isCompactSummary: true as const } : {}), ...source }, "message");
  }
}

/** Tury usunięte z historii przez kompakcję trafiają przed granicę kompakcji, a pierwsza wiadomość jest streszczeniem. */
function writeCompactedTurns(writer: LegacyWriter, turns: readonly TurnRecord[]): boolean {
  const compacted = turns.filter((record) => record.index === null);
  if (compacted.length === 0) return false;
  for (const record of compacted) {
    writer.message({ role: "user", content: record.message }, record, false);
    writer.ended(record, 0);
  }
  writer.chain.compactBoundary({ trigger: "auto", preTokens: 0, messagesSummarized: compacted.length });
  return true;
}

/** Wpisy transkryptu odpowiadające zapisowi `history.json`; znaczniki czasu równe `savedAt`. */
function migratedEntries(history: LegacyHistory, sessionId: string, cwd: string): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  const savedAt = Date.parse(history.savedAt ?? "");
  const now = Number.isFinite(savedAt) ? savedAt : Date.now();
  const context = { sessionId, cwd: history.cwd ?? cwd, now: () => now };
  const writer = new LegacyWriter(new TranscriptChain(context, { append: (written) => void entries.push(...written) }));
  const model = history.model ?? "";
  writer.chain.append({ type: "system", subtype: "session_start", transition: "migrated", model, source: LEGACY_FILE }, "system");
  const turns = history.turns ?? [];
  const compacted = writeCompactedTurns(writer, turns);
  let current: TurnRecord | undefined;
  history.messages.forEach((message, index) => {
    const record = turns.find((turn) => turn.index === index);
    if (record !== undefined) {
      writer.ended(current, index);
      current = record;
    }
    writer.message(message, record, compacted && index === 0);
  });
  writer.ended(current, history.messages.length);
  if (model !== "") writer.chain.metadata({ type: "model", model });
  if (typeof history.title === "string" && history.title !== "") writer.chain.metadata({ type: "custom-title", customTitle: history.title, source: "hook" });
  return entries;
}

export { LEGACY_FILE, migratedEntries, readLegacyHistory };
export type { LegacyHistory };
