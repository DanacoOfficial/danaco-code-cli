// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError, hasOperatorRole, isFinished, operatorRequired } from "../../core/index.ts";
import type { JsonSchemaProperty, KeepMode, ToolContext, ToolResult, WorkRecord } from "../../core/index.ts";
import { WORK_SERVICE } from "./host.ts";
import type { WorkHost } from "./host.ts";
import { WORK_ID, ageMs, shortDuration, stateCode } from "./records.ts";
import type { OutputFile, StateCode, WorkFiles } from "./records.ts";
import { readWorkSettings } from "./settings.ts";
import type { WorkSettings } from "./settings.ts";

type Input = Record<string, unknown>;

/** Wiersz danych o zadaniu: postać strukturalna wykazu i stanu. Notatka postępu zadania zakończonego powodzeniem jest pomijana. */
interface WorkRow {
  id: string;
  state: StateCode;
  tool: string;
  age_s: number;
  label: string;
  note: string;
  priority: number;
  timer: boolean;
  /** Kod wyjścia i sygnał ostatniego procesu zadania z rekordu rdzenia; `null`, gdy zadanie nie prowadziło procesu. */
  exit_code: number | null;
  signal: string | null;
}

const LABEL_MAX = 48;
const LABEL_FINISHED_MAX = 16;

