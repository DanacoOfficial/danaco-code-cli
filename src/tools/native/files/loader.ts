// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/loader (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł rozwiązuje ścieżkę pliku z poszanowaniem kontroli dostępu,
//   wczytuje treść pliku tekstowego z pamięci podręcznej sesji albo z dysku z przestrzeganiem
//   limitów rozmiaru oraz wyznacza elementy strukturalne pliku. Dekodowanie treści odrzuca
//   dane niebędące tekstem w kodowaniu UTF-8.
// Zależności: moduł `node:fs`, klasa błędu i typ kontekstu z sektora rdzenia narzędzi,
//   funkcje przetwarzania tekstu z programu bezpieczeństwa oraz moduły `common`, `settings`
//   i `state` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { decodeText, outline, sha256, splitLines } from "../safety/index.ts";
import type { Element } from "../safety/index.ts";
import { formatSize } from "./common.ts";
import type { FilesSettings } from "./settings.ts";
import { readState } from "./state.ts";
import type { CachedFile } from "./state.ts";

/** Plik tekstowy gotowy do wyboru zakresu: ścieżka rozwiązana, metadane i wiersze bez znaków końca. */
interface LoadedFile extends CachedFile {
  path: string;
  fromCache: boolean;
}

/** Metadane pliku potrzebne odczytowi; spełniają je `Stats` hosta lokalnego i metadane celu zdalnego. */
interface FileMeta {
  mtimeMs: number;
  size: number;
  isDirectory(): boolean;
  isFile(): boolean;
}

/** Zlokalizowany plik gotowy do odczytu: rozwiązana ścieżka bezwzględna oraz metadane systemu plików. */
interface Located {
  path: string;
  stats: FileMeta;
  /** Plik leży na celu zdalnym: treść odczytuje transport, a obrazy i dokumenty PDF nie są obsługiwane. */
  remote?: true;
}

/** Sprawdza ścieżkę w strażnicy i zwraca metadane pliku na celu zdalnym; brak pliku i katalog są błędami z podpowiedzią. */
async function locateRemote(context: ToolContext, raw: string): Promise<Located> {
  const path = context.guard.check("read", raw, context.cwd);
  const meta = await context.transport.fs.stat(path).catch(() => null);
  if (meta === null) throw new ToolError("not_found", "Plik nie istnieje: " + path + ".", "Ścieżkę wskaże SearchFile.");
  if (meta.isDirectory) throw new ToolError("is_directory", "Ścieżka jest katalogiem: " + path + ".", "Listę plików zwraca SearchFile.");
  if (!meta.isFile) throw new ToolError("not_regular", "Ścieżka nie jest zwykłym plikiem: " + path + ".");
  return { path, remote: true, stats: { mtimeMs: meta.modifiedMs, size: meta.size, isDirectory: () => false, isFile: () => true } };
}

/** Sprawdza ścieżkę w strażnicy i zwraca metadane; brak pliku i katalog są błędami z podpowiedzią. */
function locate(context: ToolContext, raw: string): Located {
  const path = context.guard.check("read", raw, context.cwd);
  let stats: Stats;
  try {
    stats = statSync(path);
  } catch {
    throw new ToolError("not_found", "Plik nie istnieje: " + path + ".", "Ścieżkę wskaże SearchFile.");
  }
  if (stats.isDirectory()) throw new ToolError("is_directory", "Ścieżka jest katalogiem: " + path + ".", "Listę plików zwraca SearchFile.");
  if (!stats.isFile()) throw new ToolError("not_regular", "Ścieżka nie jest zwykłym plikiem: " + path + ".");
  return { path, stats };
}

/**
 * Dekoduje surowe bajty pliku jako tekst w kodowaniu UTF-8, pomijając znacznik kolejności bajtów.
 *
 * @param path Bezwzględna ścieżka pliku wykorzystywana w komunikacie błędu.
 * @param data Surowe bajty treści pliku.
 * @returns Zdekodowany tekst pliku.
 * @throws Błąd narzędzia klasy `binary_file`, gdy treści nie da się zdekodować jako tekst UTF-8.
 */
