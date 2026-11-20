// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: request (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł sprawdza parametry wywołania narzędzi Bash i PowerShell, nakłada na nie
//   limity Operatora i składa sprawdzone wywołanie, a także dostarcza definicję parametrów wspólnych
//   obu narzędzi w schemacie wejściowym.
// Zależności: klasa ToolError oraz typy JsonSchemaProperty i ToolContext z modułu wspólnego
//   narzędzi natywnych, a także moduły output, session i settings programu Danaco Terminal.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext } from "../core/index.ts";
import { OUTPUT_MODES, compilePattern } from "./output.ts";
import type { OutputMode } from "./output.ts";
import { DEFAULT_SESSION, SESSION_NAME_PATTERN } from "./session.ts";
import type { Dialect } from "./session.ts";
import { NOTIFY_MODES, notifyMode } from "./settings.ts";
import type { NotifyMode, TerminalSettings } from "./settings.ts";

/** Surowe parametry wywołania narzędzia przed sprawdzeniem i zastosowaniem ustawień Operatora. */
type Input = Record<string, unknown>;

const COMMAND_BYTES_MAX = 120_000;
const STDIN_CHARS_MAX = 1_000_000;

/** Wywołanie po sprawdzeniu parametrów i zastosowaniu ustawień Operatora. */
interface TerminalRequest {
  command: string;
  cwd: string | null;
  sessionName: string;
  restart: boolean;
  stdin: string | undefined;
  env: Record<string, string>;
  timeoutMs: number | undefined;
  memMb: number;
  cpuS: number;
  nice: number;
  /** Ograniczenia zmienione przez limity Operatora, do wiersza stanu. */
  clamped: string[];
  limit: number;
  mode: OutputMode;
  quiet: boolean | null;
  filter: RegExp | null;
  filterContext: number;
  dedupe: boolean;
  mergeStderr: boolean;
  progress: RegExp | null;
  summary: RegExp[];
  intended: string[];
  changedFiles: boolean;
  label: string;
  verbosity: "quiet" | "normal" | "verbose";
  format: "text" | "json";
  fields: string[];
  onError: "Continue" | "Stop";
  notify: NotifyMode;
  /** Okres zdarzeń stanu tego polecenia w ms albo `undefined`, gdy obowiązuje okres Operatora. */
  timerIntervalMs: number | undefined;
}

function invalid(message: string, hint = ""): ToolError {
  return new ToolError("invalid_argument", message, hint);
}

function pattern(source: unknown, name: string, flags = ""): RegExp | null {
  if (typeof source !== "string" || source === "") return null;
  const compiled = compilePattern(source, flags);
  if (typeof compiled === "string") throw invalid(name + ": niepoprawne wyrażenie regularne (" + compiled + ").");
  return compiled;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

/** Wartość nie większa od limitu Operatora; zero oznacza brak ograniczenia po danej stronie. */
function capped(requested: number, operator: number, name: string, clamped: string[]): number {
  if (operator <= 0) return requested;
  if (requested <= 0) return operator;
  if (requested > operator) clamped.push(name + "=" + operator);
  return Math.min(requested, operator);
}

function environment(input: Input, settings: TerminalSettings): Record<string, string> {
  const raw = input["env"];
  if (raw === undefined || raw === null) return {};
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!settings.envAllowed.includes(name)) throw invalid("env: zmienna " + name + " nie jest na liście dozwolonych (" + settings.envAllowed.join(", ") + ").", "Ustaw ją w poleceniu: w bash " + name + "=wartość polecenie, w PowerShell $env:" + name + " = 'wartość'.");
    if (typeof value !== "string") throw invalid("env: wartość zmiennej " + name + " musi być napisem.");
    result[name] = value;
  }
  return result;
}

function summaryPatterns(value: unknown): RegExp[] {
  const sources = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  return sources.map((source) => pattern(source, "summary_regex")).filter((item): item is RegExp => item !== null);
}

