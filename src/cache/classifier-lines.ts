// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł linii klasyfikatora. Odpowiada za odwzorowanie prefiksu żądania na jeden tekst
// z granicami bloków, hashami prefiksów po offsetach i hashami krawędzi, odnajdywanie
// znacznika, który przeżył między wywołaniami, oraz klasyfikację wyniku żądania
// klasyfikatora: pierwszy zapis, utrata odczytu, przepisanie połowy promptu.

import type { Hasher } from "./prefix.ts";

// --- Regiony prefiksu i wejście linii ---
/** Region prefiksu klasyfikatora: system, plik projektu, transkrypt albo blok akcji. */
type LineRegion = "system" | "project_md" | "transcript" | "action" | "none";

/** Jeden blok linii: tekst, region i czy niesie znacznik cache. */
interface LineBlock {
  text: string;
  region: Exclude<LineRegion, "none">;
  role?: string;
  marked: boolean;
}

/** Znacznik w linii: offset końca bloku, region, hash prefiksu do offsetu i hash krawędzi. */
interface LineBreakpoint {
  offset: number;
  region: Exclude<LineRegion, "none">;
  hash: string;
  edgesHash: string;
}

/** Linia klasyfikatora: tekst, końce bloków, mapa końców na indeksy i znaczniki z hashami. */
interface ClassifierLine {
  text: string;
  blockEnds: number[];
  blockIndexByEnd: Map<number, number>;
  breakpoints: LineBreakpoint[];
  prefixHashes: Map<number, string>;
}

/** Hash prefiksu tekstu do offsetu, zapamiętywany w linii. */
function linePrefixHashAt(line: ClassifierLine, hasher: Hasher, offset: number): string {
  let found = line.prefixHashes.get(offset);
  if (found === undefined) {
    found = hasher.hash(line.text.slice(0, offset));
    line.prefixHashes.set(offset, found);
  }
  return found;
}

/** Hash krawędzi: lista końców bloków do bloku kończącego się na offsecie. */
function lineEdgesHashAt(line: ClassifierLine, hasher: Hasher, offset: number): string {
  const index = line.blockIndexByEnd.get(offset) ?? -1;
  return hasher.hash(line.blockEnds.slice(0, index + 1).join(","));
}

/**
 * Buduje linię z bloków: rola poprzedza tekst jako NUL-rola-NUL, końce bloków są offsetami,
 * a ostatni znacznik w regionie transkryptu jest reklasyfikowany jako akcja, jak w pierwowzorze.
 */
function buildLine(blocks: readonly LineBlock[], hasher: Hasher): ClassifierLine {
  const parts: string[] = [];
  const ends: number[] = [];
  const indexByEnd = new Map<number, number>();
  const marks: Array<{ offset: number; region: Exclude<LineRegion, "none"> }> = [];
  let offset = 0;
  blocks.forEach((block, index) => {
    const text = (block.role !== undefined ? "\u0000" + block.role + "\u0000" : "") + block.text;
    parts.push(text);
    offset += text.length;
    ends.push(offset);
    indexByEnd.set(offset, index);
    if (block.marked) marks.push({ offset, region: block.region });
  });
  const last = marks.at(-1);
  if (last !== undefined && last.region === "transcript") last.region = "action";
  const line: ClassifierLine = { text: parts.join(""), blockEnds: ends, blockIndexByEnd: indexByEnd, breakpoints: [], prefixHashes: new Map() };
  line.breakpoints = marks.map((mark) => ({ ...mark, hash: linePrefixHashAt(line, hasher, mark.offset), edgesHash: lineEdgesHashAt(line, hasher, mark.offset) }));
  return line;
}

// --- Przeżywający znacznik między wywołaniami ---
/**
 * Wynik odnajdywania: region znacznika, ile bloków wstecz od bieżącego znacznika, czy krawędzie
 * się przesunęły.
 */
interface SurvivingMarker {
  region: LineRegion;
  blocksBack: number | undefined;
  edgesMoved: boolean;
}

/**
 * Szuka wśród poprzednich znaczników takiego, którego prefiks i krawędzie są identyczne w bieżącej
 * linii; zgodny prefiks przy innych krawędziach oznacza przesunięcie granic bloków.
 */
function findSurvivingMarker(previous: readonly LineBreakpoint[], current: ClassifierLine, hasher: Hasher): SurvivingMarker {
  let survivor: LineBreakpoint | undefined;
  let edgesMoved = false;
  for (const mark of previous) {
    if (mark.offset > current.text.length || linePrefixHashAt(current, hasher, mark.offset) !== mark.hash) continue;
    if (current.blockIndexByEnd.has(mark.offset) && lineEdgesHashAt(current, hasher, mark.offset) === mark.edgesHash) survivor = mark;
    else edgesMoved = true;
  }
  if (survivor === undefined) return { region: "none", blocksBack: undefined, edgesMoved };
  const next = current.breakpoints.find((mark) => mark.offset >= survivor!.offset);
  const from = current.blockIndexByEnd.get(survivor.offset);
  const to = next === undefined ? undefined : current.blockIndexByEnd.get(next.offset);
  return { region: survivor.region, blocksBack: from !== undefined && to !== undefined ? to - from : undefined, edgesMoved };
}

// --- Wynik żądania klasyfikatora ---
/** Klasyfikacja wyniku: pierwszy zapis, mniej odczytu z cache, zapis co najmniej połowy promptu. */
type ClassifierOutcome = "first_write" | "read_dropped" | "rewrote_half";

/** Etykiety wyników dla dziennika. */
const CLASSIFIER_OUTCOME_LABELS: Record<ClassifierOutcome, string> = {
  first_write: "first write",
  read_dropped: "less read from the cache",
  rewrote_half: "wrote at least half the prompt",
};

/**
 * Klasyfikuje żądanie po usage: brak poprzedniego odczytu i zapis to pierwszy zapis; spadek
 * odczytu względem poprzedniego to utrata odczytu; zapis co najmniej połowy sumy wejścia to
 * przepisanie połowy; inaczej undefined (bez zdarzenia).
 */
function classifyOutcome(previousRead: number | undefined, read: number, creation: number, input: number): ClassifierOutcome | undefined {
  if ((previousRead === undefined || previousRead === 0) && creation > 0 && read === 0) return "first_write";
  if (previousRead !== undefined && read < previousRead) return "read_dropped";
  const total = input + read + creation;
  if (total > 0 && creation * 2 >= total) return "rewrote_half";
  return undefined;
}

export { CLASSIFIER_OUTCOME_LABELS, buildLine, classifyOutcome, findSurvivingMarker, lineEdgesHashAt, linePrefixHashAt };
export type { ClassifierLine, ClassifierOutcome, LineBlock, LineBreakpoint, LineRegion, SurvivingMarker };
