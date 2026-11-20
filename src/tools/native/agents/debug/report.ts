// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { findingsText } from "./findings.ts";
import { percent, unreadText } from "./ledger.ts";
import type { UnreadFile } from "./ledger.ts";
import type { EditEntry, Finding, RunLimit, RunRecord, RunState } from "./types.ts";

const STATE_LABELS: Readonly<Record<RunState, string>> = { working: "pracuje", complete: "ukończony", unfinished: "niedokończony", stopped: "zatrzymany", failed: "błąd" };

const RESULT_UNREAD_FILES = 20;

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const parts = [Math.floor(seconds / 3600) + "h", (Math.floor(seconds / 60) % 60) + "m", (seconds % 60) + "s"];
  if (seconds < 60) return parts[2] ?? "";
  return (seconds < 3600 ? parts.slice(1) : parts).join(" ");
}

function limitText(limit: RunLimit): string {
  const parts = [limit.seconds > 0 ? "czas " + limit.seconds + " s" : "", limit.tokens > 0 ? "tokeny " + limit.tokens : ""].filter((item) => item !== "");
  return parts.length === 0 ? "bez limitu" : parts.join(", ");
}

/** Jednowierszowy stan przebiegu: pokrycie, pliki, wiersze, edycje, czas, tokeny. */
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

function editsText(edits: readonly EditEntry[]): string {
  return edits.map((edit) => edit.operation + " " + edit.path + " w. " + edit.fromLine + "-" + edit.toLine + " +" + edit.added + " −" + edit.removed + " (cofnięcie: Undo action=operation operation_id=" + edit.operation + ")").join("\n");
}

function confirmation(record: RunRecord): string {
  if (record.state === "complete") return "potwierdzenie: odczytano wszystkie wiersze wszystkich plików zakresu";
  return "pokrycie niepełne; nieodczytane:";
}

/** Wynik końcowy przebiegu: stan, potwierdzenie pokrycia albo wykaz braków, ustalenia, edycje. */
function resultText(record: RunRecord, findings: readonly Finding[], unread: readonly UnreadFile[], directory: string): string {
  const lines = [statusLine(record), confirmation(record)];
  if (record.state !== "complete") lines.push(unreadText(unread, RESULT_UNREAD_FILES) || "brak");
  lines.push(record.findingsConfirmed || findings.length > 0 ? "ustalenia:\n" + findingsText(findings, false) : "ustalenia: agent nie podał bloku ustaleń");
  if (record.edits.length > 0) lines.push("edycje:\n" + editsText(record.edits));
  lines.push("pliki przebiegu: " + directory);
  return lines.join("\n");
}

function listLine(record: RunRecord): string {
  return record.id + " " + STATE_LABELS[record.state] + " " + percent(record.totals) + "% plików " + record.totals.filesRead + "/" + record.totals.files + " edycji " + record.edits.length + " ustaleń " + record.findings + " " + duration(record.elapsedMs) + " " + record.launcher + " " + record.repository;
}

export { STATE_LABELS, statusLine, resultText, editsText, listLine, duration, limitText };
