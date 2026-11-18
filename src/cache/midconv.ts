// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wiadomości systemowych w środku rozmowy. Odpowiada za odwzorowanie reguł
// pierwowzoru dla wpisów api_system: sufiks efemeryczny staje się osobną wiadomością
// systemową czyszczoną przy następnej wiadomości użytkownika, puste wpisy bez zmian
// narzędzi są pomijane, a wpisy efemeryczne tracą treść.

import type { TranscriptEntry } from "./placement.ts";

// --- Wynik przepisania wpisów ---
/** Wynik przepisania: wpisy po zmianach, teksty czyszczone po indeksie i indeksy do pominięcia. */
interface MidConversationRewrite {
  entries: TranscriptEntry[];
  clearAtAfter: Map<number, string>;
  dropBase: Set<number>;
}

/** Wiadomość systemowa czyszczona przy następnej wiadomości użytkownika. */
interface ClearAtSystemMessage {
  role: "system";
  content: string;
  clear_at: "next_user_message";
}

/**
 * Przepisuje wpisy api_system: treść efemeryczna albo sufiks (gdy włączone albo wpis jest
 * przypomnieniem spoza ostatniego indeksu) trafia do mapy czyszczenia, wpis efemeryczny
 * traci treść, a wpis z pustą treścią bez zmian narzędzi idzie do pominięcia. Brak wpisów
 * do zmiany daje undefined.
 */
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

/**
 * Składa listę drutu: pomija indeksy z dropBase, a po wpisie z tekstem czyszczonym dokłada
 * wiadomość systemową clear_at; zwraca też odwzorowanie indeksów wejścia na indeksy drutu.
 */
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
