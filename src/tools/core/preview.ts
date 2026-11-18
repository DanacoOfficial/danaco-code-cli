// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kanału podglądu operatora. Odpowiada za zapis zdarzeń (procesy, wyszukiwania, zmiany
// plików, zadania, agenci, sieć) do `preview/events.jsonl` z rotacją, stan ostatnich zdarzeń
// każdego rodzaju, pliki diff zmian oraz widok Markdown; błąd podglądu nie zmienia wyniku
// narzędzia.

import { appendFileSync, chmodSync, closeSync, constants, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, join } from "node:path";
import { writableSessionDir } from "./environment.ts";
import type { CoreRuntime } from "./environment.ts";
import { mask, maskResult } from "./mask.ts";
import { sessionDir } from "./results-output.ts";
import { coreSettings, previewEnabled } from "./settings.ts";

// --- Słowniki rodzajów i stanów ---
/** Rodzaje zdarzeń podglądu. */
const PREVIEW_KINDS = ["task", "process", "search", "change", "agent", "vm", "report", "web", "git"] as const;
/** Stany zdarzenia. */
const PREVIEW_STATES = ["running", "ok", "error", "stopped"] as const;
/** Rodzaje, dla których nowe zdarzenie zastępuje poprzednie o tym samym kluczu. */
const DEDUPLICATED = ["process", "task", "agent", "vm"];
/** Rodziny nazw narzędzi (pierwszy człon nazwy). */
const FAMILIES = ["Search", "Task", "Agent", "Vm", "Programs", "Cron", "Git"];
/** Tryb pliku zdarzeń i stanu. */
const FILE_MODE = 0o660;
/** Tryb pliku diff: niesie treść pliku, więc tylko konto sesji. */
const DIFF_MODE = 0o600;
/** Tryb katalogów podglądu. */
const DIRECTORY_MODE = 0o770;

/** Rodzaj zdarzenia podglądu. */
type PreviewKind = (typeof PREVIEW_KINDS)[number];
/** Zdarzenie podglądu zapisane w dzienniku. */
type PreviewEvent = Record<string, unknown> & { ts: string; tool: string; family: string; kind: string; state: string; target: string; summary: string };

/** Licznik kolejny diffów w procesie. */
const sequence = { n: 0 };

// --- Katalog podglądu ---
/**
 * Katalog podglądu: `preview/` w zapisywalnym `$DANACO_SESSION`, a bez niego w katalogu wyników
 * sesji; `create` tworzy go razem z `diffs/` z trybem 0770.
 */
function previewDirectory(create: boolean, runtime: CoreRuntime): string {
  const session = writableSessionDir(runtime.env);
  const base = session || sessionDir(runtime.sessionId, create, runtime.env);
  const path = join(base, "preview");
  if (create) {
    for (const item of [path, join(path, "diffs")]) {
      mkdirSync(item, { mode: DIRECTORY_MODE, recursive: true });
      try {
        chmodSync(item, DIRECTORY_MODE);
      } catch {
        continue;
      }
    }
  }
  return path;
}

/** Rodzina nazwy narzędzia albo pusty napis dla nazwy bez rodziny. */
function family(name: string): string {
  for (const candidate of [...FAMILIES].sort((left, right) => right.length - left.length)) {
    const next = name.charAt(candidate.length);
    if (name.startsWith(candidate) && (name.length === candidate.length || !/^\p{Ll}$/u.test(next))) return candidate;
  }
  return "";
}

/** Czas zegara w ISO z milisekundami i sufiksem `Z`. */
function isoNow(now: number): string {
  return new Date(now).toISOString();
}

/** Maskuje poświadczenia w polach zdarzenia rekurencyjnie (napisy, tablice, obiekty). */
function maskFields(value: unknown, runtime: CoreRuntime): unknown {
  if (typeof value === "string") return mask(value, runtime);
  if (Array.isArray(value)) return value.map((item) => maskFields(item, runtime));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, maskFields(item, runtime)]));
  return value;
}

