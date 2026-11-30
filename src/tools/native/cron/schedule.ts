// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: rozbiór oraz wyznaczanie terminów harmonogramu Code CLI.
// Odpowiedzialność: moduł rozbiera wyrażenia harmonogramu w postaci interwału oraz pięciopolowego wyrażenia
// cron, wyznacza najbliższy termin po wskazanej chwili, a także rozbiera oraz formatuje pojedyncze chwile
// czasu lokalnego serwera.
// Zależności: moduł korzysta z typu błędu ToolError rdzenia narzędzi.

import { ToolError } from "../core/index.ts";

/** Harmonogram: interwał w sekundach albo pięć zbiorów pól wyrażenia cron (czas lokalny serwera). */
interface Schedule {
  text: string;
  intervalS: number;
  minutes: number[];
  hours: number[];
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  daysAny: boolean;
  weekdaysAny: boolean;
}

const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
const INTERVAL = /^(?:every\s+|co\s+)?(\d+)\s*([smhd])$/i;
const DURATION = /^\+?(\d+)\s*([smhd])$/i;
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MAX_INTERVAL_S = 366 * 86400;
const SEARCH_DAYS = 366 * 5;
const MINUTE_MS = 60_000;

function invalid(message: string, hint = ""): ToolError {
  return new ToolError("invalid_schedule", message, hint);
}

function fieldNumber(token: string, names: readonly string[], offset: number, low: number, high: number): number {
  const named = names.indexOf(token.toLowerCase());
  const value = named >= 0 ? named + offset : /^[0-9]+$/.test(token) ? Number(token) : Number.NaN;
  if (Number.isNaN(value)) throw invalid("Niepoprawna wartość pola cron: " + token + ".");
  if (value < low || value > high) throw invalid("Wartość " + value + " poza zakresem " + low + "–" + high + ".");
  return value;
}

function fieldRange(base: string, names: readonly string[], offset: number, low: number, high: number): [number, number] {
  if (base === "*") return [low, high];
  const dash = base.indexOf("-");
  if (dash <= 0) {
    const single = fieldNumber(base, names, offset, low, high);
    return [single, single];
  }
  const from = fieldNumber(base.slice(0, dash), names, offset, low, high);
  const to = fieldNumber(base.slice(dash + 1), names, offset, low, high);
  if (to < from) throw invalid("Zakres " + base + " ma koniec przed początkiem.");
  return [from, to];
}

/** Rozbiera jedno pole cron: listy, zakresy, kroki, gwiazdkę i nazwy. */
function parseField(text: string, low: number, high: number, names: readonly string[] = [], offset = 0): number[] {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const [base = "", stepText] = part.split("/");
    const step = stepText === undefined ? 1 : /^[0-9]+$/.test(stepText) ? Number(stepText) : 0;
    if (step < 1) throw invalid("Niepoprawny krok w polu cron: " + part + ".");
    const [from, to] = fieldRange(base, names, offset, low, high);
    const end = stepText !== undefined && from === to && base !== "*" ? high : to;
    for (let value = from; value <= end; value += step) values.add(value);
  }
  return [...values].sort((left, right) => left - right);
}

function intervalSchedule(match: RegExpExecArray, minIntervalS: number): Schedule {
  const unit = (match[2] ?? "s").toLowerCase();
  const seconds = Number(match[1]) * (UNITS[unit] ?? 1);
  if (seconds < minIntervalS) throw invalid("Najkrótszy interwał to " + minIntervalS + " s.");
  if (seconds > MAX_INTERVAL_S) throw invalid("Najdłuższy interwał to 366 dni.");
  const empty = new Set<number>();
  return { text: "every " + Number(match[1]) + unit, intervalS: seconds, minutes: [], hours: [], days: empty, months: empty, weekdays: empty, daysAny: true, weekdaysAny: true };
}

