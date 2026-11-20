// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Migawka żądania wysłanego do API: bloki prefiksu z hashem i liczbą tokenów oraz znaczniki
// cache. Migawka ostatniego żądania leży w katalogu sesji, aby wznowienie mogło ją porównać.

import { readFileSync, writeFileSync } from "node:fs";
import type { CacheControl, MessageCreateParams, MessageParam } from "../sdk/types.ts";
import type { Block, BlockInput } from "./block.ts";
import type { Ttl } from "./keys.ts";

type MarkerPlace = "request" | "tools" | "system" | "messages";

interface SnapshotMarker {
  where: MarkerPlace;
  index: number;
  block: number;
  ttl: Ttl;
  scope?: "global";
}

interface RequestSnapshot {
  at: number;
  blocks: Block[];
  markers: SnapshotMarker[];
  estimatedTokens: number;
}

const SNAPSHOT_FILE = "cache-request.json";

/** Treść bez pól `cache_control`, aby przesunięcie znacznika nie zmieniało hasha bloku. */
function unmarked(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) => (key === "cache_control" ? undefined : item));
}

function messageBlocks(messages: readonly MessageParam[]): BlockInput[] {
  let later = messages.filter((message) => message.role === "user").length;
  return messages.map((message, index) => {
    if (message.role === "user") later--;
    return { id: "messages[" + String(index) + "]", kind: "turn", text: unmarked(message), age: Math.max(0, later) };
  });
}

/** Kolejność bloków odpowiada prefiksowi cache: narzędzia, system, wiadomości. */
function blockInputs(params: MessageCreateParams): BlockInput[] {
  const tools: BlockInput[] = params.tools !== undefined && params.tools.length > 0 ? [{ id: "tools", kind: "tool", text: unmarked(params.tools) }] : [];
  const system = typeof params.system === "string" ? [{ type: "text" as const, text: params.system }] : (params.system ?? []);
  const systemBlocks: BlockInput[] = system.map((block, index) => ({ id: "system[" + String(index) + "]", kind: "system", text: unmarked(block.text) }));
  return [...tools, ...systemBlocks, ...messageBlocks(params.messages)];
}

function marker(where: MarkerPlace, index: number, block: number, control: CacheControl): SnapshotMarker {
  const found: SnapshotMarker = { where, index, block, ttl: control.ttl ?? "5m" };
  return control.scope === "global" ? { ...found, scope: "global" } : found;
}

function markersOf(params: MessageCreateParams & { cache_control?: CacheControl }, blockCount: number): SnapshotMarker[] {
  const tools = params.tools ?? [];
  const toolsOffset = tools.length > 0 ? 1 : 0;
  const system = typeof params.system === "string" || params.system === undefined ? [] : params.system;
  const markers: SnapshotMarker[] = [];
  if (params.cache_control !== undefined) markers.push(marker("request", 0, blockCount - 1, params.cache_control));
  tools.forEach((tool, index) => {
    if (tool.cache_control !== undefined) markers.push(marker("tools", index, 0, tool.cache_control));
  });
  system.forEach((block, index) => {
    if (block.cache_control !== undefined) markers.push(marker("system", index, toolsOffset + index, block.cache_control));
  });
  const messagesOffset = toolsOffset + (typeof params.system === "string" ? 1 : system.length);
  params.messages.forEach((message, index) => {
    if (typeof message.content === "string") return;
    for (const block of message.content)
      if ("cache_control" in block && block.cache_control !== undefined) markers.push(marker("messages", index, messagesOffset + index, block.cache_control));
  });
  return markers;
}

function snapshotRequest(params: MessageCreateParams, prepare: (input: readonly BlockInput[]) => Block[], at: number): RequestSnapshot {
  const blocks = prepare(blockInputs(params));
  return { at, blocks, markers: markersOf(params, blocks.length), estimatedTokens: blocks.reduce((total, block) => total + block.tokens, 0) };
}

function isSnapshot(value: unknown): value is RequestSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<RequestSnapshot>;
  return typeof row.at === "number" && typeof row.estimatedTokens === "number" && Array.isArray(row.blocks) && Array.isArray(row.markers);
}

/** Brak pliku albo plik w innym kształcie oznacza brak migawki. */
function readSnapshot(path: string): RequestSnapshot | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isSnapshot(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Błąd zapisu nie przerywa żądania; migawka służy wyłącznie diagnozie. */
function writeSnapshot(path: string, snapshot: RequestSnapshot): boolean {
  try {
    writeFileSync(path, JSON.stringify(snapshot), { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

export { SNAPSHOT_FILE, readSnapshot, snapshotRequest, writeSnapshot };
export type { MarkerPlace, RequestSnapshot, SnapshotMarker };
