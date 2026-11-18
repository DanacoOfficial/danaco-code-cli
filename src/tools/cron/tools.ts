// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzi cron: CronCreate, CronList, CronDelete. Odpowiada za schematy wejścia, bramkę
// uprawnień, mapowanie błędów na kody pierwowzoru, tekst zapasowy dla modelu oraz widoki
// (panel z parami i osią czasu, tabela, panel potwierdzenia).

import { redactSecrets } from "../../auth/index.ts";
import { keyValue, panel, table, timeline, viewModel } from "../../view/index.ts";
import type { EnvSource } from "../../config/index.ts";
import type { KeyValueEntry, TableCell, TimelineEntry, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, SideEffects, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { actionText } from "./jobs.ts";
import type { ListFilter } from "./jobs.ts";
import { createCronService } from "./service.ts";
import type { CronService } from "./service.ts";
import { readCronSettings } from "./settings.ts";
import type { CronSettings } from "./settings.ts";
import { safeEvent } from "./sink.ts";
import type { CronJob } from "./store.ts";
import { parseTime } from "./time.ts";

// --- Nazwy, stany i pola widoku zadania ---
/** Nazwa narzędzia tworzącego zadanie (PascalCase, jak w pierwowzorze). */
const CREATE = "CronCreate";
/** Nazwa narzędzia wykazu zadań. */
const LIST = "CronList";
/** Nazwa narzędzia usuwającego zadanie. */
const DELETE = "CronDelete";
/** Dopuszczalne filtry stanu w `CronList`. */
const STATES: readonly ListFilter[] = ["all", "active", "completed", "expired"];
/** Kolejność pól zadania w danych i tabeli. */
const JOB_FIELDS = ["id", "name", "schedule", "action", "state", "next_run", "last_run", "runs", "max_runs", "expires", "last_exit"] as const;

/** Funkcja wybierająca usługę cron dla kontekstu wywołania (po katalogu sesji). */
type ServiceResolver = (context: ToolContext) => CronService;

// --- Opisy narzędzi ---
/** Opis `CronCreate` dla modelu, w stylu pierwowzoru (instrukcje, zakaz, przykład). */
const CREATE_DESCRIPTION = `Tworzy zadanie cykliczne: harmonogram (wyrażenie cron albo interwał) i akcja wykonywana w tle przez serwer.

# Instrukcje
- schedule przyjmuje wyrażenie cron z pięcioma polami (minuta godzina dzień miesiąc dzień_tygodnia, czas lokalny serwera) albo interwał: „every 10m”, „every 2h”, „30s”, „1d”; najkrótszy interwał to 30 s.
- Akcja to dokładnie jedno z pól: command (polecenie bash w odłączonym procesie, wyjście w pliku w katalogu cron/output sesji) albo message (komunikat dopisywany do pliku inbox.jsonl w katalogu sesji).
- Zadanie nie uruchamia agentów AI. Wynik polecenia odczytuje się narzędziem Read z pliku wskazanego w podglądzie, a stan procesu pokazuje podgląd operatora.
- max_runs kończy zadanie po zadanej liczbie uruchomień (stan completed); expires (czas względny, np. 2h, albo data ISO 8601) kończy je w zadanym terminie (stan expired).
- Polecenie (command) wymaga jawnej zgody: confirm_command=true. Polecenie crona NIE przechodzi przez hooki PreToolUse w chwili wykonania (były stosowane tylko przy CronCreate), a wykonuje się cyklicznie także po zmianie stanu blokad sesji.
- Polecenie ma limit czasu (timeout_s, domyślnie 900 s; zmienna DANACO_TOOLS_CRON_TIMEOUT_S); po jego przekroczeniu grupa procesów jest kończona. Gdy poprzednie uruchomienie zadania jeszcze trwa, nowy termin jest pomijany.
- Procesy poleceń kończą się razem z serwerem Danaco i po CronDelete (cała grupa procesów).
- Zadania są trwałe (magazyn JSON sesji) i wykonywane tylko, gdy serwer Danaco działa; ominięte terminy (spóźnione o ponad 2 minuty) nie są nadrabiane. Czasy next_run i last_run są lokalnym czasem serwera, bez przesunięcia strefy. Limit aktywnych zadań wynosi 50.

NIE należy używać do jednorazowego polecenia ani do jego obserwacji; służą do tego Bash i Jobs. Listę zadań zwraca CronList, usuwa CronDelete.

Przykład: schedule „every 10m”, command „df -h > /tmp/dysk.txt”, confirm_command true, max_runs 6.`;

/** Opis `CronList` dla modelu. */
const LIST_DESCRIPTION = `Zwraca wykaz zadań cyklicznych sesji: identyfikator, harmonogram, akcję, następne i ostatnie uruchomienie, licznik i stan.

# Instrukcje
- state zawęża wykaz do zadań aktywnych (active), zakończonych limitem uruchomień (completed) albo wygasłych (expired); domyślnie all.
- Pole last_exit zawiera kod wyjścia ostatniego uruchomionego polecenia, o ile proces już się zakończył.

NIE należy używać do tworzenia ani usuwania zadań; służą do tego CronCreate i CronDelete.

Przykład: state „active”.`;

/** Opis `CronDelete` dla modelu. */
const DELETE_DESCRIPTION = `Usuwa zadanie cykliczne po identyfikatorze; kolejne terminy nie są uruchamiane, a działający proces zadania jest kończony (cała grupa procesów).

# Instrukcje
- id pochodzi z wyniku CronCreate albo z CronList (np. cron-3).
- Proces uruchomiony wcześniej dostaje SIGTERM, a po 3 s SIGKILL.

NIE należy używać do wstrzymania zadania na pewien czas; służy do tego ponowne utworzenie przez CronCreate z expires.

Przykład: id „cron-3”.`;

// --- Widok zadania i wiersz tekstu ---
/** Spłaszczony widok zadania: pola puste pominięte, akcja jako tekst. */
function jobView(job: CronJob): Record<string, unknown> {
  const view: Record<string, unknown> = {};
  for (const key of JOB_FIELDS) {
    if (key === "action") continue;
    const value = (job as unknown as Record<string, unknown>)[key];
    if (value !== undefined && value !== null && value !== "") view[key] = value;
  }
  view["action"] = actionText(job);
  return view;
}

/** Wiersz tekstu zapasowego: id | stan | harmonogram | next | last | runs N[/M] | akcja. */
function jobRow(job: CronJob): string {
  const view = jobView(job);
  const limit = view["max_runs"] ? "/" + String(view["max_runs"]) : "";
  return [
    String(view["id"]), String(view["state"]), String(view["schedule"]), "next " + String(view["next_run"] ?? "-"),
    "last " + String(view["last_run"] ?? "-"), "runs " + String(view["runs"] ?? 0) + limit, String(view["action"]),
  ].join(" | ");
}

/** Lista par klucz–wartość widoku zadania w kolejności pól. */
function jobEntries(job: CronJob): KeyValueEntry[] {
  const view = jobView(job);
  return JOB_FIELDS.filter((key) => view[key] !== undefined).map((key) => ({ key, value: redactSecrets(String(view[key])) }));
}

/** Oś czasu zadania: utworzono, następne uruchomienie, wygaśnięcie (gdy ustawione). */
function jobTimeline(job: CronJob): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    { at: parseTime(job.created), label: "created", detail: job.id },
    { at: parseTime(job.next_run), label: "next run", severity: "info", detail: job.schedule },
  ];
  if (job.expires !== "") entries.push({ at: parseTime(job.expires), label: "expires", severity: "notice" });
  return entries;
}

