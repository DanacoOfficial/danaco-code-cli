// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: prezentacja wyników programu harmonogramu sesji Code CLI.
// Odpowiedzialność: moduł składa dane strukturalne oraz wiersze tekstowe opisujące zadania i ich
// uruchomienia, weryfikuje wybór pól wyniku oraz udostępnia wspólne parametry schematu zgodne z
// protokołem obsługiwanym przez narzędzia.
// Zależności: moduł korzysta z funkcji formatujących oraz typów rdzenia narzędzi, a także z modułów
// schedule i store programu harmonogramu.

import { formatDuration, ToolError } from "../core/index.ts";
import type { JsonSchemaProperty, ToolResult } from "../core/index.ts";
import { formatMoment } from "./schedule.ts";
import { statusOf } from "./store.ts";
import type { RunEntry, TaskDefinition, TaskRuntime } from "./store.ts";

/** Poziom szczegółowości wiersza opisującego zadanie w wyniku. */
type Verbosity = "quiet" | "normal" | "verbose";

/** Parametry wspólne zgodne z MCP. */
const SHARED: Record<string, JsonSchemaProperty> = {
  verbosity: { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość wyniku: quiet (identyfikator i stan), normal albo verbose (z akcją i limitami). Domyślnie normal." },
  fields: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20, description: "Nazwy pól wyniku do zwrócenia w postaci pole=wartość, na przykład id, name, state, schedule, next_run, last_run, last_exit; nieznana nazwa jest odrzucana z wykazem dostępnych pól. Domyślnie wiersz zwięzły." },
  format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text albo json. Domyślnie text." },
};

const ACTION_PREVIEW = 160;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Czas lokalny serwera w zapisie ISO 8601 bez przesunięcia strefy. */
function localIso(moment: number | null): string | null {
  if (moment === null) return null;
  const date = new Date(moment);
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
}

/** Zwraca etykietę harmonogramu zadania: wyrażenie cykliczne albo opis terminu jednorazowego. */
function scheduleLabel(definition: TaskDefinition, now: number): string {
  return definition.schedule ?? "jednorazowo " + formatMoment(definition.at, now);
}

/** Dane strukturalne zadania; nazwy pól zgodne z MCP, czasy lokalne bez strefy. */
function taskData(definition: TaskDefinition, runtime: TaskRuntime, now: number): Record<string, unknown> {
  return {
    id: definition.id,
    name: definition.name,
    state: statusOf(definition, runtime, now),
    schedule: definition.schedule,
    at: localIso(definition.at),
    action: definition.command === null ? "message" : "command",
    command: definition.command,
    message: definition.message,
    next_run: localIso(runtime.next_run),
    last_run: localIso(runtime.last_run),
    last_exit: runtime.last_exit,
    run_count: runtime.run_count,
    skipped: runtime.skipped,
    max_runs: definition.max_runs,
    expires: localIso(definition.expires),
    deliver: definition.deliver,
    overlap: definition.overlap,
    run_max_chars: definition.run_max_chars ?? null,
    timeout_s: definition.timeout_s,
    cwd: definition.cwd,
    running: runtime.running,
  };
}

function lastPart(runtime: TaskRuntime, now: number): string {
  if (runtime.last_run === null) return "";
  const outcome = runtime.last_exit === null ? formatMoment(runtime.last_run, now) : String(runtime.last_exit);
  return " ostatnie " + outcome;
}

/** Składa wiersz szczegółów zadania: akcję (polecenie albo komunikat) oraz zestawienie czynnych ograniczeń. */
function detailLine(definition: TaskDefinition, now: number): string {
  const action = definition.command === null ? "komunikat: " + (definition.message ?? "") : "polecenie: " + definition.command;
  const limits = [
    definition.max_runs === null ? "" : "max " + definition.max_runs + "×",
    definition.expires === null ? "" : "wygasa " + formatMoment(definition.expires, now),
    definition.command === null ? "" : "limit " + definition.timeout_s + " s",
    definition.cwd === null ? "" : "cwd " + definition.cwd,
    definition.deliver === "always" ? "" : "deliver " + definition.deliver,
    definition.overlap === "skip" ? "" : "overlap " + definition.overlap,
    (definition.run_max_chars ?? null) === null ? "" : "wynik do " + definition.run_max_chars + " zn.",
  ].filter((part) => part !== "");
  const shortened = action.length > ACTION_PREVIEW ? action.slice(0, ACTION_PREVIEW) + "…" : action;
  return "  " + shortened.replace(/\s*\n\s*/g, " ⏎ ") + (limits.length === 0 ? "" : " (" + limits.join(", ") + ")");
}

