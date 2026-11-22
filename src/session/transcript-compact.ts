// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-transcript-compact (sektor session Danaco Code).
// Odpowiedzialność: moduł zmniejsza rozmiar pliku transkryptu sesji, który przekroczył próg
//   objętości, usuwając wpisy poprzedzające ostatnią granicę kompakcji rozmowy. Z obszaru sprzed
//   granicy zachowywane są wiersze nieczytelne, wpis rozpoczęcia sesji, typy wpisów spoza znanych
//   klas oraz wpisy będące rodzicami wpisów położonych za granicą, natomiast ostatnie wartości
//   metadanych o semantyce „ostatni wpis wygrywa” są przenoszone tuż za granicę. Zapis odbywa się
//   przez plik tymczasowy, a plik zmieniony po odczycie pozostaje nienaruszony.
// Zależności: funkcje systemu plików oraz generator danych losowych ze standardowej biblioteki
//   środowiska uruchomieniowego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { closeSync, fstatSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";

/** Próg objętości pliku transkryptu w bajtach, poniżej którego kompakcja nie jest podejmowana. */
const COMPACT_MIN_BYTES = 5_242_880;
/** Najmniejszy udział bajtów możliwych do odzyskania w rozmiarze pliku, przy którym kompakcja jest opłacalna. */
const LOW_YIELD_RATIO = 0.1;
const FILE_MODE = 0o600;
const TRANSCRIPT_TYPES: ReadonlySet<string> = new Set(["user", "assistant", "system"]);
const CLEARED_TYPES: ReadonlySet<string> = new Set(["file-history-snapshot", "last-prompt"]);
const LAST_WINS_TYPES: ReadonlySet<string> = new Set(["custom-title", "model", "permission-mode"]);

/**
 * Przyczyna niepowodzenia kompakcji: odczyt pliku zakończonego w połowie wiersza, zmiana pliku
 * źródłowego pomiędzy odczytem a zapisem albo błąd operacji wejścia i wyjścia.
 */
type CompactFailure = "snapshot_mid_line" | "source_changed" | "io";

/**
 * Wynik próby kompakcji pliku transkryptu. Wariant `below` oznacza plik mniejszy niż próg objętości,
 * wariant `skip` brak granicy kompakcji w pliku, wariant `compacted` wykonaną kompakcję wraz z
 * rozmiarem przed i po, wariant `skipped` odstąpienie od kompakcji z powodu zbyt małego zysku wraz
 * z liczbą bajtów możliwych do odzyskania, a wariant `failed` niepowodzenie wraz z jego przyczyną.
 */
type CompactOutcome =
  | { kind: "below" }
  | { kind: "skip" }
  | { kind: "compacted"; bytesBefore: number; bytesAfter: number }
  | { kind: "skipped"; bytesBefore: number; reclaimableBytes: number }
  | { kind: "failed"; reason: CompactFailure };

interface Row {
  type?: unknown;
  subtype?: unknown;
  uuid?: unknown;
  parentUuid?: unknown;
}

interface Plan {
  boundary: number;
  keep: Set<number>;
  lastWins: Map<string, number>;
}

function parsed(line: string): Row | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null ? (value as Row) : undefined;
  } catch {
    return undefined;
  }
}

function isBoundary(row: Row | undefined): boolean {
  return row?.type === "system" && row.subtype === "compact_boundary";
}

/**
 * Rozstrzyga, czy wiersz położony przed granicą kompakcji należy zachować. Zachowywane są wiersze
 * nieczytelne, wpis rozpoczęcia sesji oraz wiersze typów spoza klas rozmowy, czyszczonych i
 * podlegających semantyce „ostatni wpis wygrywa”.
 *
 * @param row Rozpoznany wiersz transkryptu albo wartość `undefined`, gdy wiersza nie udało się odczytać.
 * @returns Wartość logiczna prawda, gdy wiersz ma zostać zachowany na swoim miejscu.
 */
function keptBefore(row: Row | undefined): boolean {
  if (row === undefined) return true;
  const type = String(row.type);
  if (type === "system" && row.subtype === "session_start") return true;
  return !TRANSCRIPT_TYPES.has(type) && !CLEARED_TYPES.has(type) && !LAST_WINS_TYPES.has(type);
}

/**
 * Oznacza do zachowania te wpisy rozmowy sprzed granicy kompakcji, które są rodzicami wpisów
 * położonych za granicą, aby łańcuch odniesień nadrzędnych pozostał spójny po kompakcji.
 *
 * @param rows Wiersze transkryptu w kolejności pliku.
 * @param plan Plan kompakcji uzupełniany o indeksy wierszy przeznaczonych do zachowania.
 */
function keepParents(rows: readonly (Row | undefined)[], plan: Plan): void {
  const positions = new Map<unknown, number>();
  rows.forEach((row, index) => {
    if (row !== undefined && TRANSCRIPT_TYPES.has(String(row.type))) positions.set(row.uuid, index);
  });
  for (const row of rows.slice(plan.boundary)) {
    const parent = row?.parentUuid === undefined || row.parentUuid === null ? undefined : positions.get(row.parentUuid);
    if (parent !== undefined && parent < plan.boundary) plan.keep.add(parent);
  }
}