/** Komórka tabeli z pustą wartością jako `-`. */
function cell(value: unknown): TableCell {
  return value === undefined || value === null || value === "" ? "-" : typeof value === "number" ? value : redactSecrets(String(value));
}

// --- Bramka uprawnień ---
/** Pyta bramkę o zgodę; odmowa → `permission_denied`, pytanie bez zgody → `permission_required`. */
async function requirePermission(context: ToolContext, tool: string, sideEffects: SideEffects, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool, sideEffects, input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "Permission denied for " + tool + ".");
  if (decision.behavior === "ask") throw new ToolError("permission_required", decision.reason ?? "Operator approval is required for " + tool + ".", "Ask the operator to approve the action.");
}

/** Zgłasza zdarzenie `task` do ujścia usługi i jako widok częściowy do kontekstu. */
function announce(service: CronService, context: ToolContext, tool: string, state: string, job: CronJob, message: string, fields: Record<string, unknown>): void {
  safeEvent(service.sink, { kind: "task", tool, state, target: job.id, message, fields });
  try {
    context.emit(viewModel(panel(tool + ": " + job.id, message)));
  } catch {
    return;
  }
}

// --- Schematy wejścia ---
/** Schemat `CronCreate` z granicami liczbowymi z ustawień. */
function createSchema(settings: CronSettings): JsonSchemaObject {
  return {
    type: "object",
    properties: {
      schedule: { type: "string", description: "Wyrażenie cron z pięcioma polami albo interwał (every 10m, 30s, 2h, 1d). Domyślnie brak (wymagane)." },
      command: { type: "string", description: "Polecenie bash uruchamiane w tle; wyklucza message. Domyślnie brak." },
      message: { type: "string", description: "Komunikat dopisywany do inbox.jsonl sesji; wyklucza command. Domyślnie brak." },
      confirm_command: { type: "boolean", description: "Jawna zgoda na polecenie bash wykonywane cyklicznie bez hooków w chwili wykonania (wymagana z command). Domyślnie false." },
      timeout_s: { type: "integer", minimum: 1, maximum: settings.maxTimeoutS, description: "Limit czasu jednego uruchomienia polecenia w sekundach. Domyślnie " + settings.timeoutS + "." },
      cwd: { type: "string", description: "Katalog roboczy polecenia (sprawdzany polityką ścieżek). Domyślnie katalog serwera." },
      max_runs: { type: "integer", minimum: 1, maximum: settings.maxRunsLimit, description: "Liczba uruchomień, po której zadanie się kończy. Domyślnie bez limitu." },
      expires: { type: "string", description: "Wygaśnięcie: czas względny (2h, 1d) albo data ISO 8601. Domyślnie bez wygaśnięcia." },
      name: { type: "string", maxLength: settings.maxName, description: "Krótka nazwa zadania w wykazie. Domyślnie brak." },
    },
    required: ["schedule"],
    additionalProperties: false,
  };
}

