// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/command-queue.
//
// Odpowiedzialność: moduł odczytuje wiadomości Danaco Official z kolejki klienta zapisane w
// transkrypcie sesji, interpretuje operacje wstawienia, przekazania i usunięcia wpisu, paruje
// wiadomości z turami oraz rozpoznaje stan ostatniej tury, w tym przerwanie tury i oczekiwanie na
// wynik narzędzia.
//
// Zależności: biblioteki standardowe node:crypto i node:fs, moduł python-format oraz moduły
// work-mode python-io, python-errors, python-string-ops, python-value i state.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync, statSync } from "node:fs";
import { PYTHON_SPACE_CLASS, pythonStrip } from "../python-format.ts";
import { isOsError } from "./python-io.ts";
import { PythonIndexError } from "./python-errors.ts";
import { dictOrEmpty, encodeReplace, isValueError, parseJsonBytes, pythonLeftStrip, pythonLeftStripChars, pythonSplitFirst } from "./python-string-ops.ts";
import { isPyDict, pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict } from "./python-value.ts";
import { timeIso } from "./state.ts";

/** Liczba bajtów końca transkryptu poddawanych przeglądowi. */
const READ_WINDOW = 8 * 1024 * 1024;
/** Czas w sekundach po przekazaniu, w którym ponowny `enqueue` tej samej treści jest tą samą wiadomością. */
const REPEATED_ENTRY = 2.0;
/** Liczba bajtów końca transkryptu wystarczająca do znalezienia ostatniego wpisu rozmowy agenta głównego. */
const TOOLS_WINDOW = 512 * 1024;

/** Treści kolejki spoza Danaco Official: powiadomienia i komunikaty systemowe. */
const SYSTEM_CONTENT = new RegExp(
  `^[${PYTHON_SPACE_CLASS}]*(?:Another Claude session sent a message:[${PYTHON_SPACE_CLASS}]*)?` +
    "<(task-notification|system-reminder|local-command|command-name|command-message|bash-|user-prompt-submit-hook|cross-session-message)",
  "iu",
);

/** Polecenie z ukośnikiem w treści tury, zapisane znacznikami. */
const TURN_COMMAND = new RegExp(`<command-name>[${PYTHON_SPACE_CLASS}]*/?([^<${PYTHON_SPACE_CLASS}]+)[${PYTHON_SPACE_CLASS}]*</command-name>`, "u");

/** Wpis kolejki: klucz, treść, czy czeka na przekazanie i identyfikator. */
interface QueueEntry {
  klucz: string;
  tresc: string;
  oczekuje: boolean;
  uuid: string;
}

/** Ostatnie przekazanie: wpis, chwila i informacja, czy `dequeue` było bez treści. */
type LastDelivery = [QueueEntry, number | null, boolean] | null;

/** Klucz wpisu: znacznik czasu i skrót SHA-1 treści. */
function key(elapsedTime: string, content: string): string {
  return `${elapsedTime}|${createHash("sha1").update(encodeReplace(content)).digest("hex").slice(0, 12)}`;
}

/** Sekundy epoki ze znacznika czasu klienta; null, gdy nie data. */
function elapsedTime(stamp: unknown): number | null {
  return timeIso(pyStr(stamp).replaceAll("Z", "+00:00").replace(/([.,][0-9]{6})[0-9]+/, "$1"));
}

/** Czy ścieżka jest plikiem zwykłym. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Ostatnie `window` bajtów pliku i informacja, czy odczyt zaczął się za początkiem pliku. */
function tailBytes(path: string, window: number): { data: Buffer; start: number } {
  const descriptor = openSync(path, "r");
  try {
    const size = fstatSync(descriptor).size;
    const start = Math.max(0, size - window);
    const data = Buffer.alloc(size - start);
    let filled = 0;
    while (filled < data.length) {
      const read = readSync(descriptor, data, filled, data.length - filled, start + filled);
      if (read === 0) break;
      filled += read;
    }
    return { data: data.subarray(0, filled), start };
  } finally {
    closeSync(descriptor);
  }
}

/** Dzieli bajty po znaku nowego wiersza jak `bytes.split(b"\n")`. */
function splitLines(data: Buffer): Buffer[] {
  const rows: Buffer[] = [];
  let from = 0;
  for (;;) {
    const at = data.indexOf(0x0a, from);
    if (at < 0) {
      rows.push(data.subarray(from));
      return rows;
    }
    rows.push(data.subarray(from, at));
    from = at + 1;
  }
}

