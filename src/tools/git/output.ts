// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyjścia podsystemu git. Odpowiada za zapis pliku `.diff` dla podglądu operatora,
// ucięcie długiego tekstu z przelaniem pełnej treści do pliku oraz zamianę diffu unified
// na sekcje węzła widoku `diff`.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "../../shared/index.ts";
import type { DiffHunk, DiffLine } from "../../view/index.ts";
import { maskResult } from "./guard.ts";

// --- Znacznik czasu w nazwach plików ---
/** Znacznik `RRRRMMDD-GGMMSS` z czasu zegara, do nazw plików podglądu i nadwyżki. */
function stamp(clock: Clock): string {
  const date = new Date(clock.now());
  const pad = (value: number): string => String(value).padStart(2, "0");
  return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + "-" + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
}

/** Licznik kolejnych plików w procesie, aby nazwy w tej samej sekundzie się nie powtarzały. */
let sequence = 0;

/** Oczyszcza fragment nazwy pliku do znaków bezpiecznych dla systemu plików. */
function safeName(value: string): string {
  return (value.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "file").slice(0, 80);
}

// --- Plik diffu dla podglądu ---
/**
 * Zapisuje zamaskowany diff jako plik `.diff` w katalogu podglądu i zwraca jego ścieżkę; pusty
 * diff albo błąd zapisu daje pusty napis, bo podgląd nie może zmienić wyniku narzędzia.
 */
function storeDiff(directory: string, target: string, patch: string, clock: Clock): string {
  if (!patch.trim()) return "";
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    sequence += 1;
    const path = join(directory, stamp(clock) + "-" + String(sequence).padStart(4, "0") + "-" + safeName(target) + ".diff");
    writeFileSync(path, maskResult(patch).text, { encoding: "utf8", mode: 0o600 });
    return path;
  } catch {
    return "";
  }
}

// --- Ucięcie długiego tekstu ---
/** Wynik ucięcia: tekst do zwrotu, czy ucięto i ścieżka pliku z pełną treścią. */
interface Finalized {
  text: string;
  cut: boolean;
  path: string;
}

/**
 * Ucina tekst do `limit` znaków na granicy wiersza, zapisuje pełną treść do pliku w katalogu
 * nadwyżki i dokleja wiersz sterujący `...[+NL, file=<ścieżka>]`; krótki tekst wraca bez zmian.
 */
function finalizeText(text: string, limit: number, label: string, directory: string, clock: Clock): Finalized {
  if (text.length <= limit) return { text, cut: false, path: "" };
  let cut = text.slice(0, limit);
  const newline = cut.lastIndexOf("\n");
  if (newline >= Math.floor(limit / 3)) cut = cut.slice(0, newline);
  const omitted = (text.slice(cut.length).match(/\n/g) ?? []).length + (text.endsWith("\n") ? 0 : 1);
  let path = "";
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    sequence += 1;
    path = join(directory, stamp(clock) + "-" + String(sequence).padStart(4, "0") + "-" + safeName(label) + ".txt");
    writeFileSync(path, text, { encoding: "utf8", mode: 0o600 });
  } catch {
    path = "";
  }
  return { text: cut + "\n...[+" + omitted + "L" + (path ? ", file=" + path : "") + "]", cut: true, path };
}

// --- Diff unified jako sekcje widoku ---
/**
 * Zamienia diff unified na sekcje: nagłówek `diff --git` otwiera sekcję, a wiersze dostają
 * rodzaj add, del albo ctx.
 */
function diffHunks(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | undefined;
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      current = { header: raw, lines: [] };
      hunks.push(current);
      continue;
    }
    if (current === undefined) {
      current = { lines: [] };
      hunks.push(current);
    }
    if (raw === "" && current.lines.length === 0) continue;
    const line: DiffLine = raw.startsWith("+") && !raw.startsWith("+++") ? { kind: "add", text: raw.slice(1) } : raw.startsWith("-") && !raw.startsWith("---") ? { kind: "del", text: raw.slice(1) } : { kind: "ctx", text: raw };
    current.lines.push(line);
  }
  return hunks.filter((hunk) => hunk.lines.length > 0 || hunk.header !== undefined);
}

export { storeDiff, finalizeText, diffHunks, stamp, safeName };
export type { Finalized };
