// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł czasu lokalnego podsystemu cron. Odpowiada za zapis i odczyt chwil w formacie
// `YYYY-MM-DDTHH:MM:SS` czasu lokalnego bez strefy oraz za składanie dat z pól lokalnych.

// --- Format zapisu chwili ---
/** Wzorzec zapisu chwili w magazynie: data i czas lokalny bez strefy, z sekundami. */
const TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

/** Liczba milisekund w sekundzie. */
const MS_PER_SECOND = 1000;
/** Liczba milisekund w minucie. */
const MS_PER_MINUTE = 60 * MS_PER_SECOND;

/** Dopełnia liczbę zerami do dwóch cyfr. */
function two(value: number): string {
  return String(value).padStart(2, "0");
}

// --- Zapis i odczyt ---
/**
 * Zapisuje chwilę (ms od epoki) jako lokalny `YYYY-MM-DDTHH:MM:SS`; milisekundy są odcinane.
 */
function formatTime(ms: number): string {
  const date = new Date(ms);
  return (
    date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate()) +
    "T" + two(date.getHours()) + ":" + two(date.getMinutes()) + ":" + two(date.getSeconds())
  );
}

/**
 * Czyta lokalny `YYYY-MM-DDTHH:MM:SS` na ms od epoki. Tekst w innym kształcie albo z polami poza
 * zakresem kalendarza rzuca błąd typu `RangeError`, tak aby wykonawca potraktował zadanie jako
 * nieprawidłowe.
 */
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

/** Zapisuje chwilę jako `YYYYMMDD-HHMMSS` do nazwy pliku wyjścia. */
function formatFileStamp(ms: number): string {
  const date = new Date(ms);
  return (
    date.getFullYear() + two(date.getMonth() + 1) + two(date.getDate()) + "-" +
    two(date.getHours()) + two(date.getMinutes()) + two(date.getSeconds())
  );
}

// --- Pomoce kalendarzowe ---
/** Odcina milisekundy chwili (odpowiednik `replace(microsecond=0)`). */
function floorToSecond(ms: number): number {
  return Math.floor(ms / MS_PER_SECOND) * MS_PER_SECOND;
}

/** Odcina sekundy i milisekundy chwili do pełnej minuty czasu lokalnego. */
function floorToMinute(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()).getTime();
}

/** Składa chwilę z lokalnych pól daty i godziny; nadmiar dni przewija kalendarz. */
function localDate(year: number, monthIndex: number, day: number, hour = 0, minute = 0): Date {
  return new Date(year, monthIndex, day, hour, minute, 0, 0);
}

export { MS_PER_SECOND, MS_PER_MINUTE, formatTime, parseTime, formatFileStamp, floorToSecond, floorToMinute, localDate };