/** Wiersze końcowego okna pliku; pierwszy wiersz niepełny jest pomijany. */
function rowsEnd(path: string): Buffer[] {
  const { data, start } = tailBytes(path, READ_WINDOW);
  const rows = splitLines(data);
  return start > 0 && rows.length > 0 ? rows.slice(1) : rows;
}

/**
 * Treść przekazana agentowi: wpis użytkownika, załącznik `queued_command` albo prompt odrzucony
 * przez hook.
 */
function textEntry(data: PyDict): string | null {
  if (data["type"] === "attachment") {
    const attachment = pyTruthy(data["attachment"]) ? data["attachment"] : {};
    if (isPyDict(attachment) && attachment["type"] === "queued_command") {
      return typeof attachment["prompt"] === "string" ? attachment["prompt"] : null;
    }
    return null;
  }
  if (data["type"] === "user" && !pyTruthy(data["isMeta"])) {
    const content = dictOrEmpty(data["message"])["content"];
    if (typeof content === "string") return content;
    if (Array.isArray(content) && content.length === 1 && isPyDict(content[0]) && content[0]["type"] === "text") {
      const text = content[0]["text"];
      return pyStr(pyTruthy(text) ? text : "");
    }
    return null;
  }
  if (data["type"] === "system") {
    const content = data["content"];
    if (typeof content === "string" && content.includes("Original prompt: ")) {
      return pythonStrip(content.slice(content.lastIndexOf("Original prompt: ") + "Original prompt: ".length));
    }
  }
  return null;
}

/** Czy wpis kolejki `content` to wiadomość, od której klient zaczął turę z treścią `text`. */
function matches(content: string, text: string): boolean {
  if (content === text || pythonStrip(content) === pythonStrip(text) || text.endsWith(":" + pythonLeftStripChars(content, "/"))) return true;
  const command = TURN_COMMAND.exec(text);
  if (command && pythonLeftStrip(content).startsWith("/")) {
    let name = "";
    if (pythonStrip(content) !== "/") {
      const parts = pythonSplitFirst(pythonLeftStrip(content).slice(1));
      if (parts.length === 0) throw new PythonIndexError("list index out of range");
      name = parts[0] as string;
    }
    return name === command[1] || (command[1] as string).endsWith(":" + name);
  }
  return false;
}

/**
 * Wiadomość, od której klient zaczął turę, nie czeka już w kolejce, nawet bez pasującego
 * `dequeue`.
 */
function markStarted(entries: QueueEntry[], raw: Buffer, last: LastDelivery): void {
  let data;
  try {
    data = parseJsonBytes(raw);
  } catch (failure) {
    if (isValueError(failure)) return;
    throw failure;
  }
  const text = isPyDict(data) ? textEntry(data) : null;
  if (!text) return;
  if (last && matches(last[0].tresc, text)) return;
  if (last && last[2]) last[0].oczekuje = true;
  for (const entry of entries) {
    if (entry.oczekuje && matches(entry.tresc, text)) {
      entry.oczekuje = false;
      break;
    }
  }
}

/**
 * Wpis ponownie wstawiony tuż po przekazaniu albo null; wpis po `dequeue` bez treści wraca do
 * oczekujących.
 */
function repeatedEntry(entries: QueueEntry[], last: LastDelivery, content: string, moment: number | null): QueueEntry | null {
  if (!last || moment === null || last[1] === null || !(0 <= moment - last[1] && moment - last[1] <= REPEATED_ENTRY)) return null;
  const [delivered, , withoutContent] = last;
  if (delivered.tresc === content) return delivered;
  if (!withoutContent) return null;
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index] as QueueEntry;
    if (entry.tresc === content && entry.oczekuje) {
      delivered.oczekuje = true;
      return entry;
    }
  }
  return null;
}

/** Ostatnie wiersze rozmowy agenta głównego z końca transkryptu; null przy błędzie odczytu. */
function conversationRows(path: string): Buffer[] | null {
  try {
    return splitLines(tailBytes(path, TOOLS_WINDOW).data);
  } catch (failure) {
    if (isOsError(failure)) return null;
    throw failure;
  }
}

/** Czy wiersz może być wpisem rozmowy. */
function mayBeConversation(row: Buffer): boolean {
  return row.includes('"assistant"') || row.includes('"user"');
}

