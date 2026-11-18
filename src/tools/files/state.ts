// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rejestru odczytów sesji. Odpowiada za zapis odczytanych plików (sha256, mtime, rozmiar,
// odczyt częściowy z zakresami wierszy), migawki treści dla diff_since oraz trwałość w pliku
// JSON sesji; jest podstawą kontroli „plik zmieniony od odczytu” przy Edit i Write.

import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { realpathLenient } from "./guard.ts";
import type { EnvSource } from "../../config/index.ts";
import { stateDir } from "./settings.ts";
import type { FilesSettings } from "./settings.ts";

// --- Wpis rejestru i scalanie zakresów ---
/**
 * Zapis jednego odczytu: skrót całego pliku, czas zmiany, rozmiar, znacznik częściowy i zakresy.
 */
interface ReadEntry {
  sha256: string;
  mtime: number;
  size: number | null;
  partial: boolean;
  ranges: number[][] | null;
  time: number;
}

/** Scala pary `[od, do]` (nakładające się i sąsiadujące łączy) i sortuje rosnąco. */
function mergeSpans(spans: Iterable<readonly [number, number] | number[]>): number[][] {
  const sorted = [...spans].map(([a, b]) => [Number(a), Number(b)] as [number, number]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const merged: number[][] = [];
  for (const [low, high] of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && low <= last[1]! + 1) last[1] = Math.max(last[1]!, high);
    else merged.push([low, high]);
  }
  return merged;
}

/** Łączy nowy odczyt z poprzednim: pełny odczyt nie jest obniżany, zmiana skrótu zeruje zakresy. */
function combined(previous: ReadEntry | undefined, sha256: string, partial: boolean, ranges: number[][] | undefined): [boolean, number[][] | null] {
  if (!partial) return [false, null];
  let spans = (ranges ?? []).map((span) => [...span]);
  if (previous !== undefined && previous.sha256 === sha256) {
    if (!previous.partial) return [false, null];
    spans = spans.concat(previous.ranges ?? []);
  }
  return [true, mergeSpans(spans)];
}

// --- Trwałość: pamięć procesu i plik JSON sesji ---
/** Pamięć procesu: sesja → klucz ścieżki → wpis. */
const MEMORY = new Map<string, Map<string, ReadEntry>>();

/** Nazwa sesji bezpieczna jako nazwa katalogu. */
function safeSession(session: string): string {
  return (session || "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80) || "session";
}

/** Klucz pliku w rejestrze: ścieżka po rozwiązaniu dowiązań. */
function registryKey(path: string): string {
  return realpathLenient(path);
}

/** Tworzy katalog prywatny (0700); zwraca, czy katalog jest dostępny. */
function ensureDir(directory: string): boolean {
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    return true;
  } catch {
    return false;
  }
}

/** Zapis atomowy pliku tekstowego 0600 przez plik tymczasowy i podmianę. */
function atomicWriteText(path: string, text: string): void {
  const temporary = join(dirname(path), ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2));
  writeFileSync(temporary, text, { encoding: "utf-8", mode: 0o600 });
  chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}

/**
 * Rejestr odczytów sesji; katalog stanu i limity pochodzą z ustawień i przekazanego środowiska,
 * czas z zegara wywołującego.
 */
class ReadRegistry {
  readonly #settings: FilesSettings;
  readonly #session: string;
  readonly #now: () => number;
  readonly #env: EnvSource;

  /** Przyjmuje ustawienia, identyfikator sesji, zegar i przekazane środowisko. */
  constructor(settings: FilesSettings, session: string, now: () => number, env: EnvSource) {
    this.#settings = settings;
    this.#session = session;
    this.#now = now;
    this.#env = env;
  }

  /** Katalog sesji w katalogu stanu. */
  sessionDir(): string {
    return join(stateDir(this.#settings, this.#env), safeSession(this.#session));
  }

  /** Czyta wpisy rejestru z pliku sesji; brak albo błąd pliku daje pusty rejestr. */
  #readDisk(): Record<string, ReadEntry> {
    try {
      const data: unknown = JSON.parse(readFileSync(join(this.sessionDir(), "reads.json"), "utf-8"));
      return typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Record<string, ReadEntry>) : {};
    } catch {
      return {};
    }
  }

