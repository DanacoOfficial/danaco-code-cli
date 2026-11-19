// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError, isoStamp, mask } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { readJsonLines } from "./common.ts";
import type { SessionSettings } from "./settings.ts";

const KINDS = ["done", "problem", "decision", "next"] as const;
type Kind = (typeof KINDS)[number];

/** Wpis ręczny raportu zapisany w `items.jsonl`. */
interface ReportItem {
  ts: string;
  kind: Kind;
  text: string;
  ref?: string;
}

interface ReportMeta {
  title?: string;
  summary?: string;
}

interface AddOutcome {
  added: ReportItem[];
  duplicates: number;
  total: number;
}

/** Położenie plików raportu względem katalogu `native` sesji. */
const REPORT_AREA = "session/report";
const ITEMS_FILE = "items.jsonl";
const META_FILE = "meta.json";

function isKind(value: unknown): value is Kind {
  return (KINDS as readonly unknown[]).includes(value);
}

function flatten(value: string): string {
  return value.split(/\s+/).filter((part) => part !== "").join(" ");
}

/** Sprawdza wpisy względem limitów Operatora, spłaszcza białe znaki i maskuje sekrety. */
function cleanItems(items: unknown, context: ToolContext, settings: SessionSettings): Omit<ReportItem, "ts">[] {
  if (!Array.isArray(items) || items.length === 0) throw new ToolError("invalid_argument", "Pole items musi być niepustą listą wpisów {kind, text, ref}.", 'Przykład: items=[{"kind":"done","text":"Dodano test"}].');
  if (items.length > settings.ITEMS_PER_CALL) throw new ToolError("invalid_argument", "Jedno wywołanie przyjmuje najwyżej " + settings.ITEMS_PER_CALL + " wpisów.");
  return items.map((item: unknown) => {
    const entry = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    const text = typeof entry["text"] === "string" ? flatten(entry["text"]) : "";
    const ref = typeof entry["ref"] === "string" ? entry["ref"].trim() : "";
    if (!isKind(entry["kind"]) || text === "" || text.length > settings.ITEM_TEXT_MAX)
      throw new ToolError("invalid_argument", "Wpis wymaga kind (" + KINDS.join(", ") + ") i text do " + settings.ITEM_TEXT_MAX + " znaków.");
    if (ref.length > settings.ITEM_REF_MAX) throw new ToolError("invalid_argument", "Pole ref wpisu przyjmuje najwyżej " + settings.ITEM_REF_MAX + " znaków.");
    const cleaned: Omit<ReportItem, "ts"> = { kind: entry["kind"], text: mask(text, context.settings) };
    if (ref !== "") cleaned.ref = mask(ref, context.settings);
    return cleaned;
  });
}

function itemOf(row: Record<string, unknown>): ReportItem | null {
  if (!isKind(row["kind"]) || typeof row["text"] !== "string") return null;
  const item: ReportItem = { ts: typeof row["ts"] === "string" ? row["ts"] : "", kind: row["kind"], text: row["text"] };
  if (typeof row["ref"] === "string" && row["ref"] !== "") item.ref = row["ref"];
  return item;
}

/** Wpisy ręczne jednej sesji z katalogu `native` tej sesji. */
function readItems(nativeDir: string): ReportItem[] {
  return readJsonLines(join(nativeDir, REPORT_AREA, ITEMS_FILE)).flatMap((row) => {
    const item = itemOf(row);
    return item === null ? [] : [item];
  });
}

function readMeta(nativeDir: string): ReportMeta {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(nativeDir, REPORT_AREA, META_FILE), "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as ReportMeta) : {};
  } catch {
    return {};
  }
}

/** Dopisuje wpisy do raportu bieżącej sesji; wpis o tym samym rodzaju i tekście nie jest powtarzany. */
function addItems(context: ToolContext, nativeDir: string, items: readonly Omit<ReportItem, "ts">[]): AddOutcome {
  const present = readItems(nativeDir);
  const known = new Set(present.map((item) => item.kind + "\n" + item.text));
  const stamp = isoStamp(context.clock.now());
  const added: ReportItem[] = [];
  for (const item of items) {
    const key = item.kind + "\n" + item.text;
    if (known.has(key)) continue;
    known.add(key);
    added.push({ ts: stamp, ...item });
  }
  const all = [...present, ...added];
  if (added.length > 0) context.session.write(REPORT_AREA + "/" + ITEMS_FILE, all.map((item) => JSON.stringify(item) + "\n").join(""));
  return { added, duplicates: items.length - added.length, total: all.length };
}

/** Zapisuje tytuł i streszczenie raportu; wartość pusta pozostawia poprzednią. */
function saveMeta(context: ToolContext, nativeDir: string, title: string | undefined, summary: string | undefined, settings: SessionSettings): ReportMeta {
  const meta = readMeta(nativeDir);
  const cleanTitle = flatten(title ?? "");
  const cleanSummary = flatten(summary ?? "");
  if (cleanTitle.length > settings.TITLE_MAX) throw new ToolError("invalid_argument", "Pole title przyjmuje najwyżej " + settings.TITLE_MAX + " znaków.");
  if (cleanSummary.length > settings.SUMMARY_MAX) throw new ToolError("invalid_argument", "Pole summary przyjmuje najwyżej " + settings.SUMMARY_MAX + " znaków.");
  if (cleanTitle === "" && cleanSummary === "") return meta;
  if (cleanTitle !== "") meta.title = mask(cleanTitle, context.settings);
  if (cleanSummary !== "") meta.summary = mask(cleanSummary, context.settings);
  context.session.write(REPORT_AREA + "/" + META_FILE, JSON.stringify(meta));
  return meta;
}

export { KINDS, REPORT_AREA, cleanItems, readItems, readMeta, addItems, saveMeta };
export type { Kind, ReportItem, ReportMeta, AddOutcome };
