// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: report (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł składa tekstową prezentację przebiegu debugowania: jednowierszowy stan,
//   wynik końcowy z potwierdzeniem pokrycia albo wykazem braków, wykaz edycji oraz wiersz wykazu.
// Zależności: funkcje i typy modułów `findings`, `ledger` i `types`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { findingsText } from "./findings.ts";
import { percent, unreadText } from "./ledger.ts";
import type { UnreadFile } from "./ledger.ts";
import type { EditEntry, Finding, RunLimit, RunRecord, RunState } from "./types.ts";

/** Polskie etykiety stanów przebiegu debugowania. */
const STATE_LABELS: Readonly<Record<RunState, string>> = { working: "pracuje", complete: "ukończony", unfinished: "niedokończony", stopped: "zatrzymany", failed: "błąd" };

const RESULT_UNREAD_FILES = 20;

/**
 * Zapisuje czas trwania w godzinach, minutach i sekundach, pomijając zerowe człony wiodące.
 *
 * @param ms Czas trwania w milisekundach.
 * @returns Czas trwania w postaci tekstu.
 */
function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const parts = [Math.floor(seconds / 3600) + "h", (Math.floor(seconds / 60) % 60) + "m", (seconds % 60) + "s"];
  if (seconds < 60) return parts[2] ?? "";
  return (seconds < 3600 ? parts.slice(1) : parts).join(" ");
}

/**
 * Opisuje limit przebiegu: czas w sekundach i liczbę tokenów albo informację o braku limitu.
 *
 * @param limit Limit przebiegu.
 * @returns Opis limitu.
 */
function limitText(limit: RunLimit): string {
  const parts = [limit.seconds > 0 ? "czas " + limit.seconds + " s" : "", limit.tokens > 0 ? "tokeny " + limit.tokens : ""].filter((item) => item !== "");
  return parts.length === 0 ? "bez limitu" : parts.join(", ");
}

/**
 * Składa jednowierszowy stan przebiegu z pokryciem, liczbami plików i wierszy, edycjami, czasem i tokenami.
 *
 * @param record Rekord przebiegu debugowania.
 * @returns Jednowierszowy opis stanu przebiegu.
 */
function statusLine(record: RunRecord): string {
  const { totals } = record;
  return [
    record.id + " " + STATE_LABELS[record.state] + (record.reason === "" || record.state === "working" ? "" : " (" + record.reason + ")") + ":",
    "pokrycie " + percent(totals) + "%,",
    "plików " + totals.filesRead + "/" + totals.files + " (pozostało " + (totals.files - totals.filesRead) + "),",
    "wierszy " + totals.linesRead + "/" + totals.lines + " (pozostało " + (totals.lines - totals.linesRead) + "),",
    "edycji " + record.edits.length + ", ustaleń " + record.findings + ", kroków " + record.steps + ",",
    "czas " + duration(record.elapsedMs) + ", tokeny " + record.tokens + (record.tokensEstimated ? " (szac.)" : "") + ",",
    "limit: " + limitText(record.limit),
  ].join(" ");
}

/**
 * Składa opis edycji wykonanych w przebiegu: operacja, plik, zakres wierszy, liczba wierszy dodanych i usuniętych oraz sposób cofnięcia.
 *
 * @param edits Wpisy edycji.
 * @returns Opis edycji w postaci tekstu.
 */
function editsText(edits: readonly EditEntry[]): string {
  return edits.map((edit) => edit.operation + " " + edit.path + " w. " + edit.fromLine + "-" + edit.toLine + " +" + edit.added + " −" + edit.removed + " (cofnięcie: Undo action=operation operation_id=" + edit.operation + ")").join("\n");
}

function confirmation(record: RunRecord): string {
  if (record.state === "complete") return "potwierdzenie: odczytano wszystkie wiersze wszystkich plików zakresu";
  return "pokrycie niepełne; nieodczytane:";
}

/**
 * Składa wynik końcowy przebiegu: stan, potwierdzenie pokrycia albo wykaz braków, ustalenia i edycje.
 *
 * @param record Rekord przebiegu debugowania.
 * @param findings Ustalenia przebiegu.
 * @param unread Wykaz plików nieodczytanych w całości.
 * @param directory Katalog plików przebiegu.
 * @returns Tekstowy wynik końcowy przebiegu.
 */
function resultText(record: RunRecord, findings: readonly Finding[], unread: readonly UnreadFile[], directory: string): string {
  const lines = [statusLine(record), confirmation(record)];
  if (record.state !== "complete") lines.push(unreadText(unread, RESULT_UNREAD_FILES) || "brak");
  lines.push(record.findingsConfirmed || findings.length > 0 ? "ustalenia:\n" + findingsText(findings, false) : "ustalenia: agent nie podał bloku ustaleń");
  if (record.edits.length > 0) lines.push("edycje:\n" + editsText(record.edits));
  lines.push("pliki przebiegu: " + directory);
  return lines.join("\n");
}

/**
 * Składa wiersz wykazu przebiegu: identyfikator, stan, postęp pokrycia plików i liczbę edycji.
 *
 * @param record Rekord przebiegu.
 * @returns Wiersz wykazu.
 */
function listLine(record: RunRecord): string {
  return record.id + " " + STATE_LABELS[record.state] + " " + percent(record.totals) + "% plików " + record.totals.filesRead + "/" + record.totals.files + " edycji " + record.edits.length + " ustaleń " + record.findings + " " + duration(record.elapsedMs) + " " + record.launcher + " " + record.repository;
}

export { STATE_LABELS, statusLine, resultText, editsText, listLine, duration, limitText };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
