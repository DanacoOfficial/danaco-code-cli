// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zdarzeń podglądu operatora rodzaju `web`. Odpowiada za dopisanie zamaskowanego zdarzenia do
// `<katalog sesji>/preview/events.jsonl` (z rotacją po limicie) i do stanu `web.json` z ostatnimi
// zdarzeniami; błąd zapisu nigdy nie zmienia wyniku narzędzia.

import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "../../shared/index.ts";
import { mask } from "./mask.ts";

// --- Zdarzenie ---
/** Stan zdarzenia podglądu. */
type PreviewState = "running" | "ok" | "error" | "stopped";

/** Zdarzenie podglądu: czas, narzędzie, rodzina, rodzaj `web`, stan, cel, opis i pola dodatkowe. */
interface PreviewEvent {
  ts: string;
  tool: string;
  family: string;
  kind: "web";
  state: PreviewState;
  target: string;
  summary: string;
  [extra: string]: unknown;
}

/**
 * Ustawienia kanału podglądu: włączenie, katalog sesji, limit dziennika i liczba zachowanych
 * zdarzeń.
 */
interface PreviewSettings {
  enabled: boolean;
  sessionDir: string;
  maxBytes: number;
  keep: number;
  clock: Clock;
}

/** Prawa plików podglądu (konto i grupa sesji). */
const FILE_MODE = 0o660;
/** Prawa katalogu podglądu. */
const DIRECTORY_MODE = 0o770;

// --- Maskowanie i zapis ---
/** Maskuje poświadczenia we wszystkich napisach wartości, także w listach i obiektach. */
function maskValue(value: unknown): unknown {
  if (typeof value === "string") return mask(value);
  if (Array.isArray(value)) return value.map(maskValue);
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, maskValue(item)]));
  return value;
}

/** Odczytuje listę zdarzeń ze stanu rodzaju; brak albo uszkodzony plik daje pustą listę. */
function load(path: string): PreviewEvent[] {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf-8"));
    return Array.isArray(data) ? (data as PreviewEvent[]) : [];
  } catch {
    return [];
  }
}

/** Przenosi dziennik do pliku `.1`, gdy przekracza limit; brak dziennika nie jest błędem. */
function rotate(journal: string, maxBytes: number): void {
  try {
    if (statSync(journal).size > maxBytes) renameSync(journal, journal + ".1");
  } catch {
    return;
  }
}

/** Dopisuje zdarzenie do dziennika (z rotacją) i odświeża stan `web.json`. */
function append(event: PreviewEvent, settings: PreviewSettings): void {
  const root = join(settings.sessionDir, "preview");
  mkdirSync(root, { recursive: true, mode: DIRECTORY_MODE });
  const journal = join(root, "events.jsonl");
  rotate(journal, settings.maxBytes);
  appendFileSync(journal, JSON.stringify(event) + "\n", { mode: FILE_MODE });
  const latest = join(root, "web.json");
  const items = [event, ...load(latest)].slice(0, settings.keep);
  writeFileSync(latest, JSON.stringify(items, null, 1), { mode: FILE_MODE });
}

/**
 * Zapisuje zdarzenie podglądu rodzaju `web`; pola dodatkowe o wartości pustej są pomijane, napisy
 * maskowane. Wyłączony kanał albo błąd zapisu daje `undefined` i nie przerywa narzędzia.
 */
function emitWeb(settings: PreviewSettings, tool: string, state: PreviewState, target: string, summary: string, extra: Record<string, unknown> = {}): PreviewEvent | undefined {
  if (!settings.enabled) return undefined;
  try {
    const event: PreviewEvent = { ts: new Date(settings.clock.now()).toISOString(), tool, family: tool, kind: "web", state, target, summary };
    for (const [key, value] of Object.entries(extra)) {
      const empty = value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
      if (!empty) event[key] = value;
    }
    const masked = maskValue(event) as PreviewEvent;
    append(masked, settings);
    return masked;
  } catch {
    return undefined;
  }
}

/** Odczytuje ostatnie zdarzenia `web` ze stanu podglądu w katalogu sesji. */
function latestWeb(sessionDir: string): PreviewEvent[] {
  return load(join(sessionDir, "preview", "web.json"));
}

export { emitWeb, latestWeb };
export type { PreviewEvent, PreviewSettings, PreviewState };