/** Wpis JSON wiersza albo undefined przy błędzie JSON. */
function parseRow(row: Buffer): ReturnType<typeof parseJsonBytes> | undefined {
  try {
    return parseJsonBytes(row);
  } catch (failure) {
    if (isValueError(failure)) return undefined;
    throw failure;
  }
}

/**
 * Znacznik czasu przerwania, gdy rozmowa agenta głównego kończy się wpisem „[Request interrupted
 * by user”.
 */
function interruptedTurn(path: string | null | undefined): string | null {
  if (!path || !isFile(path)) return null;
  const rows = conversationRows(path);
  if (rows === null) return null;
  for (const row of [...rows].reverse()) {
    if (!mayBeConversation(row)) continue;
    const data = parseRow(row);
    if (data === undefined) continue;
    if (!isPyDict(data) || pyTruthy(data["isSidechain"]) || (data["type"] !== "user" && data["type"] !== "assistant")) continue;
    const text = data["type"] === "user" ? textEntry(data) : null;
    if (text && text.startsWith("[Request interrupted by user")) return pyStr(pyTruthy(data["timestamp"]) ? data["timestamp"] : "?");
    return null;
  }
  return null;
}

/**
 * Czy agent główny czeka na wynik narzędzia na pierwszym planie (ostatni wpis to `tool_use` bez
 * wyniku).
 */
function lastsTool(path: string | null | undefined): boolean {
  if (!path || !isFile(path)) return false;
  const rows = conversationRows(path);
  if (rows === null) return false;
  for (const row of [...rows].reverse()) {
    if (!mayBeConversation(row)) continue;
    const data = parseRow(row);
    if (data === undefined) continue;
    if (!isPyDict(data) || pyTruthy(data["isSidechain"])) continue;
    if (data["type"] === "user") return false;
    if (data["type"] === "assistant") {
      const content = dictOrEmpty(data["message"])["content"];
      return Array.isArray(content) && content.some((item) => isPyDict(item) && item["type"] === "tool_use");
    }
  }
  return false;
}

/** Wiadomości Danaco Official z końca transkryptu w kolejności wpisania. */
function messages(path: string | null | undefined): QueueEntry[] {
  if (!path || !isFile(path)) return [];
  let rows: Buffer[];
  try {
    rows = rowsEnd(path);
  } catch (failure) {
    if (isOsError(failure)) return [];
    throw failure;
  }
  const entries: QueueEntry[] = [];
  let last: LastDelivery = null;
  for (const raw of rows) {
    if (!raw.includes('"queue-operation"')) {
      if (entries.length > 0 && (raw.includes('"user"') || raw.includes("Original prompt: ") || raw.includes('"queued_command"')) && !raw.includes('"tool_result"')) {
        markStarted(entries, raw, last);
        last = null;
      }
      continue;
    }
    const data = parseRow(raw);
    if (data === undefined || !isPyDict(data) || data["type"] !== "queue-operation") continue;
    const operation = data["operation"];
    const content = typeof data["content"] === "string" ? data["content"] : "";
    const moment = elapsedTime(pyTruthy(data["timestamp"]) ? data["timestamp"] : "");
    if (operation === "enqueue") {
      const again = repeatedEntry(entries, last, content, moment);
      last = null;
      if (again !== null) {
        again.oczekuje = true;
        continue;
      }
      entries.push({ klucz: key(pyStr(pyTruthy(data["timestamp"]) ? data["timestamp"] : ""), content), tresc: content, oczekuje: true, uuid: pyStr(pyTruthy(data["uuid"]) ? data["uuid"] : "") });
    } else if (operation === "dequeue" || operation === "remove") {
      for (const entry of entries) {
        if (entry.oczekuje && (!content || entry.tresc === content)) {
          entry.oczekuje = false;
          last = [entry, moment, !content];
          break;
        }
      }
    }
  }
  return entries.filter((entry) => pythonStrip(entry.tresc) !== "" && !SYSTEM_CONTENT.test(entry.tresc));
}

export { READ_WINDOW, REPEATED_ENTRY, TOOLS_WINDOW, SYSTEM_CONTENT, TURN_COMMAND, key, elapsedTime, isFile, tailBytes, splitLines, rowsEnd, textEntry, matches, markStarted, repeatedEntry, interruptedTurn, lastsTool, messages };
export type { QueueEntry, LastDelivery };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
