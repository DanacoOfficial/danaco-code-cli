// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł harmonogramu podsystemu cron. Odpowiada za rozbiór interwału (`every 10m`) i wyrażenia
// cron z pięcioma polami, obliczanie pierwszego terminu ściśle po chwili oraz rozbiór wygaśnięcia.

import { MS_PER_MINUTE, MS_PER_SECOND, floorToMinute, localDate } from "./time.ts";

// --- Błąd harmonogramu ---
/** Nieprawidłowy harmonogram albo wygaśnięcie; komunikat jest gotowy do pokazania modelowi. */
class ScheduleError extends Error {
  /** Tworzy błąd harmonogramu z komunikatem. */
  constructor(message: string) {
    super(message);
    this.name = "ScheduleError";
  }
}

// --- Rozebrany harmonogram ---
/**
 * Harmonogram: `intervalS > 0` dla interwału, w przeciwnym razie pięć zbiorów pól cron. Flagi
 * `daysAny` i `weekdaysAny` mówią, czy pole dnia zaczynało się od `*`, co decyduje o semantyce
 * łączenia dnia miesiąca z dniem tygodnia.
 */
interface Schedule {
  text: string;
  intervalS: number;
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  daysAny: boolean;
  weekdaysAny: boolean;
}

/** Granice interwału oraz horyzont szukania terminu, przekazywane z ustawień. */
interface ScheduleLimits {
  minIntervalS: number;
  maxIntervalS: number;
  searchDays: number;
}

// --- Wzorce i słowniki pól ---
/** Mnożniki jednostek czasu w sekundach. */
const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
/** Interwał: opcjonalne `every`/`co`, liczba i jednostka. */
const INTERVAL = /^(?:every\s+|co\s+)?(\d+)\s*([smhd])$/i;
/** Czas względny wygaśnięcia: opcjonalny plus, liczba i jednostka. */
const DURATION = /^\+?(\d+)\s*([smhd])$/i;
/** Data ISO 8601: sama data albo data z czasem i opcjonalną strefą. */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
/** Tylko cyfry ASCII; cyfry innych alfabetów i indeksy górne nie są liczbami. */
const ASCII_DIGITS = /^[0-9]+$/;
/** Nazwy miesięcy (1–12). */
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/** Nazwy dni tygodnia (0–6, niedziela = 0). */
const WEEKDAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
/** Zakresy pięciu pól: minuta, godzina, dzień miesiąca, miesiąc, dzień tygodnia. */
const RANGES: ReadonlyArray<readonly [number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
/** Liczba dni tygodnia; `7` w polu dnia tygodnia staje się `0`. */
const WEEK = 7;

// --- Rozbiór pojedynczego pola ---
/** Zamienia token na liczbę z nazw albo cyfr ASCII i sprawdza zakres. */
function numberToken(token: string, names: Record<string, number>, low: number, high: number): number {
  const named = names[token.toLowerCase()];
  let value: number;
  if (named !== undefined) value = named;
  else if (ASCII_DIGITS.test(token)) value = Number(token);
  else throw new ScheduleError("Invalid cron field value: " + JSON.stringify(token) + ".");
  if (value < low || value > high) throw new ScheduleError("Value " + value + " is out of range " + low + "-" + high + ".");
  return value;
}

/** Rozbiera jedno pole cron: listy, zakresy, kroki, gwiazdkę i nazwy; zwraca zbiór wartości. */
function field(text: string, low: number, high: number, names: Record<string, number>): Set<number> {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const slashIndex = part.indexOf("/");
    const base = slashIndex === -1 ? part : part.slice(0, slashIndex);
    const stepText = slashIndex === -1 ? "" : part.slice(slashIndex + 1);
    if (slashIndex !== -1 && !ASCII_DIGITS.test(stepText)) throw new ScheduleError("Invalid step: " + JSON.stringify(part) + ".");
    const step = slashIndex === -1 ? 1 : Number(stepText);
    if (step < 1) throw new ScheduleError("Step must be positive.");
    let first: number;
    let last: number;
    if (base === "*") {
      first = low;
      last = high;
    } else if (base.includes("-")) {
      const dash = base.indexOf("-");
      first = numberToken(base.slice(0, dash), names, low, high);
      last = numberToken(base.slice(dash + 1), names, low, high);
      if (first > last) throw new ScheduleError("Reversed range: " + JSON.stringify(base) + ".");
    } else {
      first = numberToken(base, names, low, high);
      last = slashIndex === -1 ? first : high;
    }
    for (let value = first; value <= last; value += step) values.add(value);
  }
  return values;
}

// --- Rozbiór harmonogramu ---
/**
 * Rozbiera interwał (`every 10m`, `30s`, `2h`, `1d`) albo wyrażenie cron `m h dom mon dow`.
 * Białe znaki są zwijane; pusty tekst, zła liczba pól i wartości poza zakresem są błędami.
 */