/** Schemat `CronList`. */
const LIST_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: { state: { type: "string", enum: [...STATES], description: "Filtr stanu: all, active, completed, expired. Domyślnie all." } },
  additionalProperties: false,
};

/** Schemat `CronDelete`. */
const DELETE_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: { id: { type: "string", description: "Identyfikator zadania (cron-N). Domyślnie brak (wymagane)." } },
  required: ["id"],
  additionalProperties: false,
};

// --- Definicje narzędzi ---
/** Buduje `CronCreate` na podanym wyborze usługi. */
function createTool(resolve: ServiceResolver, settings: CronSettings): ToolDefinition {
  return {
    name: CREATE,
    title: "Utworzenie zadania cyklicznego",
    description: CREATE_DESCRIPTION,
    inputSchema: createSchema(settings),
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const service = resolve(context);
      const schedule = String(input["schedule"] ?? "-");
      const effects: SideEffects = typeof input["command"] === "string" && input["command"].trim() !== "" ? "exec" : "write";
      await requirePermission(context, CREATE, effects, input, schedule);
      const job = service.jobs.create(input);
      const view = jobView(job);
      announce(service, context, CREATE, "ok", job, "Cron " + job.id + " created: " + job.schedule, { state_job: job.state, next_run: job.next_run });
      const root: ViewNode = { ...panel(CREATE + ": " + job.id), children: [keyValue(jobEntries(job)), timeline(jobTimeline(job))] };
      return { view: viewModel(root), data: { job: view, ...view }, text: redactSecrets(jobRow(job)) };
    },
  };
}

