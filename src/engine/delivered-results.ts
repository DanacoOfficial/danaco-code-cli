// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wyniki narzędzi natywnych: `tool_result` niesie potwierdzenie `work-N`, a treść stoi w bloku
// `<task-notification>` pod nagłówkiem pracy; zakres treści w historii i jej zastąpienie w miejscu.

import type { ContentBlockParam, MessageParam } from "../sdk/types.ts";

const NOTIFICATION_OPEN = "<task-notification>";
const RECEIPT = /^(work-\d+)\b/;
const HEADING = /^(work-\d+) (\S+)/;
const RESULT_STATE = / \[(?:done|error|stopped|lost)\b[^\]\n]*\]$/;
const BODY_ENDS: readonly string[] = ["\n</task-notification>", "\n[w kolejce pozostało "];

interface DeliveredResult {
  readonly message: number;
  readonly block: number;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

interface Heading {
  start: number;
  end: number;
  result: boolean;
  toolUseId: string;
}

function blocksOf(content: MessageParam["content"]): ContentBlockParam[] {
  return typeof content === "string" ? [] : content;
}

function receipts(history: readonly MessageParam[]): Map<string, { toolUseId: string; tool: string }> {
  const names = new Map<string, string>();
  const work = new Map<string, { toolUseId: string; tool: string }>();
  for (const message of history)
    for (const block of blocksOf(message.content)) {
      if (block.type === "tool_use") names.set(block.id, block.name);
      if (block.type !== "tool_result" || typeof block.content !== "string") continue;
      const id = RECEIPT.exec(block.content)?.[1];
      const tool = names.get(block.tool_use_id);
      if (id !== undefined && tool !== undefined) work.set(id, { toolUseId: block.tool_use_id, tool });
    }
  return work;
}

/** Nagłówki zdarzeń znanych prac; tylko nagłówek wyniku otwiera treść do czyszczenia. */
function headings(text: string, work: ReadonlyMap<string, { toolUseId: string; tool: string }>): Heading[] {
  const found: Heading[] = [];
  for (let start = 0; start < text.length; ) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    const line = text.slice(start, end);
    const match = HEADING.exec(line);
    const known = match === null ? undefined : work.get(match[1] ?? "");
    if (known !== undefined && known.tool === match?.[2]) found.push({ start, end, result: RESULT_STATE.test(line), toolUseId: known.toolUseId });
    if (newline === -1) break;
    start = newline + 1;
  }
  return found;
}

function bodyEnd(text: string, from: number, next: Heading | undefined): number {
  const ends = BODY_ENDS.map((marker) => text.indexOf(marker, from)).filter((index) => index !== -1);
  if (next !== undefined) ends.push(text.slice(next.start - 2, next.start) === "\n\n" ? next.start - 2 : next.start - 1);
  return ends.length === 0 ? text.length : Math.min(...ends);
}

function deliveredResults(history: readonly MessageParam[]): Map<string, DeliveredResult> {
  const work = receipts(history);
  const found = new Map<string, DeliveredResult>();
  if (work.size === 0) return found;
  history.forEach((message, index) => {
    if (message.role !== "user") return;
    blocksOf(message.content).forEach((block, position) => {
      if (block.type !== "text" || !block.text.includes(NOTIFICATION_OPEN)) return;
      const lines = headings(block.text, work);
      lines.forEach((heading, at) => {
        if (!heading.result) return;
        const start = Math.min(heading.end + 1, block.text.length);
        const end = bodyEnd(block.text, start, lines[at + 1]);
        if (end > start) found.set(heading.toolUseId, { message: index, block: position, start, end, text: block.text.slice(start, end) });
      });
    });
  });
  return found;
}

/** Wiadomość zachowuje tożsamość obiektu, więc zapis transkryptu nie traktuje jej jako nowej. */
function replaceDelivered(history: readonly MessageParam[], replacements: ReadonlyMap<string, string>): number {
  const located = [...deliveredResults(history)].filter(([id]) => replacements.has(id));
  located.sort(([, a], [, b]) => a.message - b.message || a.block - b.block || b.start - a.start);
  for (const [id, result] of located) {
    const message = history[result.message]!;
    const content = blocksOf(message.content);
    const block = content[result.block];
    if (block?.type !== "text") continue;
    content[result.block] = { ...block, text: block.text.slice(0, result.start) + (replacements.get(id) ?? "") + block.text.slice(result.end) };
  }
  return located.length;
}

export { deliveredResults, replaceDelivered };
export type { DeliveredResult };