/** Zapisuje nowy plik przez plik tymczasowy i `rename`. */
function writeNew(path: string, data: Buffer, mode: number): void {
  const temp = path + "." + process.pid + ".tmp";
  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC, mode);
  try {
    writeSync(fd, data);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
}

/** Czyta listę zdarzeń z pliku stanu; brak pliku albo zły JSON daje pustą listę. */
function load(path: string): Record<string, unknown>[] {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  } catch {
    return [];
  }
}

/** Klucz deduplikacji zdarzenia: `job`, potem `task_ref`, potem `target`. */
function key(item: Record<string, unknown>): unknown {
  return item["job"] || item["task_ref"] || item["target"];
}

/** Czas zegara w postaci `YYYYmmdd-HHMMSS` (czas lokalny). */
function fileStamp(now: number): string {
  const date = new Date(now);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + "-" + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
}

// --- Pliki diff zmian ---
/** Usuwa najstarsze pliki `.diff` ponad limit liczby i sumy rozmiarów; zwraca liczbę usuniętych. */
function pruneDiffs(folder: string, maxFiles: number | undefined, maxBytes: number | undefined, runtime: CoreRuntime): number {
  const settings = coreSettings(runtime.env);
  const fileLimit = maxFiles ?? settings.PREVIEW_DIFFS_MAX_FILES;
  const byteLimit = maxBytes ?? settings.PREVIEW_DIFFS_MAX_BYTES;
  let entries: { path: string; mtime: number; size: number }[];
  try {
    entries = readdirSync(folder)
      .filter((name) => name.endsWith(".diff"))
      .map((name) => join(folder, name))
      .filter((path) => statSync(path).isFile())
      .map((path) => ({ path, mtime: statSync(path).mtimeMs, size: statSync(path).size }));
  } catch {
    return 0;
  }
  entries.sort((left, right) => right.mtime - left.mtime);
  let total = 0;
  let removed = 0;
  entries.forEach((entry, index) => {
    total += entry.size;
    if (index >= fileLimit || total > byteLimit) {
      try {
        unlinkSync(entry.path);
        removed += 1;
      } catch {
        return;
      }
    }
  });
  return removed;
}

/**
 * Zapisuje zamaskowany diff zmiany pliku i zwraca ścieżkę pliku `.diff`; pusty napis przy
 * wyłączonym podglądzie, pustym diffie albo błędzie zapisu.
 */
function storeDiff(target: string, diffText: string, runtime: CoreRuntime): string {
  if (!previewEnabled(runtime.env) || !diffText.trim()) return "";
  try {
    const settings = coreSettings(runtime.env);
    sequence.n += 1;
    const seq = sequence.n;
    const base = (basename(target) || "plik").slice(0, settings.PREVIEW_NAME_MAX);
    const root = previewDirectory(true, runtime);
    const path = join(root, "diffs", fileStamp(runtime.clock.now()) + "-" + process.pid + "-" + String(seq).padStart(4, "0") + "-" + base + ".diff");
    const [masked] = maskResult(diffText, runtime);
    writeNew(path, Buffer.from(masked, "utf8").subarray(0, settings.PREVIEW_DIFF_MAX_BYTES), DIFF_MODE);
    if (seq % settings.PREVIEW_PRUNE_EVERY === 1) pruneDiffs(join(root, "diffs"), undefined, undefined, runtime);
    return path;
  } catch {
    return "";
  }
}

// --- Zapis zdarzenia ---
/** Przenosi dziennik do `<nazwa>.1`, gdy przekracza limit bajtów; brak dziennika jest pomijany. */
function rotateIfLarge(journal: string, maxBytes: number): void {
  try {
    if (statSync(journal).size > maxBytes) renameSync(journal, journal + ".1");
  } catch {
    return;
  }
}

