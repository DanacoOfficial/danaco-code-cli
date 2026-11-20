// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie CronCreate Code CLI.
// Odpowiedzialność: moduł definiuje narzędzie tworzące zadania harmonogramu sesji oraz obsługujące ich
// uruchomienie ręczne i termin zgłaszany przez zegar, wraz z kontrolą polecenia, zgody oraz limitów.
// Zależności: moduł korzysta z odczytu stanu plików, z funkcji definiującej narzędzie poleceń oraz typów
// rdzenia narzędzi, z modułu bezpieczeństwa, a także z modułów render, run, schedule, scheduler i store
// programu harmonogramu.

import { statSync } from "node:fs";
import { ToolError, defineCommandTool, errorText } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { SHARED, checkFields, present, taskData, taskLine, verbosityOf } from "./render.ts";
import { checkCommand, runTask, tickTask } from "./run.ts";
import { formatMoment, parseMoment, parseSchedule } from "./schedule.ts";
import { schedulerFor } from "./scheduler.ts";
import type { Scheduler } from "./scheduler.ts";
import { ID_PATTERN, emptyRuntime } from "./store.ts";
import type { DeliverMode, OverlapMode, TaskDefinition, TaskRuntime } from "./store.ts";

const TOOL = "CronCreate";
const POOL = "cron";