/** Buduje `CronList`. */
function listTool(resolve: ServiceResolver): ToolDefinition {
  return {
    name: LIST,
    title: "Wykaz zadań cyklicznych",
    description: LIST_DESCRIPTION,
    inputSchema: LIST_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const service = resolve(context);
      const raw = input["state"];
      const state = raw === undefined || raw === null || raw === "" ? "all" : raw;
      if (!STATES.includes(state as ListFilter))
        throw new ToolError("invalid_argument", "Field state accepts only: " + STATES.join(", ") + "; received " + JSON.stringify(raw) + ".");
      const found = service.jobs.list(state as ListFilter);
      const views = found.map(jobView);
      const text = found.length === 0 ? "No cron jobs." : found.map(jobRow).join("\n");
      const columns = ["id", "state", "schedule", "next_run", "last_run", "runs", "max_runs", "last_exit", "action"].map((key) => ({ key, label: key }));
      const rows = views.map((view) => columns.map((column) => cell(view[column.key])));
      const root: ViewNode = found.length === 0 ? panel(LIST, text) : { ...table(columns, rows), title: LIST + " (" + found.length + ")" };
      return { view: viewModel(root), data: { jobs: views, count: views.length }, text: redactSecrets(text) };
    },
  };
}

/** Buduje `CronDelete`. */
function deleteTool(resolve: ServiceResolver): ToolDefinition {
  return {
    name: DELETE,
    title: "Usunięcie zadania cyklicznego",
    description: DELETE_DESCRIPTION,
    inputSchema: DELETE_SCHEMA,
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const service = resolve(context);
      const raw = input["id"];
      if (typeof raw !== "string" || raw.trim() === "") throw new ToolError("invalid_argument", "Field id is required.");
      const id = raw.trim();
      const maxId = service.settings.maxId;
      if (id.length > maxId) throw new ToolError("invalid_argument", "Field id must have from 1 to " + maxId + " characters; received " + id.length + ".");
      await requirePermission(context, DELETE, "write", input, id);
      const job = service.jobs.delete(id);
      announce(service, context, DELETE, "stopped", job, "Cron " + job.id + " deleted", { state_job: "deleted" });
      return { view: viewModel(panel(DELETE + ": " + job.id, "deleted " + job.id)), data: { id: job.id, deleted: true }, text: "deleted " + job.id };
    },
  };
}

// --- Wybór usługi i zestaw narzędzi ---
/**
 * Buduje wybór usługi z pamięcią podręczną po katalogu sesji; środowisko, katalog roboczy
 * i zegar pochodzą z kontekstu pierwszego wywołania w danej sesji. Nowa usługa od razu
 * uruchamia wykonawcę harmonogramu (odpowiednik startu wykonawcy w pierwowzorze).
 */
function cachedResolver(): ServiceResolver {
  const services = new Map<string, CronService>();
  return (context) => {
    const existing = services.get(context.session.dir);
    if (existing !== undefined) return existing;
    const created = createCronService({ sessionDir: context.session.dir, env: context.env, cwd: context.cwd, clock: context.clock });
    created.scheduler.start();
    services.set(context.session.dir, created);
    return created;
  };
}

/**
 * Buduje trzy narzędzia cron w kolejności pierwowzoru. Granice liczbowe schematu pochodzą
 * z grupy `TOOLS_CRON` odczytanej z przekazanego środowiska; wykonanie korzysta z ustawień usługi.
 */
function createCronTools(env: EnvSource, resolve: ServiceResolver = cachedResolver()): ToolDefinition[] {
  return [createTool(resolve, readCronSettings(env)), listTool(resolve), deleteTool(resolve)];
}

export { CREATE, DELETE, LIST, STATES, cachedResolver, createCronTools, jobRow, jobView };
export type { ServiceResolver };
