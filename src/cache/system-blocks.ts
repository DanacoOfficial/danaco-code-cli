// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Podział promptu systemowego na bloki z zasięgiem cache według pierwowzoru. Część statyczna przed
// markerem granicy ma zasięg global, a dynamiczna po nim zasięg org. Instrukcje projektu zamykają
// prompt blokiem bez znacznika, aby ich zmiana nie unieważniała prefiksu części stałej.

import type { CacheControl, TextBlockParam } from "../sdk/types.ts";
import type { Ttl } from "./keys.ts";

type CacheScope = "global" | "org" | null;

interface SystemBlock {
  text: string;
  cacheScope: CacheScope;
  kind: "billing" | "project" | "outcomes" | "static" | "dynamic" | "plain" | "instructions";
}

interface SystemSplitOptions {
  boundaryMarker: string;
  billingHeaderPrefix: string;
  projectBlocks: ReadonlySet<string>;
  /** Części z instrukcjami projektu; trafiają na koniec jako bloki bez zasięgu. */
  instructionBlocks?: ReadonlySet<string>;
  outcomesBlock?: string;
  globalStrategy: boolean;
  staticSeparator?: string;
}

interface SystemSplit {
  blocks: SystemBlock[];
  boundaryFound: boolean;
}

const JOIN = "\n\n";

/** Nagłówek części z instrukcjami projektu w napisie promptu systemowego. */
const INSTRUCTIONS_HEADER = "Project instructions:";
/** Wiersz rozdzielający segmenty instrukcji (T0, T1, T2) w napisie; plan cache zdejmuje go jak marker granicy. */
const SEGMENT_SEPARATOR = "\n__INSTRUCTIONS_SEGMENT_BOUNDARY__\n";

interface SystemPromptParts {
  stable: readonly string[];
  dynamic: readonly string[];
  instructions?: string | readonly string[];
}

/** `instructions` to segmenty instrukcji projektu w kolejności; pierwszy zaczyna się nagłówkiem. */
interface ParsedSystemPrompt {
  parts: string[];
  instructions: string[];
}

/**
 * Marker granicy stoi w osobnym wierszu, jak w pierwowzorze; instrukcje projektu zaczynają się
 * nagłówkiem za częścią dynamiczną, a każdy segment trafia do osobnego bloku.
 */
function composeSystemPrompt(parts: SystemPromptParts, boundaryMarker: string): string {
  const head = parts.stable.join(JOIN) + "\n" + boundaryMarker + "\n" + parts.dynamic.join(JOIN);
  const segments = (typeof parts.instructions === "string" ? [parts.instructions] : (parts.instructions ?? [])).filter((segment) => segment.trim() !== "");
  return segments.length === 0 ? head : head + JOIN + INSTRUCTIONS_HEADER + JOIN + segments.join(SEGMENT_SEPARATOR);
}

function boundaryLine(text: string, marker: string): { start: number; end: number } | undefined {
  let found = text.indexOf(marker);
  while (found !== -1) {
    const start = text.lastIndexOf("\n", found - 1) + 1;
    const newline = text.indexOf("\n", found);
    const end = newline === -1 ? text.length : newline;
    if (text.slice(start, end).trim() === marker) return { start, end };
    if (newline === -1) return undefined;
    found = text.indexOf(marker, newline + 1);
  }
  return undefined;
}

/** Odwrotność `composeSystemPrompt`; napis bez markera daje jedną część. */
function parseSystemPrompt(text: string, boundaryMarker: string): ParsedSystemPrompt {
  const line = boundaryLine(text, boundaryMarker);
  if (line === undefined) return { parts: [text], instructions: [] };
  const before = text.slice(0, line.start).replace(/\n$/, "");
  const rest = text.slice(line.end).replace(/^\n/, "");
  const header = rest.indexOf(JOIN + INSTRUCTIONS_HEADER + JOIN);
  const dynamic = header === -1 ? rest : rest.slice(0, header);
  const instructions = header === -1 ? [] : rest.slice(header + JOIN.length).split(SEGMENT_SEPARATOR);
  return { parts: [before, boundaryMarker, dynamic, ...instructions], instructions };
}

function splitStatic(text: string, separator: string | undefined): string[] {
  if (separator === undefined || !text.includes(separator)) return [text];
  return text.split(separator).filter((part) => part !== "" && part !== separator);
}

/**
 * Bez strategii globalnej bloki nie mają zasięgu. Bez markera blok projektu i reszta mają zasięg
 * org; wariant narzędziowy pierwowzoru (`TOs`, narzędzia MCP) ma ten sam kształt i działa tylko bez
 * markera. Z markerem część dynamiczna traci zasięg, gdy bloków global jest więcej niż jeden.
 */
function scopedBlocks(parts: readonly (string | undefined)[], options: SystemSplitOptions): SystemSplit {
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
  if (boundary === -1) {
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

/** Bloki instrukcji projektu zamykają listę bez zasięgu w każdej strategii. */
function splitSystemBlocks(parts: readonly (string | undefined)[], options: SystemSplitOptions): SystemSplit {
  const instructions = options.instructionBlocks ?? new Set<string>();
  const split = scopedBlocks(parts.filter((part) => part === undefined || !instructions.has(part)), options);
  for (const part of parts) if (part !== undefined && instructions.has(part)) split.blocks.push({ text: part, cacheScope: null, kind: "instructions" });
  return split;
}

/** Pierwowzór przekazuje TTL na drut wyłącznie przy 1h (`vP`, `Iv`); 5m jest wartością domyślną API. */
function wireTtl(ttl: Ttl | undefined): "1h" | undefined {
  return ttl === "1h" ? "1h" : undefined;
}

/** Pole scope występuje tylko dla zasięgu global i gdy nie odmówiono zasięgu (pierwowzór: `Ste`). */
function cacheControlFor(scope: CacheScope, ttl: Ttl | undefined, scopeRefused: boolean): CacheControl {
  const control: CacheControl = { type: "ephemeral" };
  const onWire = wireTtl(ttl);
  if (onWire !== undefined) control.ttl = onWire;
  if (scope === "global" && !scopeRefused) return { ...control, scope: "global" };
  return control;
}

/** Znacznik dostają tylko bloki z zasięgiem, i to przy włączonym cache. */
function systemBlocksToParams(blocks: readonly SystemBlock[], options: { caching: boolean; ttl?: Ttl; scopeRefused?: boolean }): TextBlockParam[] {
  return blocks.map((block) => {
    if (!options.caching || block.cacheScope === null) return { type: "text", text: block.text };
    return { type: "text", text: block.text, cache_control: cacheControlFor(block.cacheScope, options.ttl, options.scopeRefused === true) };
  });
}

export { INSTRUCTIONS_HEADER, SEGMENT_SEPARATOR, cacheControlFor, composeSystemPrompt, parseSystemPrompt, splitStatic, splitSystemBlocks, systemBlocksToParams, wireTtl };
export type { CacheScope, ParsedSystemPrompt, SystemBlock, SystemPromptParts, SystemSplit, SystemSplitOptions };
