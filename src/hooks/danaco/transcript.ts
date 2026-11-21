// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: transcript (warstwa hooków Danaco Code).
// Odpowiedzialność: moduł odczytuje z transkryptu sesji pochodzenie tury o podanym identyfikatorze
//   wiadomości, które wykorzystuje ustalanie roli rozmówcy w trybie pracy.
// Zależności: operacje systemu plików środowiska uruchomieniowego oraz moduły wartości i
//   zgodności z Pythonem.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { closeSync, constants, openSync, readSync } from "node:fs";
import { isPyDict } from "./work-mode/python-value.ts";
import { loadsJson } from "./python-os.ts";

/** Stała określa największą liczbę wierszy transkryptu przeglądanych przy ustalaniu pochodzenia tury. */
const MAX_ORIGIN_ROWS = 4000;

function readTextLines(path: string, limit: number): string[] {
  const descriptor = openSync(path, constants.O_RDONLY);
  try {
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const lines: string[] = [];
    let pending = "";
    const chunk = Buffer.alloc(65536);
    for (;;) {
      const count = readSync(descriptor, chunk, 0, chunk.length, null);
      pending += count === 0 ? decoder.decode() : decoder.decode(chunk.subarray(0, count), { stream: true });
      const held = count !== 0 && pending.endsWith("\r") ? "\r" : "";
      const parts = (held ? pending.slice(0, -1) : pending).split(/\r\n|\r|\n/);
      pending = (parts.pop() ?? "") + held;
      lines.push(...parts);
      if (lines.length >= limit || count === 0) break;
    }
    if (pending !== "") lines.push(pending);
    return lines.slice(0, limit);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Zwraca `origin.kind` (albo `source`) ostatniego wiersza `user` transkryptu o podanym
 * `promptId`; brak ścieżki, identyfikatora, pasującego wiersza albo błąd odczytu daje `null`.
 */
function originByPromptId(path: string, promptId: string): string | null {
  if (!path || !promptId) return null;
  let lines: string[];
  try {
    lines = readTextLines(path, MAX_ORIGIN_ROWS);
  } catch {
    return null;
  }
  let found: string | null = null;
  for (const line of lines) {
    if (!line.includes('"promptId"') || !line.includes(promptId)) continue;
    let entry: unknown;
    try {
      entry = loadsJson(line);
    } catch {
      continue;
    }
    if (!isPyDict(entry) || entry["promptId"] !== promptId) continue;
    const type = entry["type"];
    if (type !== undefined && type !== null && type !== "user") continue;
    const origin = entry["origin"];
    const kind = isPyDict(origin) ? origin["kind"] : entry["source"];
    if (typeof kind === "string" && kind !== "") found = kind;
  }
  return found;
}

export { MAX_ORIGIN_ROWS, originByPromptId };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
