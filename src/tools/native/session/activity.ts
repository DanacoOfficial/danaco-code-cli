// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: dziennik aktywności programu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł odtwarza zdarzenia aktywności z dziennika audytu rdzenia, wiąże
//   przyjęcie wywołania z jego zakończeniem, wyznacza katalogi i dolną granicę czasu zakresu,
//   uzupełnia zdarzenia kodami wyjścia, filtruje je według stanu, zlicza oraz formatuje wiersze
//   i kursory stronicowania. Operacje ograniczają się do odczytu plików dziennika i pomiarów.
// Zależności: moduł standardowy node:fs i node:path, stałe oraz procedury rdzenia sektora
//   narzędzi natywnych (obszary plików, znacznik czasu, rozbiór pomiarów) i funkcje wspólne.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { AUDIT_FILE, METRICS_FILE, NATIVE_AREA, isoStamp, parseMetrics } from "../core/index.ts";
import type { CallMetric } from "../core/index.ts";
import { clip, clockTime, readJsonLines, shortDuration } from "./common.ts";
import type { SessionSettings } from "./settings.ts";

/** Stany zdarzeń dziennika; `limit` (wynik ucięty), `exited` (kod wyjścia różny od zera) i `unchanged` są wartościami zgodności z MCP. */
const ACTIVITY_STATUSES = ["ok", "error", "denied", "rejected", "running", "stopped", "lost", "limit", "exited", "unchanged"] as const;
/** Stan zdarzenia aktywności odtworzony z dziennika; stany zgodności nie występują w tym typie. */
type ActivityStatus = "ok" | "error" | "denied" | "rejected" | "running" | "stopped" | "lost";

/** Dopuszczalne zakresy danych: sesja bieżąca, bieżący dzień albo wszystkie sesje. */
const SCOPES = ["session", "today", "all"] as const;
/** Pojedynczy zakres danych z listy SCOPES. */
type Scope = (typeof SCOPES)[number];

/** Zdarzenie aktywności odtworzone z dziennika audytu rdzenia. */
interface ActivityEvent {
  ts: string;
  seq: number;
  session: string;
  tool: string;
  command: string | null;
  status: ActivityStatus;
  work: string | null;
  ms: number;
  chars: number;
  omitted: number;
  detail: string;
  /** Kod wyjścia z rejestru rdzenia: liczba, `null` (zadanie bez kodu wyjścia) albo brak pola (rejestr nie zna zadania). */
  exit?: number | null;
}

/** Liczniki zdarzeń aktywności według stanu oraz liczba wyników uciętych i kodów wyjścia różnych od zera. */
interface ActivityCounters {
  events: number;
  ok: number;
  errors: number;
  denied: number;
  rejected: number;
  stopped: number;
  lost: number;
  running: number;
  cut: number;
  exited: number;
}

const FINISH_STATUS: Record<string, ActivityStatus> = { done: "ok", error: "error", stopped: "stopped", lost: "lost" };

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function baseEvent(row: Record<string, unknown>, status: ActivityStatus): ActivityEvent {
  return {
    ts: text(row["ts"]),
    seq: count(row["seq"]),
    session: text(row["session"]),
    tool: text(row["tool"]),
    command: null,
    status,
    work: text(row["work"]) === "" ? null : text(row["work"]),
    ms: count(row["ms"]),
    chars: count(row["chars"]),
    omitted: count(row["omitted"]),
    detail: "",
  };
}

/** Zamienia wiersz dziennika na zdarzenie; wiersze bez znaczenia dla aktywności dają `null`. */
function eventOf(row: Record<string, unknown>): ActivityEvent | null {
  const kind = text(row["event"]);
  if (kind === "accept") return { ...baseEvent(row, "running"), command: text(row["command"]) === "" ? null : text(row["command"]) };
  if (kind === "finish") return baseEvent(row, FINISH_STATUS[text(row["state"])] ?? "error");
  if (kind === "lost") return baseEvent(row, "lost");
  if (kind === "reject") return { ...baseEvent(row, "rejected"), detail: text(row["code"]) };
  if (kind === "path" && row["decision"] === "deny") return { ...baseEvent(row, "denied"), detail: clip(text(row["op"]) + " " + text(row["reason"]), 60) };
  return null;
}