function planOf(rows: readonly (Row | undefined)[]): Plan | undefined {
  const boundary = rows.findLastIndex(isBoundary);
  if (boundary < 0) return undefined;
  const plan: Plan = { boundary, keep: new Set(), lastWins: new Map() };
  rows.forEach((row, index) => {
    if (index < boundary && keptBefore(row)) plan.keep.add(index);
    if (row !== undefined && LAST_WINS_TYPES.has(String(row.type))) plan.lastWins.set(String(row.type), index);
  });
  keepParents(rows, plan);
  return plan;
}

/**
 * Składa zawartość pliku po kompakcji, zachowując kolejność wierszy. Zachowywane są wiersze położone
 * za granicą oraz wiersze oznaczone w planie, a ostatnie wartości metadanych o semantyce „ostatni
 * wpis wygrywa” pochodzące sprzed granicy są wstawiane bezpośrednio za granicą.
 *
 * @param lines Wiersze pliku transkryptu w kolejności zapisu.
 * @param plan Plan kompakcji wyznaczający granicę, zachowywane wiersze i przenoszone metadane.
 * @returns Wiersze pliku po kompakcji w docelowej kolejności zapisu.
 */
function compactedLines(lines: readonly string[], plan: Plan): string[] {
  const moved = [...plan.lastWins.values()].filter((index) => index < plan.boundary).sort((left, right) => left - right);
  const result: string[] = [];
  lines.forEach((line, index) => {
    if (index >= plan.boundary || plan.keep.has(index)) result.push(line);
    if (index === plan.boundary) for (const position of moved) result.push(lines[position] ?? "");
  });
  return result;
}

function byteLength(lines: readonly string[]): number {
  return lines.reduce((total, line) => total + Buffer.byteLength(line, "utf8") + 1, 0);
}

function writeAll(descriptor: number, text: string): void {
  const bytes = Buffer.from(text, "utf8");
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
}

/**
 * Zapisuje zawartość po kompakcji przez plik tymczasowy i atomową zmianę nazwy. Przed zmianą nazwy
 * sprawdzany jest rozmiar oraz znacznik czasu modyfikacji pliku źródłowego; gdy plik zmienił się po
 * odczycie, operacja jest przerywana, a plik docelowy pozostaje nienaruszony.
 *
 * @param path Ścieżka pliku transkryptu podlegającego kompakcji.
 * @param lines Wiersze zawartości po kompakcji przeznaczone do zapisu.
 * @param read Rozmiar i znacznik czasu modyfikacji pliku odczytane przed kompakcją.
 * @returns Wynik kompakcji: wariant wykonanej kompakcji albo wariant niepowodzenia z jego przyczyną.
 */
function replace(path: string, lines: readonly string[], read: { size: number; mtimeMs: number }): CompactOutcome {
  const temporary = path + ".compact.tmp." + randomBytes(4).toString("hex");
  const descriptor = openSync(temporary, "w", FILE_MODE);
  let renamed = false;
  try {
    writeAll(descriptor, lines.map((line) => line + "\n").join(""));
    fsyncSync(descriptor);
    const written = fstatSync(descriptor).size;
    const now = statSync(path);
    if (now.size !== read.size || now.mtimeMs !== read.mtimeMs) return { kind: "failed", reason: "source_changed" };
    renameSync(temporary, path);
    renamed = true;
    return { kind: "compacted", bytesBefore: read.size, bytesAfter: written };
  } finally {
    closeSync(descriptor);
    if (!renamed) rmSync(temporary, { force: true });
  }
}

function compactRead(path: string, read: { size: number; mtimeMs: number }): CompactOutcome {
  const text = readFileSync(path, "utf8");
  if (!text.endsWith("\n")) return { kind: "failed", reason: "snapshot_mid_line" };
  const lines = text.slice(0, -1).split("\n");
  const plan = planOf(lines.map(parsed));
  if (plan === undefined) return { kind: "skip" };
  const kept = compactedLines(lines, plan);
  const reclaimableBytes = read.size - byteLength(kept);
  if (reclaimableBytes < read.size * LOW_YIELD_RATIO) return { kind: "skipped", bytesBefore: read.size, reclaimableBytes };
  return replace(path, kept, read);
}

/**
 * Wykonuje kompakcję pliku transkryptu wskazanego ścieżką po zapisaniu granicy kompakcji rozmowy.
 *
 * Plik o rozmiarze mniejszym niż próg objętości pozostaje bez zmian. Błąd operacji wejścia i wyjścia
 * jest przechwytywany i raportowany jako niepowodzenie, a nie zgłaszany jako wyjątek.
 *
 * @param path Ścieżka pliku transkryptu przeznaczonego do kompakcji.
 * @returns Wynik kompakcji opisujący wykonaną redukcję, jej pominięcie albo niepowodzenie.
 */
function compactTranscriptFile(path: string): CompactOutcome {
  try {
    const read = statSync(path);
    if (read.size < COMPACT_MIN_BYTES) return { kind: "below" };
    return compactRead(path, read);
  } catch {
    return { kind: "failed", reason: "io" };
  }
}

export { COMPACT_MIN_BYTES, compactTranscriptFile };
export type { CompactOutcome };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
