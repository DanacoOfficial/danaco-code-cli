// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { fileDigest, readAreaText, writeAreaText } from "./common.ts";
import type { InputFile } from "./common.ts";

const CACHE_VERSION = 1;

interface CachedResult {
  text: string;
  data: Record<string, unknown>;
  artifacts: string[];
  /** `false` dla wyniku niepełnego: nie trafia do pamięci podręcznej. */
  complete?: boolean;
}

/** Klucz wpisu: skrót treści pliku, polecenie i parametry wpływające na wynik. */
async function cacheKey(file: InputFile, command: string, parameters: Record<string, unknown>): Promise<string> {
  const digest = await fileDigest(file.path);
  return createHash("sha256").update(JSON.stringify([CACHE_VERSION, digest, command, parameters])).digest("hex").slice(0, 32);
}

function readCache(context: ToolContext, key: string): CachedResult | null {
  const stored = readAreaText(context, "cache/" + key + ".json");
  if (stored === null) return null;
  const entry = JSON.parse(stored) as CachedResult;
  return entry.artifacts.every((path) => existsSync(path)) ? entry : null;
}

function writeCache(context: ToolContext, key: string, entry: CachedResult): void {
  writeAreaText(context, "cache/" + key + ".json", JSON.stringify(entry));
}

/** Zwraca wynik z pamięci podręcznej sesji albo oblicza go i zapisuje. */
async function cached(context: ToolContext, use: boolean, file: InputFile, parameters: Record<string, unknown>, compute: (key: string) => Promise<CachedResult>): Promise<ToolResult> {
  const key = await cacheKey(file, context.call.command ?? "", parameters);
  const found = use ? readCache(context, key) : null;
  if (found !== null) return { text: found.text, data: { ...found.data, cached: true } };
  const entry = await compute(key);
  if (entry.complete !== false) writeCache(context, key, entry);
  return { text: entry.text, data: { ...entry.data, cached: false } };
}

export { cacheKey, cached, readCache, writeCache };
export type { CachedResult };