/** Zwraca niepustą wartość tekstową parametru po usunięciu białych znaków albo `null`, gdy wartości nie podano. */
function text(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** Wymaga, aby podano dokładnie jeden z dwóch wzajemnie wykluczających się parametrów tekstowych. */
function exactlyOne(input: Record<string, unknown>, first: string, second: string): void {
  if ((text(input, first) === null) === (text(input, second) === null))
    throw new ToolError("invalid_argument", "Wymagane jest dokładnie jedno z pól " + first + " i " + second + ".");
}

/** Strażnica polecenia: odrzuca oczekiwanie, a zmianę i usuwanie plików wstrzymuje do jawnego wskazania wzorców w `intended`. */
function commandAlarmText(context: ToolContext, command: string, intended: readonly string[]): string {
  const { pending, alarm } = checkCommand(context, command, intended);
  if (pending.length === 0) return "";
  return alarm + "\nZadanie NIE zostało utworzone: polecenie wykonywane cyklicznie zmienia albo usuwa pliki. Kontynuacja wymaga intended=" + JSON.stringify(pending) + ".";
}

/** Rozwiązuje i sprawdza katalog roboczy polecenia wobec strażnicy ścieżek; brak katalogu albo niepoprawny katalog jest błędem. */
function resolveDirectory(input: Record<string, unknown>, context: ToolContext): string | null {
  const requested = text(input, "cwd");
  if (requested === null) return null;
  const resolved = context.guard.check("cwd", requested, context.cwd);
  const found = statSync(resolved, { throwIfNoEntry: false });
  if (found === undefined || !found.isDirectory()) throw new ToolError("invalid_argument", "Katalog roboczy nie istnieje: " + resolved + ".");
  return resolved;
}

/** Ustala limit czasu jednego uruchomienia polecenia i odrzuca wartość przekraczającą maksymalny czas działania ustawiony przez Operatora. */
function resolveTimeout(input: Record<string, unknown>, scheduler: Scheduler): number {
  const requested = typeof input["timeout_s"] === "number" ? input["timeout_s"] : scheduler.settings.timeoutS;
  if (requested > scheduler.settings.maxRuntimeS) throw new ToolError("invalid_argument", "timeout_s najwyżej " + scheduler.settings.maxRuntimeS + " (limit Operatora).");
  return requested;
}

/** Odrzuca utworzenie zadania, gdy liczba zadań czynnych osiągnęła limit ustawiony przez Operatora. */
function requireCapacity(scheduler: Scheduler): void {
  if (scheduler.live >= scheduler.settings.maxActive)
    throw new ToolError("limit_reached", "Limit " + scheduler.settings.maxActive + " aktywnych zadań został osiągnięty.", "Usuń zbędne zadania narzędziem CronDelete.");
}

/** Zapisuje zadanie i ustawia jego termin w rdzeniu; gdy terminu nie da się ustawić, zadanie nie powstaje. */
function register(scheduler: Scheduler, definition: TaskDefinition, runtime: TaskRuntime, now: number): void {
  scheduler.store.create(definition, runtime);
  try {
    scheduler.arm(definition, runtime, now);
  } catch (failure) {
    scheduler.store.discard(definition.id);
    throw failure;
  }
}

/** Buduje definicję zadania z parametrów wywołania, rozbierając harmonogram, chwile czasu oraz tryby doręczania i nakładania uruchomień. */
function buildDefinition(input: Record<string, unknown>, context: ToolContext, scheduler: Scheduler, now: number): Omit<TaskDefinition, "id" | "intended"> {
  const schedule = text(input, "schedule");
  const at = text(input, "at");
  const expires = text(input, "expires");
  const command = text(input, "command");
  return {
    name: text(input, "name"),
    schedule: schedule === null ? null : parseSchedule(schedule, scheduler.settings.minIntervalS).text,
    at: at === null ? null : parseMoment(at, now, "at"),
    command,
    message: text(input, "message"),
    cwd: command === null ? null : resolveDirectory(input, context),
    timeout_s: resolveTimeout(input, scheduler),
    max_runs: typeof input["max_runs"] === "number" ? input["max_runs"] : null,
    expires: expires === null ? null : parseMoment(expires, now, "expires"),
    deliver: (input["deliver"] as DeliverMode | undefined) ?? "always",
    overlap: (input["overlap"] as OverlapMode | undefined) ?? "skip",
    paused: false,
    created_at: now,
    run_max_chars: typeof input["run_max_chars"] === "number" ? input["run_max_chars"] : null,
  };
}

/** Wymaga jawnego potwierdzenia polecenia cyklicznego oraz zgody na jego wykonanie przed utworzeniem zadania. */
async function requireConsent(input: Record<string, unknown>, command: string, context: ToolContext): Promise<void> {
  if (input["confirm_command"] !== true)
    throw new ToolError("confirmation_required", "Polecenie wykonywane cyklicznie wymaga confirm_command=true.", "Uruchomienia terminowe pytają ponownie o zgodę tylko wtedy, gdy włączył to Operator.");
  const decision = await context.permission({ tool: TOOL, sideEffects: "exec", input, target: command });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na zadanie cykliczne" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

/** Zleca uruchomienie ręczne nowego zadania; odmowa rdzenia nie cofa utworzenia zadania. */
function startNow(scheduler: Scheduler, id: string): string {
  try {
    scheduler.runNow(id);
    return ", uruchomienie ręczne zlecone";
  } catch (failure) {
    return ", uruchomienia ręcznego nie zlecono (" + errorText(failure) + ")";
  }
}

/** Tworzy zadanie harmonogramu po kontroli parametrów, polecenia, zgody oraz limitów i zwraca jego opis wraz z najbliższym terminem. */
async function createTask(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  exactlyOne(input, "schedule", "at");
  exactlyOne(input, "command", "message");
  const scheduler = schedulerFor(context);
  const now = context.clock.now();
  const command = text(input, "command");
  const intended = Array.isArray(input["intended"]) ? (input["intended"] as string[]) : [];
  const alarm = command === null ? "" : commandAlarmText(context, command, intended);
  if (alarm !== "") return { text: alarm, isError: true, data: { created: false, alarm: true } };
  const draft = buildDefinition(input, context, scheduler, now);
  const preview: TaskDefinition = { id: "cron-0", ...draft, intended };
  checkFields(input, [taskData(preview, { ...emptyRuntime(), next_run: scheduler.first(preview, now) }, now)]);
  requireCapacity(scheduler);
  if (command !== null) await requireConsent(input, command, context);
  const definition: TaskDefinition = { id: scheduler.store.nextId(), ...draft, intended };
  const runtime = { ...emptyRuntime(), next_run: scheduler.first(definition, now) };
  register(scheduler, definition, runtime, now);
  context.audit({ event: "cron_create", cron: definition.id, schedule: definition.schedule, at: definition.at, action: command === null ? "message" : "command" });
  const started = input["run_now"] === true ? startNow(scheduler, definition.id) : "";
  const when = definition.schedule === null ? " jednorazowo " + formatMoment(definition.at, now) : " " + definition.schedule + " następne " + formatMoment(runtime.next_run, now);
  const line = verbosityOf(input) === "normal" ? definition.id + when + started : taskLine(definition, runtime, now, verbosityOf(input)) + started;
  return present(input, [taskData(definition, runtime, now)], [line]);
}

const TASK_ID: JsonSchemaProperty = { type: "string", pattern: ID_PATTERN, description: "Identyfikator zadania (cron-N). Domyślnie brak (wymagany)." };

/**
 * Definicja narzędzia CronCreate, które tworzy zadanie harmonogramu sesji (cykliczne albo
 * jednorazowe), uruchamia je ręcznie na żądanie oraz obsługuje termin zgłaszany przez zegar.
 * Parametry wejściowe opisuje schemat narzędzia; wynikiem jest opis utworzonego zadania w formacie
 * tekstowym lub strukturalnym. Błędy argumentów są zgłaszane jako `ToolError`, a efektem ubocznym
 * jest zapis definicji zadania w magazynie harmonogramu oraz wpis w dzienniku audytu.
 */
const cronCreate = defineCommandTool({
  name: TOOL,
  description:
    "Tworzy zadanie harmonogramu sesji: powtarzalne (wyrażenie cron z pięcioma polami w czasie lokalnym albo interwał: every 10m, 30s, 2h, 1d) lub jednorazowe (at). " +
    "Akcją jest dokładnie jedno: command (polecenie bash) albo message (przypomnienie). Wynik każdego uruchomienia trafia do kontekstu samoczynnie (zakres ustala deliver); niczego nie trzeba odpytywać, a pełny wynik jest w pliku sesji. " +
    "Polecenie wymaga confirm_command=true; polecenia czekające są odrzucane, a zmieniające albo usuwające pliki wstrzymuje alarm do wskazania wzorców w intended; strażnica sprawdza polecenie ponownie przed każdym uruchomieniem. " +
    "Zadanie nie uruchamia agentów AI. Terminy spóźnione o ponad 2 minuty nie są nadrabiane. NIE należy używać do jednorazowego polecenia wykonywanego od razu; służy do tego Bash. " +
    "Wykaz zwraca CronList, usuwa i wstrzymuje CronDelete.",
  sideEffects: "exec",
  defaultCommand: "create",
  shared: SHARED,
  keep: "both",
  commands: {
    create: {
      description: "tworzy zadanie i zwraca wiersz: identyfikator, harmonogram, następny termin",
      properties: {
        schedule: { type: "string", minLength: 1, maxLength: 200, description: "Wyrażenie cron z pięcioma polami (minuta godzina dzień miesiąc dzień_tygodnia) albo interwał (every 10m, 30s, 2h, 1d); wyklucza at. Domyślnie brak." },
        at: { type: "string", minLength: 1, maxLength: 64, description: "Jednorazowe uruchomienie: czas względny (10m, 2h, 1d) albo data ISO 8601; wyklucza schedule. Domyślnie brak." },
        command: { type: "string", minLength: 1, maxLength: 20000, description: "Polecenie bash uruchamiane w terminie; wyklucza message. Domyślnie brak." },
        message: { type: "string", minLength: 1, maxLength: 4000, description: "Przypomnienie doręczane do kontekstu w terminie i dopisywane do inbox.jsonl sesji; wyklucza command. Domyślnie brak." },
        confirm_command: { type: "boolean", description: "Jawna zgoda na polecenie wykonywane cyklicznie bez ponownego pytania o zgodę (wymagana z command). Domyślnie false." },
        intended: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 30, description: "Identyfikatory wzorców zmiany albo usuwania plików wymienione w alarmie, uznane za zamierzone. Domyślnie brak." },
        timeout_s: { type: "integer", minimum: 1, maximum: 604800, description: "Limit czasu jednego uruchomienia polecenia w sekundach. Domyślnie 900." },
        cwd: { type: "string", minLength: 1, description: "Katalog roboczy polecenia. Domyślnie katalog roboczy sesji." },
        max_runs: { type: "integer", minimum: 1, description: "Liczba uruchomień terminowych, po której zadanie się kończy. Domyślnie bez limitu." },
        expires: { type: "string", minLength: 1, maxLength: 64, description: "Wygaśnięcie: czas względny (2h, 1d) albo data ISO 8601. Domyślnie bez wygaśnięcia." },
        name: { type: "string", minLength: 1, maxLength: 80, description: "Krótka nazwa zadania w wykazie. Domyślnie brak." },
        deliver: { type: "string", enum: ["always", "error", "change", "none"], description: "Które uruchomienia terminowe są doręczane do kontekstu: always (każde), error (tylko nieudane), change (tylko gdy wynik różni się od poprzedniego), none (żadne; stan pokazuje CronList). Przypomnienie wycisza wyłącznie none. Domyślnie always." },
        run_max_chars: { type: "integer", minimum: 0, maximum: 200000, description: "Limit znaków wyniku każdego uruchomienia terminowego w kontekście. Domyślnie limit wspólny (1000)." },
        overlap: { type: "string", enum: ["skip", "queue"], description: "Termin w czasie trwania poprzedniego uruchomienia: skip (pominięcie) albo queue (jedno uruchomienie zaraz po zakończeniu). Domyślnie skip." },
        run_now: { type: "boolean", description: "Zleca dodatkowe uruchomienie zaraz po utworzeniu, poza terminami i limitem max_runs; jego wynik jest doręczany osobno. Domyślnie false." },
      },
      run: createTask,
    },
    run: {
      description: "uruchamia istniejące zadanie od razu, poza terminami i limitem max_runs; wynik jest doręczany zawsze",
      properties: { id: TASK_ID },
      required: ["id"],
      pool: POOL,
      run: runTask,
    },
    tick: {
      description: "termin zadania zgłaszany przez zegar harmonogramu; poza terminem niczego nie uruchamia (do uruchomienia ręcznego służy run)",
      properties: { id: TASK_ID },
      required: ["id"],
      pool: POOL,
      run: tickTask,
    },
  },
});

export { cronCreate };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
