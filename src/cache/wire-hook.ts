// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wtyczki drutu. Odpowiada za nałożenie planu znaczników na parametry
// żądania SDK bez mutacji wejścia i bez zmiany pozostałych pól body.

import type { CacheControl, MessageCreateParams, TextBlockParam } from "../sdk/types.ts";
import type { CachePlan } from "./allocator.ts";

// --- Lokalizatory bloków w body ---
/** Położenie bloku w body żądania: blok systemu albo blok treści wiadomości. */
type BodyLocator = { kind: "system"; index: number } | { kind: "message"; message: number; content: number };

/** Mapa identyfikatorów bloków allocatora na położenia w body. */
type Locators = Readonly<Record<string, BodyLocator>>;

// --- Zdjęcie istniejących znaczników ---
/** Zwraca kopię parametrów bez żadnych znaczników cache_control w systemie i wiadomościach. */
function stripCacheControl(params: MessageCreateParams): MessageCreateParams {
  const system = typeof params.system === "string" ? params.system : params.system?.map(({ cache_control: _, ...rest }) => rest as TextBlockParam);
  const messages = params.messages.map((message) => ({
    ...message,
    content:
      typeof message.content === "string"
        ? message.content
        : message.content.map((block) => {
            if (!("cache_control" in block)) return block;
            const { cache_control: _, ...rest } = block;
            return rest as typeof block;
          }),
  }));
  return { ...params, ...(system !== undefined ? { system } : {}), messages };
}

// --- Nałożenie planu i fabryka hooka ---
/**
 * Nakłada znaczniki planu na kopię parametrów według lokalizatorów; bloki myślenia są pomijane,
 * wejście nie jest mutowane.
 */
function applyCachePlan(params: MessageCreateParams, plan: CachePlan, locators: Locators): MessageCreateParams {
  const next = stripCacheControl(params);
  for (const breakpoint of plan.breakpoints) {
    const locator = locators[breakpoint.blockId];
    if (locator === undefined) continue;
    const control: CacheControl = { type: "ephemeral", ttl: breakpoint.ttl };
    if (locator.kind === "system") {
      if (Array.isArray(next.system)) {
        const block = next.system[locator.index];
        if (block !== undefined) next.system[locator.index] = { ...block, cache_control: control };
      }
      continue;
    }
    const message = next.messages[locator.message];
    if (message === undefined || typeof message.content === "string") continue;
    const block = message.content[locator.content];
    if (block === undefined || block.type === "thinking" || block.type === "redacted_thinking") continue;
    message.content[locator.content] = { ...block, cache_control: control };
  }
  return next;
}

/** Tworzy funkcję zaczepu dla sdk: parametry → parametry ze znacznikami planu. */
function createCacheControlHook(plan: CachePlan, locators: Locators): (params: MessageCreateParams) => MessageCreateParams {
  return (params) => applyCachePlan(params, plan, locators);
}

export { applyCachePlan, createCacheControlHook, stripCacheControl };
export type { BodyLocator, Locators };