/** Wiersz zgody strażnicy ścieżek nie jest zdarzeniem aktywności; pominięcie przed rozbiorem skraca odczyt długiego dziennika. */
function isAllowedPath(line: string): boolean {
  return line.includes('"event":"path"') && line.includes('"decision":"allow"');
}

/** Czyta zdarzenia jednej sesji z dziennika audytu rdzenia: zakończenie zastępuje przyjęcie tego samego zadania. */
function readActivity(nativeDir: string): ActivityEvent[] {
  const accepted = new Map<string, ActivityEvent>();
  const closed = new Set<string>();
  const events: ActivityEvent[] = [];
  for (const row of readJsonLines(join(nativeDir, AUDIT_FILE), isAllowedPath)) {
    const event = eventOf(row);
    if (event === null) continue;
    const work = event.work ?? "";
    if (event.status === "running") {
      accepted.set(work, event);
      continue;
    }
    event.command = accepted.get(work)?.command ?? null;
    const closing = event.status !== "denied" && event.status !== "rejected";
    if (closing && closed.has(work)) continue;
    if (closing) {
      accepted.delete(work);
      closed.add(work);
    }
    events.push(event);
  }
  return [...events, ...accepted.values()];
}

/** Katalogi `native` sesji objętych zakresem: bieżąca albo wszystkie sesje katalogu nadrzędnego. */
function scopeDirectories(scope: Scope, sessionDir: string, settings: SessionSettings): string[] {
  const own = join(sessionDir, NATIVE_AREA);
  if (scope === "session") return [own];
  const root = settings.SESSIONS_DIR !== "" ? settings.SESSIONS_DIR : dirname(sessionDir);
  try {
    const found = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(root, entry.name, NATIVE_AREA))
      .filter((directory) => existsSync(directory))
      .sort();
    return found.includes(own) ? found : [...found, own];
  } catch {
    return [own];
  }
}

/** Dolna granica czasu zakresu w milisekundach; `today` zaczyna się o północy UTC. */
function scopeStart(scope: Scope, sinceMs: number | null, nowMs: number): number {
  const midnight = nowMs - (nowMs % 86_400_000);
  return scope === "today" ? Math.max(sinceMs ?? 0, midnight) : (sinceMs ?? 0);
}

/** Porządek zdarzeń według znacznika ISO 8601 (porównanie znakowe bez reguł językowych), potem numeru wiersza. */
function compareEvents(left: ActivityEvent, right: ActivityEvent): number {
  if (left.ts !== right.ts) return left.ts < right.ts ? -1 : 1;
  return left.seq - right.seq;
}

/** Zdarzenia wszystkich katalogów zakresu od podanej granicy, od najstarszego. */
function collectActivity(directories: readonly string[], startMs: number): ActivityEvent[] {
  const floor = startMs <= 0 ? "" : isoStamp(startMs);
  return directories
    .flatMap((directory) => readActivity(directory))
    .filter((event) => event.ts >= floor)
    .sort(compareEvents);
}

/** Pomiary wywołań wszystkich katalogów zakresu od podanej granicy. */
function collectMetrics(directories: readonly string[], startMs: number): CallMetric[] {
  return directories.flatMap((directory) => {
    try {
      return parseMetrics(readFileSync(join(directory, METRICS_FILE), "utf8")).filter((metric) => metric.at >= startMs);
    } catch {
      return [];
    }
  });
}

/** Zadanie rejestru rdzenia w zakresie potrzebnym do wskazania kodu wyjścia. */
interface ExitSource {
  exitCode?: number | null;
}