function outputMode(input: Input): OutputMode {
  const requested = input["output"];
  if (typeof requested === "string" && (OUTPUT_MODES as readonly string[]).includes(requested)) return requested as OutputMode;
  return input["tail"] === true ? "tail" : "auto";
}

function resultLimit(input: Input, context: ToolContext): number {
  const requested = input["max_output_chars"] ?? input["max_chars"];
  const limit = typeof requested === "number" && Number.isFinite(requested) && requested >= 0 ? Math.trunc(requested) : context.settings.resultLimit;
  return Math.min(limit, context.settings.resultLimitMax);
}

function timeoutOf(input: Input, settings: TerminalSettings, clamped: string[]): number | undefined {
  const requested = count(input["timeout_s"]) * 1000 || count(input["timeout"]);
  const effective = capped(requested, settings.timeoutS * 1000, "timeout_ms", clamped) || settings.defaultTimeoutS * 1000;
  return effective > 0 ? effective : undefined;
}

function timerInterval(input: Input, settings: TerminalSettings, clamped: string[]): number | undefined {
  const requested = count(input["timer_interval_s"]);
  if (requested === 0) return undefined;
  const highest = Math.max(settings.timerIntervalMinS, settings.timerIntervalMaxS);
  const effective = Math.min(Math.max(requested, settings.timerIntervalMinS), highest);
  if (effective !== requested) clamped.push("timer_interval_s=" + effective);
  return effective * 1000;
}

function labelOf(input: Input): string {
  const label = typeof input["label"] === "string" ? input["label"] : typeof input["description"] === "string" ? input["description"] : "";
  return label.trim().slice(0, 80);
}

const textOf = (input: Input, name: string): string | undefined => (typeof input[name] === "string" ? (input[name] as string) : undefined);
const flagOf = (input: Input, name: string): boolean | null => (typeof input[name] === "boolean" ? (input[name] as boolean) : null);
const listOf = (input: Input, name: string): string[] => (Array.isArray(input[name]) ? (input[name] as unknown[]).map(String) : []);

type OutputOptions = Pick<TerminalRequest, "limit" | "mode" | "quiet" | "filter" | "filterContext" | "dedupe" | "mergeStderr" | "progress" | "summary" | "verbosity" | "format" | "fields">;

function outputOptions(input: Input, context: ToolContext, settings: TerminalSettings): OutputOptions {
  const verbosity = input["verbosity"];
  return {
    limit: resultLimit(input, context),
    mode: outputMode(input),
    quiet: flagOf(input, "quiet_on_success"),
    filter: pattern(input["output_filter"], "output_filter"),
    filterContext: count(input["filter_context"]),
    dedupe: input["dedupe_lines"] !== false,
    mergeStderr: input["merge_stderr"] === true,
    progress: pattern(textOf(input, "progress_regex") ?? settings.progressRegex, "progress_regex"),
    summary: summaryPatterns(input["summary_regex"]),
    verbosity: verbosity === "quiet" || verbosity === "verbose" ? verbosity : "normal",
    format: input["format"] === "json" ? "json" : "text",
    fields: listOf(input, "fields"),
  };
}

/** Sprawdza parametry wywołania i nakłada limity Operatora. */
function parseRequest(input: Input, context: ToolContext, settings: TerminalSettings): TerminalRequest {
  const command = textOf(input, "command") ?? "";
  if (command.trim() === "") throw invalid("command: wymagane niepuste polecenie.");
  if (Buffer.byteLength(command, "utf8") > COMMAND_BYTES_MAX) throw invalid("command: polecenie przekracza " + COMMAND_BYTES_MAX + " bajtów.", "Zapisz skrypt narzędziem Write i uruchom plik.");
  const clamped: string[] = [];
  return {
    command,
    cwd: textOf(input, "cwd") || null,
    sessionName: textOf(input, "session_name") ?? DEFAULT_SESSION,
    restart: input["restart"] === true,
    stdin: textOf(input, "stdin"),
    env: environment(input, settings),
    timeoutMs: timeoutOf(input, settings, clamped),
    memMb: capped(count(input["max_mem_mb"]), settings.maxMemMb, "max_mem_mb", clamped),
    cpuS: capped(count(input["max_cpu_s"]), settings.maxCpuS, "max_cpu_s", clamped),
    nice: Math.min(19, Math.max(count(input["nice"]), settings.nice)),
    clamped,
    intended: listOf(input, "intended"),
    changedFiles: flagOf(input, "changed_files") ?? settings.changedFiles,
    label: labelOf(input),
    onError: input["on_error"] === "stop" ? "Stop" : "Continue",
    notify: notifyMode(input["notify"], settings.notify),
    timerIntervalMs: timerInterval(input, settings, clamped),
    ...outputOptions(input, context, settings),
  };
}

