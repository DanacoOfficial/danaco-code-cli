// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł bloków promptu systemowego. Odpowiada za podział tekstu systemu na bloki
// z zasięgiem cache według pierwowzoru: nagłówek rozliczeniowy, blok CLAUDE.md,
// blok wyników, część statyczna przed markerem granicy (zasięg global) i dynamiczna
// po nim (zasięg org), oraz za zamianę bloków na parametry z cache_control.

import type { CacheControl, TextBlockParam } from "../sdk/types.ts";
import type { Ttl } from "./keys.ts";

// --- Zasięg, klasyfikacja i wynik podziału ---
/** Zasięg cache bloku systemu: globalny, organizacji albo brak. */
type CacheScope = "global" | "org" | null;

/** Blok systemu z zasięgiem i rodzajem po klasyfikacji. */
interface SystemBlock {
  text: string;
  cacheScope: CacheScope;
  kind: "billing" | "project" | "outcomes" | "static" | "dynamic" | "plain";
}

/**
 * Opcje podziału: marker granicy, prefiks nagłówka rozliczeniowego, bloki projektu i wyników,
 * strategia globalna, pominięcie zasięgu globalnego, separator części statycznej.
 */
interface SystemSplitOptions {
  boundaryMarker: string;
  billingHeaderPrefix: string;
  projectBlocks: ReadonlySet<string>;
  outcomesBlock?: string;
  globalStrategy: boolean;
  skipGlobalCacheForSystemPrompt?: boolean;
  staticSeparator?: string;
}

/** Wynik podziału: bloki i informacja, czy znaleziono marker granicy. */
interface SystemSplit {
  blocks: SystemBlock[];
  boundaryFound: boolean;
}

/** Łącznik fragmentów tekstu w jednym bloku: pusty wiersz. */
const JOIN = "\n\n";

// --- Podział części statycznej na bloki zasięgu global ---
/** Dzieli część statyczną separatorem na osobne bloki zasięgu globalnego. */
function splitStatic(text: string, separator: string | undefined): string[] {
  if (separator === undefined || !text.includes(separator)) return [text];
  return text.split(separator).filter((part) => part !== "" && part !== separator);
}

// --- Klasyfikacja listy fragmentów systemu w bloki z zasięgiem ---
/**
 * Port TOs: bez strategii globalnej wszystko bez zasięgu; bez markera (lub z pominięciem) blok
 * projektu i reszta w zasięgu org; z markerem część statyczna w blokach global, dynamiczna org
 * albo bez zasięgu, gdy bloków global jest więcej niż jeden.
 */
function splitSystemBlocks(parts: readonly (string | undefined)[], options: SystemSplitOptions): SystemSplit {
  const boundary = parts.findIndex((part) => part === options.boundaryMarker);
  let billing: string | undefined;
  let project: string | undefined;
  let outcomes: string | undefined;
  const before: string[] = [];
  const after: string[] = [];
  parts.forEach((part, index) => {
    if (!part || part === options.boundaryMarker) return;
    if (part.startsWith(options.billingHeaderPrefix)) billing = part;
    else if (options.projectBlocks.has(part)) project = part;
    else if (options.outcomesBlock !== undefined && part === options.outcomesBlock) outcomes = part;
    else if (boundary === -1 || index < boundary) before.push(part);
    else after.push(part);
  });
  const blocks: SystemBlock[] = [];
  if (!options.globalStrategy) {
    if (billing) blocks.push({ text: billing, cacheScope: null, kind: "billing" });
    if (project) blocks.push({ text: project, cacheScope: null, kind: "project" });
    if (outcomes && billing && project) blocks.push({ text: outcomes, cacheScope: null, kind: "outcomes" });
    const rest = [...before, ...after].join(JOIN);
    if (rest) blocks.push({ text: rest, cacheScope: null, kind: "plain" });
    return { blocks, boundaryFound: boundary !== -1 };
  }
  if (options.skipGlobalCacheForSystemPrompt === true || boundary === -1) {
    if (billing) blocks.push({ text: billing, cacheScope: null, kind: "billing" });
    if (project) blocks.push({ text: project, cacheScope: "org", kind: "project" });
    if (outcomes && billing && project) blocks.push({ text: outcomes, cacheScope: null, kind: "outcomes" });
    const rest = [...before, ...after].join(JOIN);
    if (rest) blocks.push({ text: rest, cacheScope: "org", kind: "plain" });
    return { blocks, boundaryFound: boundary !== -1 };
  }
  if (billing) blocks.push({ text: billing, cacheScope: null, kind: "billing" });
  if (project) blocks.push({ text: project, cacheScope: null, kind: "project" });
  if (outcomes && billing && project) blocks.push({ text: outcomes, cacheScope: null, kind: "outcomes" });
  const staticText = before.join(JOIN);
  const staticBlocks = staticText ? splitStatic(staticText, options.staticSeparator) : [];
  for (const text of staticBlocks) blocks.push({ text, cacheScope: "global", kind: "static" });
  const dynamicText = after.join(JOIN);
  if (dynamicText) blocks.push({ text: dynamicText, cacheScope: staticBlocks.length > 1 ? null : "org", kind: "dynamic" });
  return { blocks, boundaryFound: true };
}

// --- Znacznik z zasięgiem i zamiana bloków na parametry systemu ---
/** Znacznik dla zasięgu i TTL; pole scope tylko dla global i tylko gdy nie odmówiono zasięgu. */
function cacheControlFor(scope: CacheScope, ttl: Ttl | undefined, scopeRefused: boolean): CacheControl {
  const control: CacheControl = { type: "ephemeral" };
  if (ttl !== undefined) control.ttl = ttl;
  if (scope === "global" && !scopeRefused) return { ...control, scope: "global" } as CacheControl;
  return control;
}

/**
 * Zamienia bloki na parametry systemu; znacznik dostają tylko bloki z zasięgiem przy włączonym
 * cache.
 */
function systemBlocksToParams(blocks: readonly SystemBlock[], options: { caching: boolean; ttl?: Ttl; scopeRefused?: boolean }): TextBlockParam[] {
  return blocks.map((block) => {
    if (!options.caching || block.cacheScope === null) return { type: "text", text: block.text };
    return { type: "text", text: block.text, cache_control: cacheControlFor(block.cacheScope, options.ttl, options.scopeRefused === true) };
  });
}

export { cacheControlFor, splitStatic, splitSystemBlocks, systemBlocksToParams };
export type { CacheScope, SystemBlock, SystemSplit, SystemSplitOptions };
