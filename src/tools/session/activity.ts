// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł dziennika aktywności dla podsystemu session. Odpowiada za odczyt zdarzeń `activity.jsonl`
// i ogona `activity.md`, wiersz czytelny zdarzenia, odmianę liczebników, przycinanie i czas ISO.

import { closeSync, fstatSync, openSync, readSync, readFileSync } from "node:fs";
import { join } from "node:path";

// --- Zdarzenie dziennika i etykiety stanów ---
/** Zdarzenie dziennika `activity.jsonl`; pola są opcjonalne, bo pierwowzór pomija puste. */
interface ActivityEvent {
  v?: number;
  seq?: number;
  ts?: string;
  session?: string;
  tool?: string;
  kind?: string;
  phase?: string;
  status?: string;
  target?: string;
  digest?: string;
  elapsed_ms?: number;
  ref?: string;
  corr?: string;
  exit_code?: number;
  detail?: string[];
  truncated?: boolean;
  [key: string]: unknown;
}

/** Etykiety stanów zdarzeń w wierszu dziennika. */
const STATUS_LABELS: Record<string, string> = {
  ok: "OK",
  unchanged: "UNCHANGED",
  error: "ERROR",
  denied: "DENIED",
  limit: "LIMIT",
  running: "RUNNING",
  exited: "EXIT",
  stopped: "STOPPED",
};

/** Ustawienia szerokości wiersza dziennika. */
interface RowLayout {
  rowLimit: number;
  statusWidth: number;
  toolWidth: number;
}

// --- Odmiana, przycinanie i czas ---
/** Odmiana polska: 1 plik, 2 pliki, 5 plików, 22 pliki, 12 plików. */
function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return one;
  const tens = count % 10;
  const hundreds = count % 100;
  if (tens >= 2 && tens <= 4 && !(hundreds >= 12 && hundreds <= 14)) return few;
  return many;
}

/** Tekst w jednym wierszu, najwyżej `limit` znaków; środek zastępuje wielokropek. */
function clip(text: unknown, limit: number): string {
  const flat = String(text ?? "").split(/\s+/).filter((part) => part !== "").join(" ");
  if (flat.length <= limit) return flat;
  const head = Math.max(1, Math.floor(((limit - 1) * 2) / 3));
  return flat.slice(0, head) + "…" + flat.slice(flat.length - (limit - 1 - head));
}

/** Czas w polskim zapisie: `0,2 s`, `38,0 s`, `4 min 12 s`, `2 h 5 min`. */
function formatDuration(milliseconds: number): string {
  const seconds = milliseconds / 1000;
  if (seconds < 60) return seconds.toFixed(1).replace(".", ",") + " s";
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) return minutes + " min " + rest + " s";
  return Math.floor(minutes / 60) + " h " + (minutes % 60) + " min";
}

/** Czas epoki w milisekundach jako `RRRR-MM-DDTGG:MM:SSZ`. */
function iso(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 19) + "Z";
}

/**
 * Czas ISO UTC (`RRRR-MM-DDTGG:MM:SS`, także bez `Z` i ze spacją) jako milisekundy epoki;
 * `undefined`, gdy napis nie jest czasem.
 */
function epoch(stamp: unknown): number | undefined {
  const text = String(stamp ?? "").trim().replace(/Z$/, "").replace(" ", "T").slice(0, 19);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(text);
  if (match === null) return undefined;
  const value = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]));
  return Number.isNaN(value) ? undefined : value;
}

// --- Wiersz czytelny zdarzenia ---
/** Dopełnia napis spacjami do szerokości kolumny (bez przycinania dłuższych). */
function pad(text: string, width: number): string {
  return text.length >= width ? text : text + " ".repeat(width - text.length);
}

/**
 * Wiersz czytelny zdarzenia jak w `activity.md`: zegar, stan (z kodem wyjścia dla `exited`),
 * narzędzie, cel i digest, ogon z czasem trwania albo `[…]` dla trwających; całość najwyżej
 * `rowLimit` znaków, a wiersze `detail` z wcięciem `  > `.
 */
function formatRow(event: ActivityEvent, layout: RowLayout): string {
  const clock = (event.ts ?? "").slice(11, 19) || "00:00:00";
  let label = STATUS_LABELS[event.status ?? "ok"] ?? "OK";
  if (event.status === "exited" && event.exit_code !== undefined && event.exit_code !== null) label = label + " " + event.exit_code;
  let tail = "";
  if (event.phase === "end" && typeof event.elapsed_ms === "number") tail = " [" + formatDuration(event.elapsed_ms) + "]";
  else if (event.status === "running") tail = " […]";
  const head = clock + "Z " + pad(label, layout.statusWidth) + " " + pad(event.tool ?? "", layout.toolWidth) + " ";
  const body = (event.target ?? "-") + " — " + (event.digest || "-");
  const room = layout.rowLimit - head.length - tail.length;
  const row = head + (body.length <= room ? body : clip(body, room)) + tail;
  return [row, ...(event.detail ?? []).map((line) => "  > " + line)].join("\n");
}

// --- Odczyt plików dziennika ---
/**
 * Zdarzenia sesji z `activity.jsonl` w kolejności zapisu; uszkodzone wiersze i brak pliku dają
 * pominięcie.
 */
function iterEvents(sessionDir: string): ActivityEvent[] {
  let raw: string;
  try {
    raw = readFileSync(join(sessionDir, "activity.jsonl"), "utf8");
  } catch {
    return [];
  }
  const events: ActivityEvent[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) events.push(parsed as ActivityEvent);
    } catch {
      continue;
    }
  }
  return events;
}

/**
 * Ostatnie `limit` wierszy `activity.md` z ogona `tailBytes`; pierwszy wiersz ogona bywa ucięty
 * i jest pomijany, podobnie wiersze `  > przyczyna` i oznaczenie pliku `Danaco Agent [`.
 */
function lastEvents(sessionDir: string, limit: number, tailBytes: number): string[] {
  let descriptor: number;
  try {
    descriptor = openSync(join(sessionDir, "activity.md"), "r");
  } catch {
    return [];
  }
  let text: string;
  let size: number;
  try {
    size = fstatSync(descriptor).size;
    const start = Math.max(0, size - tailBytes);
    const buffer = Buffer.alloc(size - start);
    readSync(descriptor, buffer, 0, buffer.length, start);
    text = buffer.toString("utf8");
  } catch {
    return [];
  } finally {
    closeSync(descriptor);
  }
  let lines = text.split("\n");
  if (size > tailBytes) lines = lines.slice(1);
  const rows = lines.filter((line) => line.trim() !== "" && !line.startsWith("  > ") && !line.startsWith("Danaco Agent ["));
  return limit > 0 ? rows.slice(-limit) : [];
}

export { STATUS_LABELS, plural, clip, formatDuration, iso, epoch, formatRow, iterEvents, lastEvents };
export type { ActivityEvent, RowLayout };
