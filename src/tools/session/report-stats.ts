// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł statystyk i konfiguracji raportu. Odpowiada za liczniki zdarzeń, narzędzi, zadań i wpisów
// (akcja stats) oraz wykaz efektywnych zmiennych DANACO_TOOLS_* z maskowaniem (akcja config).

import type { ActivityEvent } from "./activity.ts";
import { mask } from "./guard.ts";
import { KINDS, STATS_GROUPS } from "./report-build.ts";
import type { ReportItem } from "./report-build.ts";
import { counts } from "./taskfiles.ts";
import type { TaskRecord } from "./taskfiles.ts";

/** Przedrostki zmiennych wypisywanych przez akcję config. */
const CONFIG_PREFIXES = ["DANACO_TOOLS_", "DANACO_CODE_CLI_TOOLS_"];

// --- Statystyki ---
/** Statystyki raportu: liczniki statusów, narzędzi, grup problemów, czasu, zadań i wpisów. */
function buildStats(events: ActivityEvent[], tasks: TaskRecord[], items: ReportItem[], toolsShown: number): Record<string, unknown> {
  const byStatus: Record<string, number> = {};
  const byTool: Record<string, number> = {};
  for (const event of events) {
    const status = String(event.status ?? "ok");
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    byTool[String(event.tool)] = (byTool[String(event.tool)] ?? 0) + 1;
  }
  const stats: Record<string, unknown> = { events: events.length, by_status: byStatus, by_tool: Object.fromEntries(Object.entries(byTool).sort(([, left], [, right]) => right - left).slice(0, toolsShown)) };
  for (const [name, statuses] of Object.entries(STATS_GROUPS)) stats[name] = statuses.reduce((sum, status) => sum + (byStatus[status] ?? 0), 0);
  stats.unchanged = byStatus.unchanged ?? 0;
  stats.elapsed_ms = events.reduce((sum, event) => sum + (typeof event.elapsed_ms === "number" ? event.elapsed_ms : 0), 0);
  stats.tasks = counts(tasks);
  const itemCounts: Record<string, number> = {};
  for (const kind of KINDS) {
    const n = items.filter((item) => item.kind === kind).length;
    if (n) itemCounts[kind] = n;
  }
  stats.items = itemCounts;
  if (events.length) {
    stats.first = String(events[0]?.ts ?? "");
    stats.last = String(events[events.length - 1]?.ts ?? "");
  }
  return stats;
}

/** Tekst statystyk: wiersz liczników niezerowych, wiersz narzędzi i wiersz zadań; pusto → `0`. */
function renderStatsText(stats: Record<string, unknown>): string {
  const tasks = stats.tasks as Record<string, number>;
  if (!stats.events && !Object.values(tasks).some((value) => value)) return "0";
  const values: Record<string, unknown> = { events: stats.events, ...Object.fromEntries(Object.keys(STATS_GROUPS).map((name) => [name, stats[name]])), unchanged: stats.unchanged, elapsed_s: Math.round((Number(stats.elapsed_ms) / 1000) * 10) / 10 };
  const lines = [Object.entries(values).filter(([, value]) => value).map(([name, value]) => name + "=" + String(value)).join(" ")];
  const byTool = stats.by_tool as Record<string, number>;
  if (Object.keys(byTool).length) lines.push("tools " + Object.entries(byTool).map(([key, value]) => key + "=" + value).join(" "));
  const nonzero = Object.entries(tasks).filter(([, value]) => value);
  if (nonzero.length) lines.push("tasks " + nonzero.map(([key, value]) => key + "=" + value).join(" "));
  return lines.filter((line) => line.trim() !== "").join("\n");
}

// --- Konfiguracja ---
/** Wiersz konfiguracji: nazwa zmiennej, wartość i źródło. */
interface ConfigRow {
  name: string;
  value: string;
  source: "env" | "default";
}

/** Wartość zmiennej po maskowaniu poświadczeń (maskowanie widzi nazwę zmiennej). */
function maskedValue(name: string, value: string): string {
  return mask(name + "=" + value).split("=").slice(1).join("=");
}

/**
 * Efektywne zmienne: znane z wartością domyślną (źródło `default` albo `env`) oraz dodatkowe
 * `DANACO_TOOLS_*`/`DANACO_CODE_CLI_TOOLS_*` ustawione w środowisku; wartości maskowane.
 */
function configRows(environ: Record<string, string | undefined>, defaults: [string, string][]): ConfigRow[] {
  const rows: ConfigRow[] = [];
  const known = new Set(defaults.map(([name]) => name));
  for (const [name, fallback] of defaults) {
    const raw = environ[name];
    rows.push(raw === undefined || raw === "" ? { name, value: fallback, source: "default" } : { name, value: maskedValue(name, raw), source: "env" });
  }
  for (const name of Object.keys(environ).sort())
    if (CONFIG_PREFIXES.some((prefix) => name.startsWith(prefix)) && !known.has(name)) rows.push({ name, value: maskedValue(name, environ[name] ?? ""), source: "env" });
  return rows;
}

/** Tekst konfiguracji: `nazwa<TAB>wartość<TAB>źródło` w wierszach. */
function renderConfigText(rows: ConfigRow[]): string {
  return rows.map((row) => row.name + "\t" + row.value + "\t" + row.source).join("\n");
}

export { buildStats, renderStatsText, configRows, maskedValue, renderConfigText, CONFIG_PREFIXES };
export type { ConfigRow };