/** Uzupełnia zdarzenia zakończone sesji `session` kodem wyjścia zadania wskazanego przez `lookup` (rejestr rdzenia). */
function attachExits(events: readonly ActivityEvent[], session: string, lookup: (id: string) => ExitSource | undefined): void {
  for (const event of events) {
    const closing = event.status !== "running" && event.status !== "denied" && event.status !== "rejected";
    const record = closing && event.session === session && event.work !== null ? lookup(event.work) : undefined;
    if (record !== undefined) event.exit = typeof record.exitCode === "number" ? record.exitCode : null;
  }
}

/** Zdarzenia bez przyjęcia wywołania `work` sesji `session`; wywołanie czytające dziennik nie liczy samo siebie. */
function withoutCall(events: readonly ActivityEvent[], session: string, work: string): ActivityEvent[] {
  return events.filter((event) => event.session !== session || event.work !== work);
}

function hasExited(event: ActivityEvent): boolean {
  return typeof event.exit === "number" && event.exit !== 0;
}

/** Czy zdarzenie pasuje do stanu filtra; `limit` oznacza wynik ucięty, `exited` kod wyjścia różny od zera (zadanie nieznane rejestrowi: błąd wykonania). */
function matchesStatus(event: ActivityEvent, status: string): boolean {
  if (status === "limit") return event.omitted > 0;
  if (status === "exited") return event.exit === undefined ? event.status === "error" : hasExited(event);
  return event.status === status;
}

/**
 * Zlicza zdarzenia aktywności według stanu oraz wyniki ucięte i kody wyjścia różne od zera.
 *
 * @param events Lista zdarzeń aktywności do policzenia.
 * @returns Komplet liczników zdarzeń według stanu wraz z liczbą wyników uciętych i zakończeń błędem.
 */
function countActivity(events: readonly ActivityEvent[]): ActivityCounters {
  const counters: ActivityCounters = { events: events.length, ok: 0, errors: 0, denied: 0, rejected: 0, stopped: 0, lost: 0, running: 0, cut: 0, exited: 0 };
  const keys: Record<ActivityStatus, keyof ActivityCounters> = { ok: "ok", error: "errors", denied: "denied", rejected: "rejected", stopped: "stopped", lost: "lost", running: "running" };
  for (const event of events) {
    counters[keys[event.status]] += 1;
    if (event.omitted > 0) counters.cut += 1;
    if (hasExited(event)) counters.exited += 1;
  }
  return counters;
}

/** Jeden wiersz zdarzenia: godzina, narzędzie z poleceniem, stan, czas, znaki, zadanie i szczegół. */
function activityLine(event: ActivityEvent): string {
  const parts = [clockTime(event.ts), event.tool + (event.command === null ? "" : "." + event.command), event.status];
  if (event.status !== "running" && event.status !== "rejected" && event.status !== "denied") parts.push(shortDuration(event.ms), event.chars + "zn" + (event.omitted > 0 ? "(-" + event.omitted + ")" : ""));
  if (event.work !== null) parts.push(event.work);
  if (hasExited(event)) parts.push("exit=" + event.exit);
  if (event.detail !== "") parts.push(event.detail);
  return parts.join(" ");
}

/** Kursor starszych zdarzeń: znacznik czasu i numer wiersza najstarszego zdarzenia strony. */
function cursorOf(event: ActivityEvent): string {
  return event.ts + "#" + event.seq;
}

/** Zdarzenia starsze od kursora; kursor niepoprawny daje `null`. */
function beforeCursor(events: readonly ActivityEvent[], cursor: string): ActivityEvent[] | null {
  const match = /^(.+)#(\d+)$/.exec(cursor);
  if (match === null) return null;
  const [stamp, sequence] = [match[1] ?? "", Number(match[2])];
  return events.filter((event) => event.ts < stamp || (event.ts === stamp && event.seq < sequence));
}

export { ACTIVITY_STATUSES, SCOPES, readActivity, scopeDirectories, scopeStart, collectActivity, collectMetrics, attachExits, withoutCall, matchesStatus, countActivity, activityLine, cursorOf, beforeCursor };
export type { ActivityEvent, ActivityStatus, ActivityCounters, Scope };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