/** Rozbiera harmonogram: interwał (`every 10m`, `30s`) albo wyrażenie cron z pięcioma polami. */
function parseSchedule(text: string, minIntervalS: number): Schedule {
  const value = text.trim().replace(/\s+/g, " ");
  const interval = INTERVAL.exec(value);
  if (interval !== null) return intervalSchedule(interval, minIntervalS);
  const fields = value.split(" ");
  if (fields.length !== 5) throw invalid("Harmonogram to wyrażenie cron z pięcioma polami albo interwał.", "Przykłady: */5 * * * *, every 10m, 2h.");
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = fields;
  return {
    text: value,
    intervalS: 0,
    minutes: parseField(minute, 0, 59),
    hours: parseField(hour, 0, 23),
    days: new Set(parseField(day, 1, 31)),
    months: new Set(parseField(month, 1, 12, MONTHS, 1)),
    weekdays: new Set(parseField(weekday, 0, 7, WEEKDAYS).map((item) => item % 7)),
    daysAny: day.startsWith("*"),
    weekdaysAny: weekday.startsWith("*"),
  };
}

function dayMatches(schedule: Schedule, day: Date): boolean {
  if (!schedule.months.has(day.getMonth() + 1)) return false;
  const byDay = schedule.days.has(day.getDate());
  const byWeekday = schedule.weekdays.has(day.getDay());
  return schedule.daysAny || schedule.weekdaysAny ? byDay && byWeekday : byDay || byWeekday;
}

/** Zwraca pierwszy termin ściśle po `afterMs`; brak terminu w ciągu pięciu lat jest błędem. */
function nextAfter(schedule: Schedule, afterMs: number): number {
  if (schedule.intervalS > 0) return afterMs + schedule.intervalS * 1000;
  const start = Math.floor(afterMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  const base = new Date(start);
  for (let offset = 0; offset < SEARCH_DAYS; offset += 1) {
    const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset);
    if (!dayMatches(schedule, day)) continue;
    for (const hour of schedule.hours)
      for (const minute of schedule.minutes) {
        const candidate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime();
        if (candidate >= start) return candidate;
      }
  }
  throw invalid("Harmonogram " + schedule.text + " nie ma terminu w ciągu pięciu lat.");
}

/** Rozbiera chwilę: czas względny (`2h`, `+30m`) albo datę ISO 8601; chwila musi leżeć w przyszłości. */
function parseMoment(text: string, nowMs: number, label: string): number {
  const value = text.trim();
  const relative = DURATION.exec(value);
  if (relative !== null) {
    const seconds = Number(relative[1]) * (UNITS[(relative[2] ?? "s").toLowerCase()] ?? 1);
    if (seconds <= 0) throw invalid("Parametr " + label + " wymaga czasu dodatniego.");
    return nowMs + seconds * 1000;
  }
  const moment = ISO_MOMENT.test(value) ? new Date(value.includes("T") || value.length === 10 ? value : value.replace(" ", "T")).getTime() : Number.NaN;
  const local = value.length === 10 && !Number.isNaN(moment) ? new Date(value + "T00:00:00").getTime() : moment;
  if (Number.isNaN(local)) throw invalid("Parametr " + label + " przyjmuje czas względny (2h, 30m, 1d) albo datę ISO 8601.");
  if (local <= nowMs) throw invalid("Parametr " + label + " wskazuje chwilę, która już minęła.");
  return local;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Czas lokalny bez strefy: sama godzina dla bieżącej doby, w pozostałych przypadkach data z godziną. */
function formatMoment(moment: number | null, nowMs: number): string {
  if (moment === null) return "—";
  const date = new Date(moment);
  const now = new Date(nowMs);
  const seconds = date.getSeconds() === 0 ? "" : ":" + pad(date.getSeconds());
  const time = pad(date.getHours()) + ":" + pad(date.getMinutes()) + seconds;
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  return sameDay ? time : date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + " " + time;
}

export { parseSchedule, nextAfter, parseMoment, formatMoment };
export type { Schedule };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
