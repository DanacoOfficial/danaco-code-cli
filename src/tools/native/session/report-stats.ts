// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: statystyki i ustawienia raportu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł agreguje pomiary rdzenia i liczniki zdarzeń w statystykę zakresu
//   raportu, przedstawia ją w postaci tekstowej uporządkowanej według liczby wywołań narzędzi
//   oraz składa wykaz zmiennych konfiguracji z wartościami zamaskowanymi jak wynik narzędzia.
//   Operacje ograniczają się do przetwarzania danych w pamięci.
// Zależności: procedura maskowania sekretów i typy pomiarów z rdzenia sektora narzędzi
//   natywnych oraz moduły dziennika aktywności, funkcji wspólnych, magazynu wpisów, interfejsów
//   programów współpracujących i ustawień Operatora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { mask } from "../core/index.ts";
import type { CallMetric, CoreSettings, EnvSource } from "../core/index.ts";
import { countActivity } from "./activity.ts";
import type { ActivityCounters, ActivityEvent } from "./activity.ts";
import { compactCount, counterText, shortDuration } from "./common.ts";
import { KINDS } from "./report-store.ts";
import type { ReportItem } from "./report-store.ts";
import type { TaskCounters } from "./services.ts";
import { configRows } from "./settings.ts";
import type { ConfigRow } from "./settings.ts";

/** Sumy pomiarów rdzenia jednego narzędzia: wywołania, błędy, czas, znaki pełne i doręczone, wyniki ucięte. */
interface ToolStats {
  calls: number;
  errors: number;
  ms: number;
  chars: number;
  delivered: number;
  cut: number;
}

/** Statystyka zakresu raportu: liczniki zdarzeń, czas trwania, pomiary na narzędzie, wpisy i zadania. */
interface ReportStats extends ActivityCounters {
  elapsed_s: number;
  first: string;
  last: string;
  by_tool: Record<string, ToolStats>;
  items: Record<string, number>;
  tasks: TaskCounters | null;
}

function toolStats(metrics: readonly CallMetric[]): Record<string, ToolStats> {
  const totals: Record<string, ToolStats> = {};
  for (const metric of metrics) {
    const entry = (totals[metric.tool] ??= { calls: 0, errors: 0, ms: 0, chars: 0, delivered: 0, cut: 0 });
    entry.calls += 1;
    if (metric.state !== "done") entry.errors += 1;
    entry.ms += Math.round(metric.totalMs);
    entry.chars += metric.chars;
    entry.delivered += metric.delivered;
    if (metric.omitted > 0) entry.cut += 1;
  }
  return totals;
}

/** Liczniki zdarzeń i pomiary rdzenia na narzędzie dla zakresu raportu. */
function buildStats(events: readonly ActivityEvent[], metrics: readonly CallMetric[], items: readonly ReportItem[], tasks: TaskCounters | null): ReportStats {
  const first = events[0]?.ts ?? "";
  const last = events.at(-1)?.ts ?? "";
  const elapsed = first === "" ? 0 : Math.round((Date.parse(last) - Date.parse(first)) / 1000);
  const itemCounts: Record<string, number> = {};
  for (const kind of KINDS) {
    const total = items.filter((item) => item.kind === kind).length;
    if (total > 0) itemCounts[kind] = total;
  }
  return { ...countActivity(events), elapsed_s: Number.isFinite(elapsed) ? elapsed : 0, first, last, by_tool: toolStats(metrics), items: itemCounts, tasks };
}

/** Wiersz narzędzia: wywołania, czas i znaki; znaki doręczone tylko wtedy, gdy różnią się od pełnych. */
function toolLine(name: string, stats: ToolStats): string {
  const cut = stats.cut === 0 ? "" : " ucięte " + stats.cut;
  const errors = stats.errors === 0 ? "" : " błędy " + stats.errors;
  const size = compactCount(stats.chars) + (stats.delivered === stats.chars ? "" : "→" + compactCount(stats.delivered)) + "zn";
  return name + " " + stats.calls + "× " + shortDuration(stats.ms) + " " + size + cut + errors;
}

/** Tekst statystyk: liczniki zdarzeń, narzędzia według liczby wywołań, wpisy ręczne i zadania. */
function renderStats(stats: ReportStats, toolsShown: number): string {
  const { ok: _ok, elapsed_s: elapsed, first: _first, last: _last, by_tool: byTool, items, tasks, ...counters } = stats;
  const head = Object.entries(counters).filter(([name, value]) => value !== 0 || name === "events").map(([name, value]) => name + "=" + value);
  const lines = [[...head, "czas=" + shortDuration(elapsed * 1000)].join(" ")];
  const ranked = Object.entries(byTool).sort((left, right) => right[1].calls - left[1].calls || left[0].localeCompare(right[0]));
  const shown = toolsShown > 0 ? ranked.slice(0, toolsShown) : ranked;
  if (shown.length > 0) lines.push("narzędzia: " + shown.map(([name, entry]) => toolLine(name, entry)).join("; ") + (ranked.length > shown.length ? "; +" + (ranked.length - shown.length) : ""));
  if (Object.keys(items).length > 0) lines.push("wpisy: " + counterText(items));
  if (tasks !== null && counterText({ ...tasks }) !== "") lines.push("zadania: " + counterText({ ...tasks }));
  return lines.join("\n");
}

/** Wiersze ustawień z wartością zamaskowaną jak wynik narzędzia. */
function maskedConfig(env: EnvSource, settings: CoreSettings): ConfigRow[] {
  return configRows(env).map((row) => ({ ...row, value: mask(row.name + "=" + row.value, settings).split("=").slice(1).join("=") }));
}

/** Tekst ustawień: liczba zmiennych i ustawionych przez Operatora, potem wiersze `NAZWA=wartość`. */
function renderConfig(rows: readonly ConfigRow[], all: boolean): string {
  const set = rows.filter((row) => row.source === "env");
  const shown = all ? rows : set;
  return ["zmienne " + rows.length + ", ustawione przez Operatora " + set.length, ...shown.map((row) => row.name + "=" + row.value + (all && row.source === "env" ? " (env)" : ""))].join("\n");
}

export { buildStats, renderStats, maskedConfig, renderConfig };
export type { ReportStats, ToolStats };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