const TOOL_NAMES: Record<Dialect, string> = { bash: "bash", powershell: "PowerShell" };

/** Parametry wspólne narzędzi Bash i PowerShell; nazwy i znaczenie zgodne z MCP, bez trybu pierwszoplanowego. */
function commonProperties(dialect: Dialect): Record<string, JsonSchemaProperty> {
  const name = TOOL_NAMES[dialect];
  return {
    command: { type: "string", minLength: 1, maxLength: 100_000, description: "Polecenie " + name + " do wykonania. Domyślnie brak (wymagany)." },
    cwd: { type: "string", description: "Katalog jednorazowego wykonania; stan sesji terminala pozostaje bez zmian. Domyślnie katalog sesji terminala." },
    timeout_s: { type: "integer", minimum: 1, maximum: 86_400, description: "Limit czasu polecenia w sekundach; po nim polecenie jest zatrzymywane, a wynik niesie stan TIMEOUT. Domyślnie limit Operatora, a bez niego 3600." },
    timeout: { type: "integer", minimum: 1, maximum: 86_400_000, description: "Limit czasu polecenia w milisekundach (równoważnik timeout_s). Domyślnie limit Operatora, a bez niego 3 600 000." },
    session_name: { type: "string", pattern: SESSION_NAME_PATTERN, description: "Nazwa sesji terminala; inna nazwa daje niezależny stan (katalog, zmienne, funkcje). Domyślnie main." },
    restart: { type: "boolean", description: "Czyści stan sesji terminala przed poleceniem. Domyślnie false." },
    stdin: { type: "string", maxLength: STDIN_CHARS_MAX, description: "Tekst przekazany poleceniu na standardowe wejście, do 1000000 znaków" + (dialect === "powershell" ? "; treść czytają wyłącznie programy zewnętrzne uruchomione w poleceniu, a kod PowerShell jej nie widzi (zmienna $input jest pusta), więc wartość dla skryptu podaje się w poleceniu" : "") + ". Domyślnie brak (wejście zamknięte)." },
    env: { type: "object", description: "Dodatkowe zmienne środowiska {nazwa: wartość} z listy dozwolonej Operatora (DANACO_SESSION, TMPDIR); bez poświadczeń; stan sesji pozostaje bez zmian. Domyślnie brak." },
    max_output_chars: { type: "integer", minimum: 0, description: "Najwyższa liczba znaków wyniku w kontekście (równoważnik max_chars). Domyślnie 1000." },
    tail: { type: "boolean", description: "Zwraca koniec wyjścia; równoważne output=tail, gdy output jest pominięty. Domyślnie false." },
    merge_stderr: { type: "boolean", description: "Zapisuje stderr razem ze stdout w kolejności zdarzeń. Domyślnie false." },
    description: { type: "string", maxLength: 200, description: "Krótki opis polecenia; służy jako label, gdy label jest pominięty. Domyślnie brak." },
    label: { type: "string", maxLength: 80, description: "Etykieta zadania widoczna w wykazie zadań i w zdarzeniach stanu. Domyślnie początek description." },
    output: {
      type: "string",
      enum: [...OUTPUT_MODES],
      description: "Tryb wyjścia w wyniku: auto (koniec wyjścia, a przy błędzie wiersze błędów z otoczeniem), head_tail, head, tail, stderr, errors, summary (sam wiersz stanu z licznikami) albo none. Domyślnie auto.",
    },
    output_filter: { type: "string", maxLength: 500, description: "Wyrażenie regularne; wynik zawiera tylko pasujące wiersze, a wiersz stanu liczbę trafień. Domyślnie brak." },
    filter_context: { type: "integer", minimum: 0, maximum: 20, description: "Liczba wierszy otoczenia wokół trafień output_filter. Domyślnie 0." },
    dedupe_lines: { type: "boolean", description: "Zwija kolejne identyczne wiersze do postaci wiersz (×N). Domyślnie true." },
    quiet_on_success: { type: "boolean", description: "Przy kodzie wyjścia 0 zwraca sam wiersz stanu. Domyślnie true dla poleceń budowania i instalacji z listy Operatora, w pozostałych false." },
    max_mem_mb: { type: "integer", minimum: 0, description: "Limit pamięci wirtualnej polecenia w MB, nie większy od limitu Operatora; 0 oznacza limit Operatora. Domyślnie 0." },
    max_cpu_s: { type: "integer", minimum: 0, description: "Limit czasu CPU polecenia w sekundach, nie większy od limitu Operatora; 0 oznacza limit Operatora. Domyślnie 0." },
    nice: { type: "integer", minimum: 0, maximum: 19, description: "Obniżenie priorytetu polecenia (nice), nie mniejsze od wartości Operatora. Domyślnie 0." },
    progress_regex: { type: "string", maxLength: 200, description: "Wyrażenie regularne z grupą 1 liczbową, przykład: (\\d+)%; ostatnie trafienie daje procent postępu w zdarzeniach stanu długiego zadania. Domyślnie wartość DANACO_TOOLS_TERMINAL_PROGRESS_REGEX (pusta: postępem jest ostatni wiersz wyjścia)." },
    summary_regex: {
      type: ["string", "array"],
      items: { type: "string", maxLength: 200 },
      maxItems: 8,
      description: "Wyrażenia regularne, których ostatnie trafienia trafiają do wiersza stanu, przykład: [\"\\\\d+ pass\", \"\\\\d+ fail\"]. Domyślnie brak.",
    },
    intended: {
      type: "array",
      items: { type: "string" },
      maxItems: 50,
      description: "Cele nadpisania albo porzucenia zmian wymienione w alarmie strażnicy, potwierdzone jako zamierzone; ich stan sprzed polecenia trafia do migawki cofanej przez Undo. Domyślnie brak.",
    },
    notify: { type: "string", enum: [...NOTIFY_MODES], description: "Zdarzenie końcowe polecenia: exit (zawsze), error (tylko wynik inny niż powodzenie) albo none (bez zdarzenia końcowego; wynik zostaje w pliku sesji i w wykazie Work). Odrzucenie, alarm strażnicy oraz zdarzenia timera długiego zadania przychodzą zawsze. Domyślnie wartość DANACO_TOOLS_TERMINAL_NOTIFY (exit)." },
    timer_interval_s: { type: "integer", minimum: 1, maximum: 86_400, description: "Okres zdarzeń stanu tego polecenia w sekundach po przekroczeniu progu długiego zadania, w granicach ustawionych przez Operatora (domyślnie od 10 do 600). Domyślnie okres Operatora (60)." },
    changed_files: { type: "boolean", description: "Dodaje wykaz plików repozytorium git zmienionych przez polecenie. Domyślnie wartość DANACO_TOOLS_TERMINAL_CHANGED_FILES (false)." },
    verbosity: { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość wyniku: quiet (sam wiersz stanu przy powodzeniu), normal albo verbose (dodatkowo ścieżki plików wyjścia). Domyślnie normal." },
    format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text albo json (dane strukturalne). Domyślnie text." },
    fields: { type: "array", items: { type: "string" }, maxItems: 20, description: "Nazwy pól danych strukturalnych do zwrócenia zamiast pełnego wyniku. Domyślnie wszystkie." },
  };
}

export { parseRequest, commonProperties };
export type { TerminalRequest, Input };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