/** Wiersz zadania: `cron-3 active every 10m następne 14:40 ostatnie 0 (12×)`. */
function taskLine(definition: TaskDefinition, runtime: TaskRuntime, now: number, verbosity: Verbosity = "normal"): string {
  const state = statusOf(definition, runtime, now);
  const head = definition.id + (definition.name === null ? "" : " [" + definition.name + "]") + " " + state;
  if (verbosity === "quiet") return head;
  const next = state === "active" && runtime.next_run !== null ? " następne " + formatMoment(runtime.next_run, now) : "";
  const count = runtime.run_count > 0 ? " (" + runtime.run_count + "×)" : "";
  const skipped = runtime.skipped > 0 ? " pominięte " + runtime.skipped : "";
  const running = runtime.running === null ? "" : " trwa " + runtime.running;
  const line = head + " " + scheduleLabel(definition, now) + next + lastPart(runtime, now) + count + skipped + running;
  return verbosity === "verbose" ? line + "\n" + detailLine(definition, now) : line;
}

/** Zwraca zwięzłe słowo opisujące wynik uruchomienia na podstawie jego stanu oraz kodu wyjścia. */
function runWord(entry: Pick<RunEntry, "state" | "exit">): string {
  if (entry.state === "ok") return "OK";
  if (entry.state === "exit") return "EXIT " + entry.exit;
  return { timeout: "TIMEOUT", stopped: "STOP", message: "komunikat", rejected: "odrzucone" }[entry.state];
}

/** Składa wiersz historii pojedynczego uruchomienia: chwilę, wyzwalacz, wynik, czas trwania oraz pliki. */
function historyLine(entry: RunEntry, now: number): string {
  const parts = [formatMoment(entry.at, now), entry.trigger === "manual" ? "ręcznie" : "termin", runWord(entry), formatDuration(entry.duration_ms), entry.work ?? "", entry.output ?? ""];
  return "  " + parts.filter((part) => part !== "").join(" ");
}

function pick(row: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(fields.filter((field) => field in row).map((field) => [field, row[field]]));
}

/** Odczytuje poziom szczegółowości z parametrów wywołania, przyjmując wartość `normal`, gdy go nie podano. */
function verbosityOf(input: Record<string, unknown>): Verbosity {
  const value = input["verbosity"];
  return value === "quiet" || value === "verbose" ? value : "normal";
}

/** Sprawdza pole `fields` wobec kluczy wierszy; nieznana nazwa pola jest błędem. Zwraca wybrane pola albo `null`. */
function checkFields(input: Record<string, unknown>, rows: Record<string, unknown>[]): string[] | null {
  const fields = Array.isArray(input["fields"]) ? (input["fields"] as string[]) : null;
  const known = new Set(rows.flatMap((row) => Object.keys(row)));
  const unknown = rows.length === 0 ? [] : (fields ?? []).filter((field) => !known.has(field));
  if (unknown.length > 0) throw new ToolError("invalid_argument", "fields: nieznane pola " + unknown.join(", ") + ".", "Dostępne pola: " + [...known].join(", ") + ".");
  return fields;
}

/** Składa wynik z wierszy tekstowych i danych strukturalnych według parametrów `format` i `fields`. */
function present(input: Record<string, unknown>, rows: Record<string, unknown>[], lines: string[], lead = ""): ToolResult {
  const fields = checkFields(input, rows);
  const data = fields === null ? rows : rows.map((row) => pick(row, fields));
  if (input["format"] === "json") return { text: JSON.stringify(data), data };
  const body = fields === null ? lines : data.map((row) => Object.entries(row).map(([key, value]) => key + "=" + String(value)).join(" "));
  return { text: [lead, ...body].filter((line) => line !== "").join("\n"), data };
}

export { SHARED, taskData, taskLine, detailLine, historyLine, runWord, checkFields, present, verbosityOf, localIso, scheduleLabel };
export type { Verbosity };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
