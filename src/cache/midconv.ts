// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wiadomości systemowe w środku rozmowy (wpisy api_system), zgodnie z regułami pierwowzoru. Sufiks
// efemeryczny staje się osobną wiadomością, czyszczoną przy następnej wiadomości użytkownika.

import type { TranscriptEntry } from "./placement.ts";

interface MidConversationRewrite {
  entries: TranscriptEntry[];
  clearAtAfter: Map<number, string>;
  dropBase: Set<number>;
}

interface ClearAtSystemMessage {
  role: "system";
  content: string;
  clear_at: "next_user_message";
}

/** Wpis efemeryczny traci treść, a pusty wpis bez zmian narzędzi jest pomijany. */
function rewriteMidConversation(entries: readonly TranscriptEntry[], enabled: boolean): MidConversationRewrite | undefined {
  const last = entries.length - 1;
  const clearAtAfter = new Map<number, string>();
  const dropBase = new Set<number>();
  let rewritten: TranscriptEntry[] | undefined;
  entries.forEach((entry, index) => {
    if (entry.type !== "api_system") return;
    const suffix = entry.ephemeral === true ? (typeof entry.message.content === "string" ? entry.message.content : undefined) : entry.ephemeralSuffix;
    const reminder = (entry as TranscriptEntry & { reminderFromRecords?: boolean }).reminderFromRecords === true && index !== last;
    if (suffix === undefined || !(enabled || reminder)) return;
    if (enabled && suffix.trim() !== "") clearAtAfter.set(index, suffix);
    const content = entry.ephemeral === true ? "" : typeof entry.message.content === "string" ? entry.message.content : "";
    if (content === "" && !(entry.toolAdditions?.length ?? 0) && !(entry.toolRemovals?.length ?? 0)) dropBase.add(index);
    rewritten ??= [...entries];
    const { ephemeral: _, ephemeralSuffix: __, ...rest } = entry;
    rewritten[index] = { ...rest, message: { ...entry.message, content } };
  });
  return rewritten === undefined ? undefined : { entries: rewritten, clearAtAfter, dropBase };
}

/** Zwraca też odwzorowanie indeksów wejścia na indeksy listy wysyłanej do serwera. */
function toWireWithClearAt<T>(items: readonly T[], rewrite: MidConversationRewrite): { wire: Array<T | ClearAtSystemMessage>; wireIndexOf: number[] } {
  const wire: Array<T | ClearAtSystemMessage> = [];
  const wireIndexOf: number[] = [];
  items.forEach((item, index) => {
    wireIndexOf.push(wire.length);
    if (!rewrite.dropBase.has(index)) wire.push(item);
    const clear = rewrite.clearAtAfter.get(index);
    if (clear !== undefined) wire.push({ role: "system", content: clear, clear_at: "next_user_message" });
  });
  wireIndexOf.push(wire.length);
  return { wire, wireIndexOf };
}

export { rewriteMidConversation, toWireWithClearAt };
export type { ClearAtSystemMessage, MidConversationRewrite };