function parseSchedule(text: unknown, limits: ScheduleLimits): Schedule {
  if (typeof text !== "string" || text.trim() === "") throw new ScheduleError("Schedule is required.");
  const value = text.trim().split(/\s+/).join(" ");
  const interval = INTERVAL.exec(value);
  if (interval !== null) {
    const seconds = Number(interval[1]) * (UNITS[interval[2]!.toLowerCase()] ?? 0);
    if (seconds < limits.minIntervalS || seconds > limits.maxIntervalS)
      throw new ScheduleError("Interval must be between " + limits.minIntervalS + " s and " + Math.floor(limits.maxIntervalS / 86400) + " days.");
    return { text: value, intervalS: seconds, minutes: new Set(), hours: new Set(), days: new Set(), months: new Set(), weekdays: new Set(), daysAny: true, weekdaysAny: true };
  }
  const fields = value.split(" ");
  if (fields.length !== 5)
    throw new ScheduleError("A cron expression must have five fields (minute hour day month weekday) or be an interval such as every 10m.");
  const [m, h, dom, mon, dow] = fields as [string, string, string, string, string];
  const weekdays = new Set<number>();
  for (const day of field(dow, RANGES[4]![0], RANGES[4]![1], WEEKDAYS)) weekdays.add(day % WEEK);
  return {
    text: value,
    intervalS: 0,
    minutes: field(m, RANGES[0]![0], RANGES[0]![1], {}),
    hours: field(h, RANGES[1]![0], RANGES[1]![1], {}),
    days: field(dom, RANGES[2]![0], RANGES[2]![1], {}),
    months: field(mon, RANGES[3]![0], RANGES[3]![1], MONTHS),
    weekdays,
    daysAny: dom.startsWith("*"),
    weekdaysAny: dow.startsWith("*"),
  };
}

// --- Następny termin ---
/** Sprawdza, czy dzień kalendarzowy pasuje do pól miesiąca, dnia miesiąca i dnia tygodnia. */
function dayMatches(schedule: Schedule, day: Date): boolean {
  if (!schedule.months.has(day.getMonth() + 1)) return false;
  const byDay = schedule.days.has(day.getDate());
  const byWeekday = schedule.weekdays.has(day.getDay());
  if (schedule.daysAny || schedule.weekdaysAny) return byDay && byWeekday;
  return byDay || byWeekday;
}

/**
 * Zwraca pierwszy termin ściśle po `momentMs`. Interwał dodaje sekundy; wyrażenie cron szuka od
 * następnej pełnej minuty dzień po dniu w horyzoncie `searchDays`, a brak terminu jest błędem.
 */
function nextAfter(schedule: Schedule, momentMs: number, searchDays: number): number {
  if (schedule.intervalS > 0) return momentMs + schedule.intervalS * MS_PER_SECOND;
  const start = floorToMinute(momentMs) + MS_PER_MINUTE;
  const base = new Date(start);
  const hours = [...schedule.hours].sort((a, b) => a - b);
  const minutes = [...schedule.minutes].sort((a, b) => a - b);
  for (let offset = 0; offset < searchDays; offset++) {
    const day = localDate(base.getFullYear(), base.getMonth(), base.getDate() + offset);
    if (!dayMatches(schedule, day)) continue;
    for (const hour of hours)
      for (const minute of minutes) {
        const candidate = localDate(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime();
        if (candidate >= start) return candidate;
      }
  }
  throw new ScheduleError("Schedule has no occurrence within five years.");
}

// --- Wygaśnięcie ---
/**
 * Rozbiera wygaśnięcie: czas względny (`+2h`, `30m`, `1d`) albo datę ISO 8601. Sama data to
 * lokalna północ; data ze strefą jest przeliczana na czas lokalny. Termin nie późniejszy od `nowMs`
 * jest błędem.
 */
function parseExpiry(text: unknown, nowMs: number): number {
  const value = String(text).trim();
  const duration = DURATION.exec(value);
  if (duration !== null) return nowMs + Number(duration[1]) * (UNITS[duration[2]!.toLowerCase()] ?? 0) * MS_PER_SECOND;
  const iso = ISO_DATE.exec(value);
  if (iso === null) throw new ScheduleError("Field expires must be a relative time (e.g. 2h) or an ISO 8601 date.");
  let moment: number;
  if (iso[4] === undefined) moment = localDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime();
  else if (iso[7] === undefined) moment = localDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), Number(iso[4]), Number(iso[5])).getTime() + Number(iso[6] ?? 0) * MS_PER_SECOND;
  else moment = Date.parse(value.replace(" ", "T"));
  if (Number.isNaN(moment)) throw new ScheduleError("Field expires must be a relative time (e.g. 2h) or an ISO 8601 date.");
  if (moment <= nowMs) throw new ScheduleError("Expiry is in the past.");
  return moment;
}

export { ScheduleError, parseSchedule, nextAfter, parseExpiry };
export type { Schedule, ScheduleLimits };
