// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: request-snapshot (sektor cache Danaco Code).
// Odpowiedzialność: moduł tworzy migawkę żądania wysłanego do usługi modelu, obejmującą bloki
//   prefiksu ze skrótem i liczbą tokenów oraz znaczniki bufora, a także odczytuje i utrwala tę
//   migawkę w katalogu sesji, aby wznowienie mogło porównać kolejne żądania.
// Zależności: funkcje odczytu i zapisu plików ze środowiska wykonawczego, typy kontroli bufora,
//   parametrów żądania i wiadomości z sektora usługi modelu, typy bloku oraz typ czasu życia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, writeFileSync } from "node:fs";
import type { CacheControl, MessageCreateParams, MessageParam } from "../sdk/types.ts";
import type { Block, BlockInput } from "./block.ts";
import type { Ttl } from "./keys.ts";

/** Miejsce znacznika bufora w żądaniu: poziom żądania, definicje narzędzi, konfiguracja systemowa albo wiadomości. */
type MarkerPlace = "request" | "tools" | "system" | "messages";

/**
 * Znacznik migawki. Pola zawierają miejsce znacznika, indeks w obrębie miejsca, indeks bloku
 * prefiksu, czas życia oraz opcjonalny zasięg globalny.
 */
interface SnapshotMarker {
  where: MarkerPlace;
  index: number;
  block: number;
  ttl: Ttl;
  scope?: "global";
}

/**
 * Migawka żądania. Pola zawierają znacznik czasu, bloki prefiksu, znaczniki bufora oraz oszacowaną
 * liczbę tokenów.
 */
interface RequestSnapshot {
  at: number;
  blocks: Block[];
  markers: SnapshotMarker[];
  estimatedTokens: number;
}

/** Nazwa pliku, w którym utrwalana jest migawka żądania w katalogu sesji. */
const SNAPSHOT_FILE = "cache-request.json";

/**
 * Serializuje wartość z pominięciem pól kontroli bufora, aby przesunięcie znacznika nie wpływało
 * na skrót bloku.
 *
 * @param value Wartość podlegająca serializacji.
 * @returns Tekstowa reprezentacja wartości bez pól kontroli bufora.
 */
function unmarked(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) => (key === "cache_control" ? undefined : item));
}

/**
 * Tworzy bloki wejściowe z parametrów wiadomości. Wiekiem bloku jest liczba późniejszych wiadomości
 * użytkownika.
 *
 * @param messages Parametry wiadomości żądania.
 * @returns Lista bloków wejściowych odpowiadających wiadomościom.
 */
function messageBlocks(messages: readonly MessageParam[]): BlockInput[] {
  let later = messages.filter((message) => message.role === "user").length;
  return messages.map((message, index) => {
    if (message.role === "user") later--;
    return { id: "messages[" + String(index) + "]", kind: "turn", text: unmarked(message), age: Math.max(0, later) };
  });
}

/**
 * Składa bloki wejściowe żądania w kolejności prefiksu bufora: definicje narzędzi, konfiguracja
 * systemowa, wiadomości.
 *
 * @param params Parametry żądania.
 * @returns Lista bloków wejściowych w kolejności prefiksu bufora.
 */
function blockInputs(params: MessageCreateParams): BlockInput[] {
  const tools: BlockInput[] = params.tools !== undefined && params.tools.length > 0 ? [{ id: "tools", kind: "tool", text: unmarked(params.tools) }] : [];
  const system = typeof params.system === "string" ? [{ type: "text" as const, text: params.system }] : (params.system ?? []);
  const systemBlocks: BlockInput[] = system.map((block, index) => ({ id: "system[" + String(index) + "]", kind: "system", text: unmarked(block.text) }));
  return [...tools, ...systemBlocks, ...messageBlocks(params.messages)];
}

/**
 * Tworzy znacznik migawki na podstawie miejsca, indeksu, bloku oraz opisu kontroli bufora.
 *
 * @param where Miejsce znacznika bufora.
 * @param index Indeks w obrębie miejsca.
 * @param block Indeks bloku prefiksu.
 * @param control Opis kontroli bufora.
 * @returns Znacznik migawki z czasem życia oraz ewentualnym zasięgiem globalnym.
 */
function marker(where: MarkerPlace, index: number, block: number, control: CacheControl): SnapshotMarker {
  const found: SnapshotMarker = { where, index, block, ttl: control.ttl ?? "5m" };
  return control.scope === "global" ? { ...found, scope: "global" } : found;
}

/**
 * Wyznacza znaczniki migawki na podstawie pól kontroli bufora obecnych w żądaniu.
 *
 * @param params Parametry żądania z opcjonalnym polem kontroli bufora poziomu żądania.
 * @param blockCount Liczba bloków prefiksu.
 * @returns Lista znaczników migawki.
 */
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

/**
 * Tworzy migawkę żądania z jego parametrów oraz funkcji przygotowania bloków.
 *
 * @param params Parametry żądania.
 * @param prepare Funkcja przekształcająca bloki wejściowe w bloki prefiksu.
 * @param at Znacznik czasu utworzenia migawki.
 * @returns Migawka żądania z blokami, znacznikami oraz oszacowaną liczbą tokenów.
 */
function snapshotRequest(params: MessageCreateParams, prepare: (input: readonly BlockInput[]) => Block[], at: number): RequestSnapshot {
  const blocks = prepare(blockInputs(params));
  return { at, blocks, markers: markersOf(params, blocks.length), estimatedTokens: blocks.reduce((total, block) => total + block.tokens, 0) };
}

/**
 * Weryfikuje, czy wartość ma strukturę migawki żądania.
 *
 * @param value Wartość odczytana z utrwalonego pliku migawki.
 * @returns Wartość prawda, gdy struktura wartości odpowiada migawce żądania.
 */
function isSnapshot(value: unknown): value is RequestSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<RequestSnapshot>;
  return typeof row.at === "number" && typeof row.estimatedTokens === "number" && Array.isArray(row.blocks) && Array.isArray(row.markers);
}

/**
 * Odczytuje migawkę żądania z pliku. Brak pliku albo plik o nieoczekiwanej strukturze oznacza brak
 * migawki.
 *
 * @param path Ścieżka pliku migawki.
 * @returns Migawka żądania albo wartość niezdefiniowana.
 */
function readSnapshot(path: string): RequestSnapshot | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isSnapshot(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Utrwala migawkę żądania w pliku z prawami dostępu ograniczonymi do konta pliku. Niepowodzenie
 * zapisu nie przerywa obsługi żądania, ponieważ migawka służy wyłącznie diagnozie.
 *
 * @param path Ścieżka pliku migawki.
 * @param snapshot Migawka żądania przeznaczona do utrwalenia.
 * @returns Wartość prawda, gdy zapis zakończył się powodzeniem; w przeciwnym przypadku fałsz.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
