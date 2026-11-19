// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Akcja activity raportu: filtry, wybór zdarzeń, maskowanie i tekst w układzie activity.md.

import { formatRow } from "./activity.ts";
import type { ActivityEvent, RowLayout } from "./activity.ts";
import { argumentError } from "./arguments.ts";
import { mask } from "./guard.ts";

/** Stany dopuszczane w filtrze `statuses`. */
const ACTIVITY_STATUSES = ["ok", "unchanged", "error", "denied", "limit", "running", "exited", "stopped"] as const;
/** Pola akcji activity. */
const ACTIVITY_ONLY_FIELDS = ["statuses", "tools", "limit"] as const;
/** Znacznik widoku kursora activity. */
const ACTIVITY_VIEW = "activity";

/** Błąd argumentów raportu z przedrostkiem. */
function reportArgumentError(message: string, hint = ""): ReturnType<typeof argumentError> {
  return argumentError("Argument error: " + message, hint);
}

/** Stany z pola `statuses` (najwyżej `max`); brak oznacza wszystkie. */
function cleanStatuses(value: unknown, max: number): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) throw reportArgumentError("statuses must be a list of strings.", 'Example: statuses=["error","denied"].');
  if (value.length > max) throw reportArgumentError("statuses accepts at most " + max + " states.");
  const cleaned = (value as string[]).map((item) => item.trim().toLowerCase());
  const unknown = cleaned.filter((item) => !(ACTIVITY_STATUSES as readonly string[]).includes(item));
  if (unknown.length) throw reportArgumentError("unknown state in statuses: " + unknown.map((item) => JSON.stringify(item)).join(", ") + ". Allowed: " + ACTIVITY_STATUSES.join(", ") + ".");
  return [...new Set(cleaned)];
}

/** Klucz nazwy narzędzia: małe litery, bez przedrostka `danaco_` i znaków `_`. */
function toolKey(name: string): string {
  return name.trim().toLowerCase().replace(/^danaco_/, "").replaceAll("_", "");
}

/** Klucze nazw z pola `tools` (najwyżej `max`); brak oznacza wszystkie. */
function cleanTools(value: unknown, max: number): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim() !== "")) throw reportArgumentError("tools must be a list of non-empty strings.", 'Example: tools=["Read","Bash"].');
  if (value.length > max) throw reportArgumentError("tools accepts at most " + max + " names.");
  return [...new Set((value as string[]).map((item) => toolKey(item)))];
}

/** Ostatnie `limit` zdarzeń po filtrach oraz starsze, od najnowszego do najstarszego. */
function selectEvents(events: ActivityEvent[], statuses: string[], tools: string[], limit: number): { shown: ActivityEvent[]; older: ActivityEvent[] } {
  const chosen = events.filter((event) => (statuses.length === 0 || statuses.includes(String(event.status ?? "ok"))) && (tools.length === 0 || tools.includes(toolKey(String(event.tool ?? "")))));
  const cut = Math.max(0, chosen.length - limit);
  return { shown: chosen.slice(cut), older: chosen.slice(0, cut).reverse() };
}

/** Kopia zdarzenia z zamaskowanymi poświadczeniami w polach tekstowych i listach. */
function maskEvent(event: ActivityEvent): ActivityEvent {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event)) {
    if (typeof value === "string") result[key] = mask(value);
    else if (Array.isArray(value)) result[key] = value.map((line) => mask(String(line)));
    else result[key] = value;
  }
  return result as ActivityEvent;
}

/** Wiersze jak w activity.md; nagłówek `activity: k of m events`, gdy filtr ucinał; pusto → `0`. */
function activityText(shown: ActivityEvent[], total: number, layout: RowLayout): string {
  if (shown.length === 0 && total === 0) return "0";
  const rows = shown.map((event) => mask(formatRow(event, layout)));
  const header = shown.length < total ? ["activity: " + shown.length + " of " + total + " events"] : [];
  return [...header, ...rows].join("\n");
}

export { ACTIVITY_STATUSES, ACTIVITY_ONLY_FIELDS, ACTIVITY_VIEW, reportArgumentError, cleanStatuses, toolKey, cleanTools, selectEvents, maskEvent, activityText };
