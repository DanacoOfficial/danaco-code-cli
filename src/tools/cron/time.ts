// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zapis i odczyt chwil w czasie lokalnym bez strefy oraz składanie dat z pól lokalnych.

const TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;

function two(value: number): string {
  return String(value).padStart(2, "0");
}

/** Zapisuje chwilę (ms od epoki) w czasie lokalnym; milisekundy są odcinane. */
function formatTime(ms: number): string {
  const date = new Date(ms);
  return (
    date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate()) +
    "T" + two(date.getHours()) + ":" + two(date.getMinutes()) + ":" + two(date.getSeconds())
  );
}

/** Czyta chwilę z magazynu; zły kształt lub data spoza kalendarza rzuca `RangeError`. */
function parseTime(text: string): number {
  const match = TIME_PATTERN.exec(text);
  if (match === null) throw new RangeError("invalid time: " + text);
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [number, number, number, number, number, number];
  const date = new Date(year, month - 1, day, hour, minute, second);
  const consistent = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day &&
    date.getHours() === hour && date.getMinutes() === minute && date.getSeconds() === second;
  if (!consistent) throw new RangeError("invalid time: " + text);
  return date.getTime();
}

function formatFileStamp(ms: number): string {
  const date = new Date(ms);
  return (
    date.getFullYear() + two(date.getMonth() + 1) + two(date.getDate()) + "-" +
    two(date.getHours()) + two(date.getMinutes()) + two(date.getSeconds())
  );
}

/** Odcina milisekundy chwili. */
function floorToSecond(ms: number): number {
  return Math.floor(ms / MS_PER_SECOND) * MS_PER_SECOND;
}

function floorToMinute(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()).getTime();
}

function localDate(year: number, monthIndex: number, day: number, hour = 0, minute = 0): Date {
  return new Date(year, monthIndex, day, hour, minute, 0, 0);
}

export { MS_PER_SECOND, MS_PER_MINUTE, formatTime, parseTime, formatFileStamp, floorToSecond, floorToMinute, localDate };
