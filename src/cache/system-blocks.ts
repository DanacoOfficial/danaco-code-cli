// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: system-blocks (sektor cache Danaco Code).
// Odpowiedzialność: moduł dzieli konfigurację systemową na bloki o określonym zasięgu bufora oraz
//   przekształca je w parametry bloku tekstu. Część statyczna przed znacznikiem granicy otrzymuje
//   zasięg globalny, a część dynamiczna po nim zasięg organizacji. Instrukcje projektu zamykają
//   konfigurację blokiem bez znacznika, aby ich zmiana nie unieważniała prefiksu części stałej.
// Zależności: typy kontroli bufora oraz bloku tekstu z sektora usługi modelu i typ czasu życia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CacheControl, TextBlockParam } from "../sdk/types.ts";
import type { Ttl } from "./keys.ts";

/** Zasięg bufora bloku konfiguracji systemowej: globalny, organizacji albo brak zasięgu. */
type CacheScope = "global" | "org" | null;

/**
 * Blok konfiguracji systemowej. Pole `text` zawiera treść bloku, `cacheScope` jego zasięg bufora,
 * a `kind` rodzaj bloku wynikający z jego pochodzenia.
 */
interface SystemBlock {
  text: string;
  cacheScope: CacheScope;
  kind: "billing" | "project" | "outcomes" | "static" | "dynamic" | "plain" | "instructions";
}

/**
 * Parametry podziału konfiguracji systemowej. Pola obejmują znacznik granicy, przedrostek nagłówka
 * rozliczeniowego, zbiór bloków projektu, opcjonalny zbiór bloków instrukcji, opcjonalny blok
 * podsumowań, znacznik strategii globalnej oraz opcjonalny separator części statycznej.
 */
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

/**
 * Wynik podziału konfiguracji systemowej na bloki oraz informacja, czy znaleziono granicę
 * między częścią stabilną i zmienną.
 */
interface SystemSplit {
  blocks: SystemBlock[];
  boundaryFound: boolean;
}

/** Separator łączący części konfiguracji systemowej. */
const JOIN = "\n\n";

/** Nagłówek części z instrukcjami projektu w tekście konfiguracji systemowej. */
const INSTRUCTIONS_HEADER = "Project instructions:";
/** Wiersz rozdzielający segmenty instrukcji w tekście; plan bufora usuwa go tak jak znacznik granicy. */
const SEGMENT_SEPARATOR = "\n__INSTRUCTIONS_SEGMENT_BOUNDARY__\n";

/**
 * Części konfiguracji systemowej przed złożeniem. Pole `stable` zawiera części statyczne, `dynamic`
 * części dynamiczne, a opcjonalne `instructions` segmenty instrukcji projektu.
 */
interface SystemPromptParts {
  stable: readonly string[];
  dynamic: readonly string[];
  instructions?: string | readonly string[];
}

/**
 * Rozdzielona konfiguracja systemowa. Pole `parts` zawiera części konfiguracji, a `instructions`
 * segmenty instrukcji projektu w kolejności, z których pierwszy zaczyna się nagłówkiem.
 */
interface ParsedSystemPrompt {
  parts: string[];
  instructions: string[];
}

/**
 * Składa tekst konfiguracji systemowej z części statycznej, znacznika granicy oraz części
 * dynamicznej, a następnie dołącza segmenty instrukcji projektu, każdy w osobnym bloku. Znacznik
 * granicy stoi w osobnym wierszu.
 *
 * @param parts Części konfiguracji systemowej.
 * @param boundaryMarker Znacznik granicy rozdzielający część statyczną od dynamicznej.
 * @returns Tekst konfiguracji systemowej złożony w jeden napis.
 */
function composeSystemPrompt(parts: SystemPromptParts, boundaryMarker: string): string {
  const head = parts.stable.join(JOIN) + "\n" + boundaryMarker + "\n" + parts.dynamic.join(JOIN);
  const segments = (typeof parts.instructions === "string" ? [parts.instructions] : (parts.instructions ?? [])).filter((segment) => segment.trim() !== "");
  return segments.length === 0 ? head : head + JOIN + INSTRUCTIONS_HEADER + JOIN + segments.join(SEGMENT_SEPARATOR);
}

/**
 * Odnajduje położenie wiersza zawierającego wyłącznie znacznik granicy.
 *
 * @param text Tekst konfiguracji systemowej.
 * @param marker Znacznik granicy.
 * @returns Zakres początku i końca wiersza znacznika albo wartość niezdefiniowana, gdy wiersza brak.
 */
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

/**
 * Rozdziela tekst konfiguracji systemowej na części oraz segmenty instrukcji projektu, stanowiąc
 * operację odwrotną do złożenia. Tekst bez znacznika granicy jest zwracany jako jedna część.
 *
 * @param text Tekst konfiguracji systemowej.
 * @param boundaryMarker Znacznik granicy.
 * @returns Rozdzielona konfiguracja systemowa z częściami oraz segmentami instrukcji.
 */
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

