// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy harmonogramu: parsowanie interwałów i wyrażeń cron, następne wystąpienie oraz termin
// wygaśnięcia.

import { describe, expect, test } from "bun:test";
import { ScheduleError, nextAfter, parseExpiry, parseSchedule, readCronSettings } from "../../../src/tools/cron/index.ts";
import { MINUTE, NOW } from "./helpers.ts";

/** Granice harmonogramu z wartości domyślnych grupy ustawień. */
const limits = readCronSettings({});
/** Buduje chwilę czasu lokalnego w milisekundach. */
const local = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();

describe("schedule parsing", () => {
  test("It parses intervals with optional every/co prefix, any unit case and spaces.", () => {
    expect(parseSchedule("every 10m", limits).intervalS).toBe(600);
    expect(parseSchedule("90s", limits).intervalS).toBe(90);
    expect(parseSchedule("co 2h", limits).intervalS).toBe(7200);
    expect(parseSchedule("1d", limits).intervalS).toBe(86400);
    expect(parseSchedule("  every   5 M ", limits).text).toBe("every 5 M");
  });

  test("It rejects intervals shorter than the minimum or longer than the maximum.", () => {
    expect(() => parseSchedule("every 5s", limits)).toThrow(ScheduleError);
    expect(() => parseSchedule("every 400d", limits)).toThrow(/Interval must be between 30 s and 366 days/);
  });

  test("It rejects empty, blank and non-string schedules as required.", () => {
    for (const text of ["", "   ", null, undefined, 5]) expect(() => parseSchedule(text, limits)).toThrow("Schedule is required.");
  });

  test("It rejects expressions that do not have exactly five fields.", () => {
    expect(() => parseSchedule("* * * *", limits)).toThrow(/five fields/);
    expect(() => parseSchedule("* * * * * *", limits)).toThrow(/five fields/);
  });

  test("It expands lists, ranges, steps, month and weekday names.", () => {
    const parsed = parseSchedule("*/15 8-10 1,15 jan-mar mon-fri", limits);
    expect([...parsed.minutes].sort((a, b) => a - b)).toEqual([0, 15, 30, 45]);
    expect([...parsed.hours].sort((a, b) => a - b)).toEqual([8, 9, 10]);
    expect([...parsed.days].sort((a, b) => a - b)).toEqual([1, 15]);
    expect([...parsed.months].sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect([...parsed.weekdays].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    expect(parsed.daysAny).toBe(false);
    expect(parsed.weekdaysAny).toBe(false);
  });

  test("It treats weekday 7 as Sunday and a step from a single value as running to the end of the range.", () => {
    expect([...parseSchedule("5/20 * * * 7", limits).minutes].sort((a, b) => a - b)).toEqual([5, 25, 45]);
    expect([...parseSchedule("0 0 * * 7", limits).weekdays]).toEqual([0]);
  });

  test("It rejects out-of-range values with a message naming the bounds.", () => {
    expect(() => parseSchedule("61 * * * *", limits)).toThrow("Value 61 is out of range 0-59.");
    expect(() => parseSchedule("* 24 * * *", limits)).toThrow(/out of range 0-23/);
  });

  test("It rejects non-ASCII digits, invalid steps, zero steps, reversed ranges and empty list items.", () => {
    for (const text of ["a * * * *", "*/0 * * * *", "5-1 * * * *", "*/x * * * *", "1,,2 * * * *", "²  * * * *", "*/² * * * *", "1-² * * * *"])
      expect(() => parseSchedule(text, limits)).toThrow(ScheduleError);
    expect(() => parseSchedule("*/0 * * * *", limits)).toThrow("Step must be positive.");
    expect(() => parseSchedule("5-1 * * * *", limits)).toThrow(/Reversed range/);
    expect(() => parseSchedule("*/x * * * *", limits)).toThrow(/Invalid step/);
  });
});

describe("next occurrence", () => {
  test("It adds the interval to the moment for interval schedules.", () => {
    expect(nextAfter(parseSchedule("every 10m", limits), NOW, limits.searchDays)).toBe(NOW + 10 * MINUTE);
  });

  test("It starts at the next full minute for every-minute expressions.", () => {
    expect(nextAfter(parseSchedule("* * * * *", limits), NOW, limits.searchDays)).toBe(local(2026, 11, 8, 20, 32));
  });

  test("It rolls to a later hour today or to tomorrow when today's time has passed.", () => {
    expect(nextAfter(parseSchedule("0 22 * * *", limits), NOW, limits.searchDays)).toBe(local(2026, 11, 8, 22, 0));
    expect(nextAfter(parseSchedule("0 8 * * *", limits), NOW, limits.searchDays)).toBe(local(2026, 11, 9, 8, 0));
  });

  test("It returns a moment strictly after an exact hit.", () => {
    expect(nextAfter(parseSchedule("0 22 * * *", limits), local(2026, 11, 8, 22, 0), limits.searchDays)).toBe(local(2026, 11, 9, 22, 0));
  });

  test("It honours weekday names and uses OR semantics when both day fields are restricted.", () => {
    expect(nextAfter(parseSchedule("30 9 * * mon", limits), NOW, limits.searchDays)).toBe(local(2026, 11, 9, 9, 30));
    expect(nextAfter(parseSchedule("0 12 10 * mon", limits), NOW, limits.searchDays)).toBe(local(2026, 11, 9, 12, 0));
  });

  test("It rolls over the month and year for a January schedule.", () => {
    expect(nextAfter(parseSchedule("0 0 1 jan *", limits), NOW, limits.searchDays)).toBe(local(2027, 1, 1, 0, 0));
  });

  test("It fails when the expression never occurs within the search horizon.", () => {
    expect(() => nextAfter(parseSchedule("0 0 31 feb *", limits), NOW, limits.searchDays)).toThrow("Schedule has no occurrence within five years.");
  });
});

describe("expiry", () => {
  test("It adds relative durations with or without a leading plus.", () => {
    expect(parseExpiry("+2h", NOW)).toBe(NOW + 2 * 3600_000);
    expect(parseExpiry("30m", NOW)).toBe(NOW + 30 * MINUTE);
    expect(parseExpiry("1d", NOW)).toBe(NOW + 86400_000);
  });

  test("It parses ISO dates as local time, date-only as local midnight and zoned dates converted to local.", () => {
    expect(parseExpiry("2026-12-01T10:00:00", NOW)).toBe(local(2026, 12, 1, 10, 0));
    expect(parseExpiry("2026-12-01", NOW)).toBe(local(2026, 12, 1));
    expect(parseExpiry("2099-01-01T00:00:00+00:00", NOW)).toBe(Date.UTC(2099, 0, 1));
  });

  test("It rejects unknown text and moments not after now.", () => {
    expect(() => parseExpiry("jutro", NOW)).toThrow(/relative time .* ISO 8601/);
    expect(() => parseExpiry("2020-01-01T00:00:00", NOW)).toThrow("Expiry is in the past.");
    expect(() => parseExpiry("2026-11-08T20:31:45", NOW)).toThrow("Expiry is in the past.");
  });
});