function decode(path: string, data: Uint8Array): string {
  const body = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf ? data.subarray(3) : data;
  const text = decodeText(body);
  if (text === null) throw new ToolError("binary_file", "Plik nie jest tekstem UTF-8: " + path + ".", "Metadane zwraca Stat; obrazy i PDF czyta Read po rozszerzeniu pliku.");
  return text;
}

/**
 * Wczytuje plik tekstowy z pamięci podręcznej sesji albo z dysku. Plik większy niż `READ_MAX_BYTES`
 * wymaga selektora zakresu (`selective`).
 */
function loadText(context: ToolContext, settings: FilesSettings, located: Located, selective: boolean): LoadedFile {
  const { path, stats } = located;
  const state = readState(context);
  const cached = state.cached(path, stats.mtimeMs, stats.size);
  if (cached !== undefined) return { ...cached, path, fromCache: true };
  if (stats.size > settings.readMaxBytes && !selective)
    throw new ToolError("too_large", "Plik ma " + formatSize(stats.size) + ", więcej niż limit odczytu w całości (" + formatSize(settings.readMaxBytes) + ").", "Podaj selektor: offset z limit, ranges, tail, around, symbol, section albo key.");
  if (stats.size > settings.readSelectMaxBytes)
    throw new ToolError("too_large", "Plik ma " + formatSize(stats.size) + ", więcej niż limit odczytu z selektorem (" + formatSize(settings.readSelectMaxBytes) + ").", "Fragment tak dużego pliku wskazuje SearchContent z path i kontekstem -C.");
  const data = readFileSync(path);
  const text = decode(path, data);
  const entry: CachedFile = { mtimeMs: stats.mtimeMs, size: stats.size, sha256: sha256(data), text, lines: splitLines(text) };
  state.store(path, entry);
  return { ...entry, path, fromCache: false };
}

/**
 * Wczytuje plik tekstowy z celu zdalnego przez transport; ma te same limity rozmiaru co odczyt lokalny. Treść
 * przechodzi przez transport jako tekst UTF-8, więc znak zastępczy w treści oznacza plik binarny.
 */
async function loadTextRemote(context: ToolContext, settings: FilesSettings, located: Located, selective: boolean): Promise<LoadedFile> {
  const { path, stats } = located;
  const state = readState(context);
  const cached = state.cached(path, stats.mtimeMs, stats.size);
  if (cached !== undefined) return { ...cached, path, fromCache: true };
  if (stats.size > settings.readMaxBytes && !selective)
    throw new ToolError("too_large", "Plik ma " + formatSize(stats.size) + ", więcej niż limit odczytu w całości (" + formatSize(settings.readMaxBytes) + ").", "Podaj selektor: offset z limit, ranges, tail, around, symbol, section albo key.");
  if (stats.size > settings.readSelectMaxBytes)
    throw new ToolError("too_large", "Plik ma " + formatSize(stats.size) + ", więcej niż limit odczytu z selektorem (" + formatSize(settings.readSelectMaxBytes) + ").", "Fragment tak dużego pliku wskazuje SearchContent z path i kontekstem -C.");
  const raw = await context.transport.fs.readFile(path).catch((failure: unknown) => {
    throw new ToolError("read_failed", "Odczyt pliku na celu zdalnym nie powiódł się: " + path + " (" + (failure instanceof Error ? failure.message : String(failure)) + ").");
  });
  if (raw.includes("\uFFFD")) throw new ToolError("binary_file", "Plik nie jest tekstem UTF-8: " + path + ".", "Metadane zwraca Stat.");
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const entry: CachedFile = { mtimeMs: stats.mtimeMs, size: stats.size, sha256: sha256(Buffer.from(raw, "utf8")), text, lines: splitLines(text) };
  state.store(path, entry);
  return { ...entry, path, fromCache: false };
}

/** Elementy strukturalne pliku; wynik jest zapamiętywany razem z treścią. */
function elementsOf(context: ToolContext, file: LoadedFile): Element[] {
  if (file.elements !== undefined) return file.elements;
  const elements = outline(file.path, file.text);
  file.elements = elements;
  const cached = readState(context).cached(file.path, file.mtimeMs, file.size);
  if (cached !== undefined) cached.elements = elements;
  return elements;
}

export { locate, locateRemote, loadText, loadTextRemote, elementsOf };
export type { FileMeta, LoadedFile, Located };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
