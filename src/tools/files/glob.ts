// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyszukiwania plików podsystemu files. Odpowiada za wzorce glob (klamry, gwiazdki,
// klasy znaków), wykluczenia w stylu gitignore, przejście drzewa z filtrami czasu, rozmiaru,
// nazwy i polityki oraz nazwy wpisów spoza UTF-8.

import { lstatSync, readdirSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { basename, join, relative } from "node:path";

// --- Czas i rozmiar z zapisu tekstowego ---
/** Mnożniki jednostek czasu względnego. */
const TIME_UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };

/**
 * Moment graniczny (sekundy Unix): czas względny (`30m`, `2h`, `7d`), data ISO albo plik wzorcowy
 * (`reference` przekształca jego ścieżkę przed odczytem czasu). Nieczytelny zapis to `Error`.
 */
function parseTimeSpec(spec: string, nowS: number, reference?: (path: string) => string): number {
  const trimmed = spec.trim();
  const relativeMatch = /^(\d+)\s*([smhdw])$/.exec(trimmed);
  if (relativeMatch !== null) return nowS - Number(relativeMatch[1]) * TIME_UNITS[relativeMatch[2]!]!;
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}Z?)?$/.test(trimmed)) {
    const iso = trimmed.replace(" ", "T") + (trimmed.length === 10 ? "T00:00:00Z" : trimmed.endsWith("Z") ? "" : "Z");
    const parsed = Date.parse(iso);
    if (!Number.isNaN(parsed)) return parsed / 1000;
  }
  const path = reference !== undefined ? reference(trimmed) : trimmed;
  try {
    return statSync(path).mtimeMs / 1000;
  } catch {
    throw new Error("unreadable time " + JSON.stringify(spec) + ": use an ISO date (2026-11-01), a relative time (2h, 7d) or a reference file path");
  }
}

/** Rozmiar w bajtach z zapisu `10k`, `2M`, `1G`; nieczytelny to `Error`. */
function parseSize(spec: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*([kKmMgG]?)[bB]?$/.exec(spec.trim());
  if (match === null) throw new Error("unreadable size " + JSON.stringify(spec) + ": use a number with suffix k, M or G, e.g. 10k");
  const factor: Record<string, number> = { "": 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
  return Math.floor(Number(match[1]) * factor[match[2]!.toLowerCase()]!);
}

// --- Wzorce glob ---
/** Rozwija `{a,b}` rekurencyjnie; ponad `maximum` alternatyw to `Error`. */
function expandBraces(pattern: string, maximum: number): string[] {
  const start = pattern.indexOf("{");
  if (start < 0) return [pattern];
  let depth = 0;
  let begin = start + 1;
  const parts: string[] = [];
  for (let index = start; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) {
        parts.push(pattern.slice(begin, index));
        const head = pattern.slice(0, start);
        const tail = pattern.slice(index + 1);
        const expanded = parts.flatMap((part) => expandBraces(head + part + tail, maximum));
        if (expanded.length > maximum) throw new Error("pattern expands to more than " + maximum + " {a,b} alternatives; simplify it");
        return expanded;
      }
    } else if (char === "," && depth === 1) {
      parts.push(pattern.slice(begin, index));
      begin = index + 1;
    }
  }
  return [pattern];
}

/** Ucieczka znaków specjalnych wyrażenia regularnego. */
function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** Jedna alternatywa wzorca glob jako fragment wyrażenia regularnego. */
function globAlternative(item: string): string {
  let out = "";
  let index = 0;
  while (index < item.length) {
    const char = item[index]!;
    if (item.startsWith("**/", index)) {
      out += "(?:.*/)?";
      index += 3;
    } else if (item.startsWith("**", index)) {
      out += ".*";
      index += 2;
    } else if (char === "*") {
      out += "[^/]*";
      index++;
    } else if (char === "?") {
      out += "[^/]";
      index++;
    } else if (char === "[") {
      const end = item.indexOf("]", index + 2);
      if (end < 0) {
        out += escapeRegex(char);
        index++;
      } else {
        const body = item.slice(index + 1, end);
        out += "[" + (body.startsWith("!") ? "^" + body.slice(1) : body).replace(/\\/g, "\\\\") + "]";
        index = end + 1;
      }
    } else {
      out += escapeRegex(char);
      index++;
    }
  }
  return out;
}