const PROPERTIES = {
  work_id: { type: "string", pattern: WORK_ID, description: "Identyfikator zadania w formacie work-N. Domyślnie ostatnie zadanie w tle; stop, rerun, priority wymagają wartości." },
  work_ids: { type: "array", items: { type: "string", pattern: WORK_ID }, minItems: 1, maxItems: 50, description: "Wiele zadań w jednym wywołaniu (work-N). Domyślnie brak." },
  tool: { type: "string", minLength: 1, maxLength: 64, description: "Nazwa narzędzia zawężająca zadania, na przykład Bash. Domyślnie wszystkie narzędzia." },
  all: { type: "boolean", description: "Obejmuje wszystkie zadania niezakończone. Domyślnie false." },
  verbosity: { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal." },
  format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text albo json. Domyślnie text." },
  fields: { type: "array", items: { type: "string" }, maxItems: 20, description: "Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie." },
  cursor: { type: "string", maxLength: 40, description: "Wartość cursor= z poprzedniego wyniku: dalsza część wykazu albo nowe wyjście zadania. Domyślnie od początku." },
} satisfies Record<string, JsonSchemaProperty>;

function settingsOf(context: ToolContext): WorkSettings {
  return readWorkSettings(context.env);
}

function optionalHost(context: ToolContext): WorkHost | null {
  try {
    return context.service<WorkHost>(WORK_SERVICE);
  } catch {
    return null;
  }
}

function requireHost(context: ToolContext, feature: string): WorkHost {
  const host = optionalHost(context);
  if (host === null) throw new ToolError("service_missing", feature + " wymaga usługi " + WORK_SERVICE + ", której nie podłączono.");
  return host;
}

/** Zgoda kontroli uprawnień przed skutkiem ubocznym; odpowiedź inna niż zgoda przerywa polecenie. */
async function requirePermission(context: ToolContext, input: Input, target: string): Promise<void> {
  const decision = await context.permission({ tool: context.call.tool, sideEffects: "exec", input, target });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na " + target + (decision.reason === undefined ? "" : ": " + decision.reason) + ".");
}

/** Czy wywołanie może sterować zadaniem: zadanie przyjęte z rolą Operatora zatrzymuje, ponawia i usuwa tylko Operator. */
function controllable(context: ToolContext, record: { role?: string | null }): boolean {
  return record.role !== "operator" || hasOperatorRole(context);
}

/** Odrzuca sterowanie zadaniem Operatora przez wywołanie bez roli Operatora. */
function requireControllable(context: ToolContext, record: { id: string; role?: string | null }): void {
  if (!controllable(context, record)) throw operatorRequired("Work", context.call.command, "Zadanie " + record.id + " zlecił Operator.");
}

/**
 * Sterowanie Operatora. Wywołanie z rolą Operatora nadaną przez rdzeń przechodzi od razu; bez roli ustawienie
 * `off` odrzuca polecenie, a w pozostałych przypadkach decyduje kontrola uprawnień.
 */
async function requireOperator(context: ToolContext, input: Input, target: string): Promise<void> {
  const role = hasOperatorRole(context);
  if (!role && settingsOf(context).operatorControl === "off") throw new ToolError("operator_only", "Polecenie " + target + " jest zastrzeżone dla Operatora.");
  if (!role) await requirePermission(context, input, "operator:" + target);
  context.audit({ event: "operator", action: target, role });
}

function oneLine(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function labelOf(record: WorkRecord, host: WorkHost | null): string {
  const input = host?.recorded(record.id)?.input ?? {};
  const label = oneLine(input["description"]) || oneLine(input["label"]) || oneLine(input["command"]);
  const limit = isFinished(record) ? LABEL_FINISHED_MAX : LABEL_MAX;
  return label.length > limit ? label.slice(0, limit - 1) + "…" : label;
}

function workRow(record: WorkRecord, outputs: readonly OutputFile[], context: ToolContext, host: WorkHost | null): WorkRow {
  const now = context.clock.now();
  const suspended = host?.suspended.has(record.id) === true && !isFinished(record);
  return {
    id: record.id,
    state: stateCode(record, outputs, now, settingsOf(context).stallS),
    tool: record.tool + (record.command === null ? "" : ":" + record.command),
    age_s: Math.round(ageMs(record, now) / 100) / 10,
    label: labelOf(record, host),
    note: record.state === "done" ? "" : (suspended ? "wstrzymane " : "") + record.note,
    priority: record.priority,
    timer: record.timer,
    exit_code: record.exitCode ?? null,
    signal: record.signal ?? null,
  };
}

/** Kod wyjścia w wierszu stanu: tylko niezerowy albo sygnał, bo powodzenie wynika ze stanu DONE. */
function exitPart(row: WorkRow): string {
  if (row.signal !== null) return "sig=" + row.signal.replace(/^SIG/, "");
  return row.exit_code === null || row.exit_code === 0 ? "" : "kod=" + row.exit_code;
}

function rowOf(record: WorkRecord, files: WorkFiles, context: ToolContext, host: WorkHost | null): WorkRow {
  return workRow(record, files.outputs.get(record.id) ?? [], context, host);
}

/** Jeden wiersz na zadanie: `work-12 RUN Bash 42s etykieta | notatka`; zakończone niepowodzeniem z `kod=N` albo `sig=NAZWA`. */
function workLine(row: WorkRow): string {
  const tail = [row.label, row.note.trim()].filter((part) => part !== "").join(" | ");
  return [row.id, row.state, exitPart(row), row.tool, shortDuration(row.age_s * 1000), tail].filter((part) => part !== "").join(" ");
}

function pick(value: unknown, fields: readonly string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => pick(item, fields));
  if (typeof value !== "object" || value === null) return value;
  const source = value as Record<string, unknown>;
  return Object.fromEntries(fields.filter((field) => field in source).map((field) => [field, source[field]]));
}

function fieldLines(value: unknown): string {
  const rows = Array.isArray(value) ? value : [value];
  return rows.map((row) => (typeof row === "object" && row !== null ? Object.values(row).map(String).join(" ") : String(row))).join("\n");
}

/** Składa wynik polecenia: tekst zwięzły albo JSON, z wyborem pól danych strukturalnych. */
function present(input: Input, text: string, data: unknown, keep?: KeepMode): ToolResult {
  const fields = Array.isArray(input["fields"]) ? (input["fields"] as string[]) : null;
  const shaped = fields === null ? data : pick(data, fields);
  const result: ToolResult = { text, data: shaped };
  if (input["format"] === "json") result.text = JSON.stringify(shaped);
  else if (fields !== null) result.text = fieldLines(shaped);
  if (keep !== undefined) result.keep = keep;
  return result;
}

function signalGroups(pids: readonly number[], signal: NodeJS.Signals): number {
  let sent = 0;
  for (const pid of pids) {
    try {
      process.kill(-pid, signal);
      sent += 1;
    } catch {
      continue;
    }
  }
  return sent;
}

export { PROPERTIES, settingsOf, optionalHost, requireHost, requirePermission, requireOperator, controllable, requireControllable, workRow, rowOf, workLine, present, signalGroups };
export type { Input, WorkRow };