/**
 * Dzieli tekst części statycznej na bloki według separatora. Brak separatora albo jego nieobecność
 * w tekście daje pojedynczy blok.
 *
 * @param text Tekst części statycznej.
 * @param separator Separator bloków albo wartość niezdefiniowana.
 * @returns Lista bloków części statycznej.
 */
function splitStatic(text: string, separator: string | undefined): string[] {
  if (separator === undefined || !text.includes(separator)) return [text];
  return text.split(separator).filter((part) => part !== "" && part !== separator);
}

/**
 * Przypisuje zasięg bufora blokom konfiguracji systemowej. Bez strategii globalnej bloki nie
 * otrzymują zasięgu. Bez znacznika granicy blok projektu i pozostała treść otrzymują zasięg
 * organizacji. Ze znacznikiem granicy część dynamiczna traci zasięg, gdy bloków o zasięgu globalnym
 * jest więcej niż jeden.
 *
 * @param parts Części konfiguracji systemowej.
 * @param options Parametry podziału konfiguracji systemowej.
 * @returns Rozdzielona konfiguracja systemowa z przypisanymi zasięgami bufora.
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

/**
 * Dzieli konfigurację systemową na bloki, umieszczając bloki instrukcji projektu na końcu listy
 * bez zasięgu niezależnie od strategii.
 *
 * @param parts Części konfiguracji systemowej.
 * @param options Parametry podziału konfiguracji systemowej.
 * @returns Rozdzielona konfiguracja systemowa z blokami instrukcji na końcu.
 */
function splitSystemBlocks(parts: readonly (string | undefined)[], options: SystemSplitOptions): SystemSplit {
  const instructions = options.instructionBlocks ?? new Set<string>();
  const split = scopedBlocks(parts.filter((part) => part === undefined || !instructions.has(part)), options);
  for (const part of parts) if (part !== undefined && instructions.has(part)) split.blocks.push({ text: part, cacheScope: null, kind: "instructions" });
  return split;
}

/**
 * Wyznacza czas życia przekazywany w żądaniu. Wartość jest przekazywana wyłącznie dla długiego
 * czasu życia; krótki czas życia jest wartością domyślną interfejsu usługi modelu.
 *
 * @param ttl Czas życia albo wartość niezdefiniowana.
 * @returns Wartość długiego czasu życia albo wartość niezdefiniowana.
 */
function wireTtl(ttl: Ttl | undefined): "1h" | undefined {
  return ttl === "1h" ? "1h" : undefined;
}

/**
 * Składa opis kontroli bufora dla bloku. Pole zasięgu globalnego jest dodawane wyłącznie dla zasięgu
 * globalnego i gdy zasięg nie został odrzucony.
 *
 * @param scope Zasięg bufora bloku.
 * @param ttl Czas życia albo wartość niezdefiniowana.
 * @param scopeRefused Wartość prawda, gdy zasięg został odrzucony.
 * @returns Opis kontroli bufora bloku.
 */
function cacheControlFor(scope: CacheScope, ttl: Ttl | undefined, scopeRefused: boolean): CacheControl {
  const control: CacheControl = { type: "ephemeral" };
  const onWire = wireTtl(ttl);
  if (onWire !== undefined) control.ttl = onWire;
  if (scope === "global" && !scopeRefused) return { ...control, scope: "global" };
  return control;
}

/**
 * Przekształca bloki konfiguracji systemowej w parametry bloku tekstu. Znacznik bufora otrzymują
 * wyłącznie bloki o określonym zasięgu, i to przy włączonym buforowaniu.
 *
 * @param blocks Bloki konfiguracji systemowej.
 * @param options Parametry obejmujące znacznik buforowania, czas życia oraz odrzucenie zasięgu.
 * @returns Lista parametrów bloku tekstu gotowych do wysłania.
 */
function systemBlocksToParams(blocks: readonly SystemBlock[], options: { caching: boolean; ttl?: Ttl; scopeRefused?: boolean }): TextBlockParam[] {
  return blocks.map((block) => {
    if (!options.caching || block.cacheScope === null) return { type: "text", text: block.text };
    return { type: "text", text: block.text, cache_control: cacheControlFor(block.cacheScope, options.ttl, options.scopeRefused === true) };
  });
}

export { INSTRUCTIONS_HEADER, SEGMENT_SEPARATOR, cacheControlFor, composeSystemPrompt, parseSystemPrompt, splitStatic, splitSystemBlocks, systemBlocksToParams, wireTtl };
export type { CacheScope, ParsedSystemPrompt, SystemBlock, SystemPromptParts, SystemSplit, SystemSplitOptions };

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