/** Wzorzec glob (`*`, `?`, `[ ]`, `**`, `{a,b}`) → wyrażenie dla ścieżki względnej z `/`. */
function globToRegex(pattern: string, braceMax: number): RegExp {
  const stripped = pattern.replace(/^\/+|\/+$/g, "");
  const alternatives = expandBraces(stripped !== "" ? stripped : pattern, braceMax).map(globAlternative);
  return new RegExp("^(?:" + alternatives.join("|") + ")$");
}

/** Wykluczenie w stylu gitignore: bez `/` pasuje do dowolnego członu, ze `/` od korzenia. */
function excludeToRegex(pattern: string, braceMax: number): RegExp {
  const body = globToRegex(pattern.replace(/\/+$/, ""), braceMax).source.slice(4, -2);
  return pattern.replace(/^\/+|\/+$/g, "").includes("/") ? new RegExp("^(?:" + body + ")(?:/.*)?$") : new RegExp("^(?:.*/)?(?:" + body + ")(?:/.*)?$");
}

/** Początkowe człony wzorca bez znaków specjalnych (od nich zaczyna się przeszukiwanie). */
function staticPrefix(pattern: string): string {
  const segments = pattern.split("/");
  const kept: string[] = [];
  for (const segment of segments) {
    if (/[*?[{]/.test(segment)) break;
    kept.push(segment);
  }
  return kept.length > 0 && kept.length === segments.length ? kept.slice(0, -1).join("/") : kept.join("/");
}

// --- Przebieg wyszukiwania ---
/** Zestawy wykluczeń katalogów. */
const EXCLUDE_PRESETS: Record<string, string[]> = {
  vcs: [".git", ".hg", ".svn", ".bzr"],
  deps: ["node_modules", "bower_components", ".venv", "venv", "site-packages", ".tox"],
  build: ["dist", "build", "target", "out", ".next", ".nuxt"],
  cache: ["__pycache__", ".cache", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".gradle", ".parcel-cache"],
};

/** Opcje wyszukiwania plików. */
interface GlobOptions {
  pattern: string;
  root: string;
  sort: string;
  order: string;
  types: string;
  maxDepth: number;
  newerThan?: number | undefined;
  olderThan?: number | undefined;
  includeHidden: boolean;
  exclude: string[];
  presets: string[];
  minSize?: number | undefined;
  maxSize?: number | undefined;
  nameRegex: string;
  timeBudgetMs: number;
  scanMax: number;
  braceMax: number;
  onProgress?: ((seen: number, matched: number) => void) | undefined;
}

/** Wpis wyniku: ścieżka, typ, rozmiar, czas zmiany i prawa. */
interface GlobEntry {
  path: string;
  type: string;
  size: number;
  mtime: number;
  mode: string;
}

/** Wynik wyszukiwania: wpisy i liczniki. */
interface GlobResult {
  entries: GlobEntry[];
  hiddenByPolicy: number;
  excludedByPreset: number;
  scanned: number;
  timedOut: boolean;
}

/** Co ile przejrzanych wpisów zgłaszany jest postęp. */
const GLOB_PROGRESS_EVERY = 1000;

/** Rekord wpisu z `lstat` (gotowego albo wykonanego teraz); `undefined`, gdy wpis zniknął. */
function entryRecord(path: string, kind: string, info?: Stats): GlobEntry | undefined {
  try {
    const stats = info ?? lstatSync(path);
    return { path, type: kind, size: stats.size, mtime: stats.mtimeMs / 1000, mode: (stats.mode & 0o7777).toString(8) };
  } catch {
    return undefined;
  }
}

/** Dekoder nazw wpisów: bajty spoza UTF-8 są zapisywane jako `\xNN` (jak `scrub` pierwowzoru). */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

/** Nazwa wpisu jako tekst; nazwa spoza UTF-8 dostaje ucieczki `\xNN` dla bajtów powyżej 127. */
function entryName(raw: Buffer): string {
  try {
    return STRICT_UTF8.decode(raw);
  } catch {
    return [...raw].map((byte) => (byte < 128 ? String.fromCharCode(byte) : "\\x" + byte.toString(16).padStart(2, "0"))).join("");
  }
}

/** Przebieg wyszukiwania: filtry wpisu i zbierany wynik; polityka ścieżek jest wstrzykiwana. */
class GlobScan {
  readonly result: GlobResult = { entries: [], hiddenByPolicy: 0, excludedByPreset: 0, scanned: 0, timedOut: false };
  readonly #options: GlobOptions;
  readonly #protected: (path: string) => boolean;
  readonly #regex: RegExp;
  readonly #nameFilter: RegExp | undefined;
  readonly #allowHidden: boolean;
  readonly #blocked: Set<string>;
  readonly #excludes: RegExp[];
  readonly #deadline: number;
  readonly #monotonic: () => number;
  readonly #cache = new Map<string, boolean>();

  /** Przyjmuje opcje wyszukiwania, kontrolę ochrony ścieżek i zegar monotoniczny. */
  constructor(options: GlobOptions, isProtected: (path: string) => boolean, monotonicNow: () => number) {
    this.#options = options;
    this.#protected = isProtected;
    this.#monotonic = monotonicNow;
    this.#regex = globToRegex(options.pattern, options.braceMax);
    this.#nameFilter = options.nameRegex !== "" ? new RegExp(options.nameRegex) : undefined;
    this.#allowHidden = options.includeHidden || options.pattern.split("/").some((segment) => segment.startsWith(".") && segment !== "." && segment !== "..");
    this.#blocked = new Set(options.presets.flatMap((preset) => EXCLUDE_PRESETS[preset] ?? []));
    this.#excludes = options.exclude.map((item) => excludeToRegex(item, options.braceMax));
    this.#deadline = monotonicNow() + options.timeBudgetMs;
  }

  /** Czy ścieżka jest chroniona; wynik kontroli jest zapamiętywany. */
  #isProtected(path: string): boolean {
    let value = this.#cache.get(path);
    if (value === undefined) {
      value = this.#protected(path);
      this.#cache.set(path, value);
    }
    return value;
  }

  /** Czy ścieżka względna pasuje do któregoś wzorca wykluczeń. */
  #excluded(relativePath: string): boolean {
    return this.#excludes.some((item) => item.test(relativePath));
  }

  /** Czy wpis mieści się w filtrach wyszukiwania z opcji. */
  #withinLimits(record: GlobEntry, kind: string): boolean {
    const options = this.#options;
    if (options.newerThan !== undefined && record.mtime <= options.newerThan) return false;
    if (options.olderThan !== undefined && record.mtime >= options.olderThan) return false;
    const tooSmall = options.minSize !== undefined && record.size < options.minSize;
    const tooLarge = options.maxSize !== undefined && record.size > options.maxSize;
    return !(kind === "f" && (tooSmall || tooLarge));
  }

  /** Rozważa jeden wpis: typ, wzorzec, wykluczenia, nazwa, czas, rozmiar i polityka. */
  consider(path: string, relativePath: string, kind: string, info?: Stats): void {
    if (this.#options.types !== "" && !this.#options.types.includes(kind)) return;
    if (!this.#regex.test(relativePath) || this.#excluded(relativePath)) return;
    if (this.#nameFilter !== undefined && !this.#nameFilter.test(basename(path))) return;
    const record = entryRecord(path, kind, info);
    if (record === undefined || !this.#withinLimits(record, kind)) return;
    if (this.#isProtected(path)) {
      this.result.hiddenByPolicy++;
      return;
    }
    this.result.entries.push(record);
  }

  /** Zgłasza postęp co `GLOB_PROGRESS_EVERY` przejrzanych wpisów. */
  reportProgress(): void {
    if (this.#options.onProgress !== undefined && this.result.scanned % GLOB_PROGRESS_EVERY === 0) this.#options.onProgress(this.result.scanned, this.result.entries.length);
  }

  /** Odwiedza jeden wpis katalogu: liczy go, filtruje i zapisuje trafienie. */
  #visit(rawName: Buffer, directory: string, relativeDir: string, depth: number): [string, string, number] | undefined {
    this.result.scanned++;
    this.reportProgress();
    const name = entryName(rawName);
    const path = join(directory, name);
    const relativePath = relativeDir !== "" && relativeDir !== "." ? relativeDir + "/" + name : name;
    let info: Stats;
    try {
      info = lstatSync(Buffer.concat([Buffer.from(directory, "utf-8"), Buffer.from("/"), rawName]));
    } catch {
      return undefined;
    }
    const isLink = info.isSymbolicLink();
    const isDir = info.isDirectory();
    if (name.startsWith(".") && !this.#allowHidden) return undefined;
    if (this.#blocked.has(name) && isDir) {
      this.result.excludedByPreset++;
      return undefined;
    }
    this.consider(path, relativePath, isLink ? "l" : isDir ? "d" : "f", info);
    const descend = isDir && !isLink && (this.#options.maxDepth === 0 || depth + 1 < this.#options.maxDepth);
    if (!descend || this.#excluded(relativePath)) return undefined;
    if (this.#isProtected(path)) {
      this.result.hiddenByPolicy++;
      return undefined;
    }
    return [path, relativePath, depth + 1];
  }

  /**
   * Przegląda drzewo od `start` (stos) do wyczerpania albo przekroczenia czasu lub liczby wpisów.
   */
  walk(start: string): void {
    const root = this.#options.root;
    const stack: [string, string, number][] = [[start, start !== root ? relative(root, start) : "", 0]];
    while (stack.length > 0) {
      const [directory, relativeDir, depth] = stack.pop()!;
      if (this.#monotonic() > this.#deadline || this.result.scanned > this.#options.scanMax) {
        this.result.timedOut = true;
        break;
      }
      let entries: Buffer[];
      try {
        entries = readdirSync(directory, { encoding: "buffer" });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const child = this.#visit(entry, directory, relativeDir, depth);
        if (child !== undefined) stack.push(child);
      }
    }
  }
}

/** Wpisy pasujące do wzorca; `fileList` (np. z `rg --files`) zastępuje przechodzenie po drzewie. */
function globSearch(options: GlobOptions, isProtected: (path: string) => boolean, monotonicNow: () => number, fileList?: string[]): GlobResult {
  const scan = new GlobScan(options, isProtected, monotonicNow);
  if (fileList !== undefined) {
    for (const path of fileList) {
      scan.result.scanned++;
      scan.reportProgress();
      scan.consider(path, relative(options.root, path), "f");
    }
    return scan.result;
  }
  const prefix = staticPrefix(options.pattern);
  const start = prefix !== "" ? join(options.root, prefix) : options.root;
  try {
    if (statSync(start).isDirectory()) scan.walk(start);
  } catch {
    return scan.result;
  }
  return scan.result;
}

export { EXCLUDE_PRESETS, GLOB_PROGRESS_EVERY, GlobScan, escapeRegex, excludeToRegex, expandBraces, globSearch, globToRegex, parseSize, parseTimeSpec, staticPrefix };
export type { GlobEntry, GlobOptions, GlobResult };