  /** Zapisuje odczyt pliku; `ranges` (pary `[od, do]`) dotyczy odczytu częściowego. */
  recordRead(path: string, sha256: string, mtime: number, size: number | null = null, partial = false, ranges?: number[][]): void {
    const key = registryKey(path);
    const previous = this.getRead(path);
    const [isPartial, spans] = combined(previous, sha256, partial, ranges);
    const entry: ReadEntry = { sha256, mtime, size, partial: isPartial, ranges: spans, time: this.#now() / 1000 };
    let bucket = MEMORY.get(this.#session);
    if (bucket === undefined) {
      bucket = new Map();
      MEMORY.set(this.#session, bucket);
    }
    bucket.set(key, entry);
    const directory = this.sessionDir();
    if (!ensureDir(directory)) return;
    try {
      const merged = this.#readDisk();
      merged[key] = entry;
      const keys = Object.keys(merged);
      if (keys.length > this.#settings.STATE_MAX_ENTRIES) {
        keys.sort((a, b) => (merged[a]!.time ?? 0) - (merged[b]!.time ?? 0));
        for (const old of keys.slice(0, keys.length - this.#settings.STATE_MAX_ENTRIES)) delete merged[old];
      }
      atomicWriteText(join(directory, "reads.json"), JSON.stringify(merged));
    } catch {
      return;
    }
  }

  /** Ostatni odczyt pliku w sesji (pamięć procesu, potem dysk) albo `undefined`. */
  getRead(path: string): ReadEntry | undefined {
    const key = registryKey(path);
    let entry = MEMORY.get(this.#session)?.get(key);
    const disk = this.#readDisk()[key];
    if (disk !== undefined && (entry === undefined || (disk.time ?? 0) > (entry.time ?? 0))) entry = disk;
    return entry === undefined ? undefined : { ...entry };
  }

  /** Ścieżka pliku migawki treści dla ścieżki źródłowej. */
  #snapshotPath(path: string): string {
    const digest = createHash("sha256").update(registryKey(path), "utf-8").digest("hex").slice(0, 24);
    return join(this.sessionDir(), "snapshots", digest);
  }

  /** Usuwa najstarsze migawki ponad limit `STATE_MAX_SNAPSHOTS`. */
  #pruneSnapshots(directory: string): void {
    let entries: [number, string][] = [];
    try {
      entries = readdirSync(directory).map((name) => join(directory, name)).map((item) => [statSync(item).mtimeMs, item]);
    } catch {
      return;
    }
    entries.sort((a, b) => a[0] - b[0]);
    for (const [, item] of entries.slice(0, Math.max(entries.length - this.#settings.STATE_MAX_SNAPSHOTS, 0))) {
      try {
        unlinkSync(item);
      } catch {
        continue;
      }
    }
  }

  /** Zapisuje treść ostatnio odczytanego pliku (jedna migawka na plik); `maxBytes` ≤ 0 wyłącza. */
  saveSnapshot(path: string, sha256: string, text: string, maxBytes: number): boolean {
    if (maxBytes <= 0 || Buffer.byteLength(text, "utf-8") > maxBytes) return false;
    const target = this.#snapshotPath(path);
    if (!ensureDir(dirname(target))) return false;
    try {
      atomicWriteText(target, JSON.stringify({ sha256, text }));
    } catch {
      return false;
    }
    this.#pruneSnapshots(dirname(target));
    return true;
  }

  /** `[sha256, treść]` poprzedniej migawki albo `undefined`. */
  loadSnapshot(path: string): [string, string] | undefined {
    try {
      const data = JSON.parse(readFileSync(this.#snapshotPath(path), "utf-8")) as { sha256?: unknown; text?: unknown };
      if (typeof data.sha256 !== "string" || typeof data.text !== "string") return undefined;
      return [data.sha256, data.text];
    } catch {
      return undefined;
    }
  }
}

/** Czyści pamięć procesu (testy odtwarzające nowy proces). */
function clearRegistryMemory(): void {
  MEMORY.clear();
}

export { ReadRegistry, clearRegistryMemory, mergeSpans, safeSession, registryKey, atomicWriteText, ensureDir };
export type { ReadEntry };