/** Dopisuje zdarzenie do `events.jsonl` z rotacją i odświeża plik stanu rodzaju. */
function append(event: PreviewEvent, runtime: CoreRuntime): void {
  const settings = coreSettings(runtime.env);
  const root = previewDirectory(true, runtime);
  const journal = join(root, "events.jsonl");
  rotateIfLarge(journal, settings.PREVIEW_MAX_BYTES);
  appendFileSync(journal, JSON.stringify(event) + "\n", { mode: FILE_MODE });
  const latestPath = join(root, event.kind + ".json");
  let items = load(latestPath);
  const eventKey = key(event);
  if (DEDUPLICATED.includes(event.kind) && eventKey) items = items.filter((item) => key(item) !== eventKey);
  items.unshift(event);
  writeNew(latestPath, Buffer.from(JSON.stringify(items.slice(0, settings.PREVIEW_KEEP_PER_KIND), null, 1), "utf8"), FILE_MODE);
}

/**
 * Zapisuje zdarzenie podglądu (pola tekstowe zamaskowane) i zwraca je; `null` przy wyłączonym
 * podglądzie, nieznanym rodzaju albo błędzie zapisu. Pola dodatkowe puste są pomijane.
 */
function emit(
  kind: string,
  tool: string,
  state: string,
  target: string,
  summary: string,
  extra: Record<string, unknown>,
  runtime: CoreRuntime,
): PreviewEvent | null {
  if (!previewEnabled(runtime.env) || !(PREVIEW_KINDS as readonly string[]).includes(kind)) return null;
  try {
    const event: PreviewEvent = {
      ts: isoNow(runtime.clock.now()),
      tool,
      family: family(tool) || tool,
      kind,
      state: (PREVIEW_STATES as readonly string[]).includes(state) ? state : "ok",
      target,
      summary,
    };
    for (const [name, value] of Object.entries(extra)) {
      const empty = value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0) || (typeof value === "object" && !Array.isArray(value) && Object.keys(value as object).length === 0);
      if (!empty) event[name] = value;
    }
    const masked = maskFields(event, runtime) as PreviewEvent;
    append(masked, runtime);
    return masked;
  } catch {
    return null;
  }
}

/** Ostatnie zdarzenia rodzaju z pliku stanu. */
function latest(kind: string, runtime: CoreRuntime): Record<string, unknown>[] {
  return load(join(previewDirectory(false, runtime), kind + ".json"));
}

// --- Widok Markdown ---
/** Tytuły sekcji widoku w kolejności renderowania. */
const TITLES: [string, string][] = [
  ["process", "Procesy"],
  ["search", "Wyszukiwania"],
  ["change", "Zmiany plików"],
  ["git", "Git"],
  ["web", "Sieć"],
  ["agent", "Agenci"],
  ["task", "Zadania"],
  ["vm", "Maszyny"],
  ["report", "Raport"],
];

/** Widok podglądu: ostatnie zdarzenia każdego rodzaju w tabelach Markdown. */
function renderPreviewMarkdown(runtime: CoreRuntime): string {
  const settings = coreSettings(runtime.env);
  const lines = ["# Podgląd sesji", ""];
  for (const [kind, title] of TITLES) {
    const items = latest(kind, runtime);
    if (items.length === 0) continue;
    lines.push("## " + title, "", "| czas | stan | narzędzie | cel | opis |", "|---|---|---|---|---|");
    for (const item of items.slice(0, settings.PREVIEW_ROWS)) {
      const target = String(item["target"] ?? "").replace(/\|/g, "\\|").slice(0, settings.PREVIEW_TARGET_MAX);
      let summary = String(item["summary"] ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, settings.PREVIEW_SUMMARY_MAX);
      if (item["diff_ref"]) summary += " ([diff](" + String(item["diff_ref"]) + "))";
      lines.push("| " + String(item["ts"] ?? "").slice(11, 19) + " | " + String(item["state"] ?? "") + " | " + String(item["tool"] ?? "") + " | " + target + " | " + summary + " |");
    }
    lines.push("");
  }
  if (lines.length === 2) lines.push("Brak zdarzeń podglądu.");
  return lines.join("\n") + "\n";
}

export { PREVIEW_KINDS, PREVIEW_STATES, previewDirectory, pruneDiffs, storeDiff, emit, latest, renderPreviewMarkdown, family };
export type { PreviewKind, PreviewEvent };
