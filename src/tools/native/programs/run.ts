// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: run (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie uruchamiające polecenie powłoki z programami
//   katalogu na serwerze programów. Przeprowadza kontrole przed startem, oczekuje na miejsce
//   w kolejce zadań zasobochłonnych, wykonuje polecenie, przenosi wyniki oraz składa wynik
//   z wierszem stanu, wykazem plików, uwagami i wyjściem polecenia.
// Zależności: typy i błędy narzędzia oraz obserwacja zmian odwracalnych z sektorów
//   współdzielonych, przygotowanie dostępu do katalogu, kontrole przed startem, budowa limitów,
//   kolejka miejsc wykonawczych, obsługa katalogu roboczego oraz funkcje przetwarzania tekstu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, cleanOutput, defineTool } from "../core/index.ts";
import type { SpawnOutcome, ToolContext, ToolResult } from "../core/index.ts";
import type { Observation } from "../safety/index.ts";
import { openAccess } from "./access.ts";
import type { CatalogAccess } from "./access.ts";
import { cardGate, checkAssignment, commandAlarm, inputFiles, observeTargets, progressPattern, resultsDirectory, reviewCommand } from "./precheck.ts";
import { runLimits } from "./limits.ts";
import type { RunLimits } from "./limits.ts";
import { SlotQueue } from "./queue.ts";
import { dropEmptyResults, execute, fetchResults, listFiles, prepareStage, removeWork, streamText, trashPrevious } from "./stage.ts";
import type { ResultFile, Stage } from "./stage.ts";
import { globPattern, humanSize, plural, seconds } from "./text.ts";

const MAX_RESULT_FILES = 20;
const ERROR_LINE = /error|błąd|blad|fail|fatal|exception|traceback|denied|not found|nie można|cannot|panic/i;
const ERROR_TAIL_LINES = 10;
const HEAVY = new SlotQueue();

type OutputMode = "auto" | "errors" | "none";
type NotifyMode = "all" | "error" | "none";

interface RunInput extends Record<string, unknown> {
  command: string;
  files?: string[];
  results_dir?: string;
  timeout_s?: number;
  keep_work?: boolean;
  expect_files?: string[];
  replace?: boolean;
  progress_regex?: string;
  output?: OutputMode;
  intended?: string[];
  max_mem_mb?: number;
  max_cpu_s?: number;
  nice?: number;
  notify?: NotifyMode;
}

/** Dane uruchomienia ustalone przed startem polecenia. */
interface RunPlan {
  input: RunInput;
  access: CatalogAccess;
  files: string[];
  resultsDir: string;
  name: string;
  timeoutS: number;
  progress: RegExp | null;
  note: string;
  observation: Observation | null;
  limits: RunLimits;
}

function runName(context: ToolContext): string {
  const stamp = new Date(context.clock.now()).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return stamp + "-" + context.call.id;
}

function progressNote(pattern: RegExp | null, line: string): string {
  if (pattern === null) return line.trim();
  const match = pattern.exec(line);
  if (match === null) return "";
  return match[1] === undefined ? match[0] : match[1] + "%";
}

function statusWord(outcome: SpawnOutcome, timeoutS: number): string {
  if (outcome.stopped) return "STOP";
  if (outcome.timedOut || outcome.exitCode === 124) return "TIMEOUT " + String(timeoutS) + " s";
  if (outcome.exitCode === null && outcome.signal !== null) return "SIG " + outcome.signal.replace(/^SIG/, "");
  return "EXIT " + String(outcome.exitCode);
}

function missingExpected(patterns: readonly string[], files: readonly ResultFile[]): string[] {
  return patterns.filter((pattern) => {
    const expression = globPattern(pattern);
    return !files.some((file) => expression.test(file.name) || (!pattern.includes("/") && expression.test(file.name.slice(file.name.lastIndexOf("/") + 1))));
  });
}

function errorLines(stdout: string, stderr: string, failed: boolean): string {
  const lines = (stdout + "\n" + stderr).split("\n").filter((line) => ERROR_LINE.test(line));
  const tail = failed ? stderr.split("\n").filter((line) => line.trim() !== "").slice(-ERROR_TAIL_LINES) : [];
  return [...new Set([...lines, ...tail])].join("\n");
}

/**
 * Składa część wyniku zawierającą wyjście polecenia zgodnie z trybem wyjścia. Wyjście jest
 * oczyszczane z sekwencji sterujących terminala oraz powtórzeń, a tryb określa, czy zwracana jest
 * całość, wyłącznie wiersze błędów, czy nic.
 *
 * @param mode Tryb prezentacji wyjścia polecenia.
 * @param outcome Wynik wykonania polecenia obejmujący strumienie wyjścia.
 * @param failed Wartość prawda, gdy polecenie zakończyło się niepowodzeniem.
 * @returns Tekst wyjścia polecenia zgodny z trybem albo pusty napis.
 */
function outputPart(mode: OutputMode, outcome: SpawnOutcome, failed: boolean): string {
  if (mode === "none") return "";
  const stdout = cleanOutput(streamText(outcome.stdout, outcome.stdoutChars, outcome.stdoutPath));
  const stderr = cleanOutput(streamText(outcome.stderr, outcome.stderrChars, outcome.stderrPath));
  if (mode === "errors") return errorLines(stdout, stderr, failed);
  return [stdout, stderr === "" ? "" : "--- stderr ---\n" + stderr].filter((part) => part !== "").join("\n");
}

function fileLines(files: readonly ResultFile[]): string[] {
  const lines = files.slice(0, MAX_RESULT_FILES).map((file) => file.name + " " + humanSize(file.size));
  if (files.length > MAX_RESULT_FILES) lines.push("… +" + String(files.length - MAX_RESULT_FILES));
  return lines;
}

interface Finished {
  outcome: SpawnOutcome;
  stage: Stage;
  fetchError: string;
  trashed: string;
  changed: string;
  durationMs: number;
}

function noteLines(plan: RunPlan, done: Finished, missing: readonly string[]): string[] {
  const lines: string[] = [];
  if (missing.length > 0) lines.push("BRAK oczekiwanych plików: " + missing.join(", "));
  if (done.fetchError !== "") lines.push("UWAGA: pobranie wyników nie powiodło się (" + done.fetchError + "); katalog roboczy zostaje: " + done.stage.workDir);
  else if (plan.input.keep_work === true) lines.push("katalog roboczy: " + done.stage.workDir);
  if (done.trashed !== "") lines.push("poprzednia zawartość katalogu wyników w koszu sesji: " + done.trashed + " (Undo)");
  if (done.changed !== "") lines.push("zmiany poza katalogiem wyników: " + done.changed + " (Undo)");
  if (plan.limits.clamped.length > 0) lines.push("limit Operatora: " + plan.limits.clamped.join(", "));
  if (plan.note !== "") lines.push(plan.note);
  return lines;
}

function resultType(done: Finished, failed: boolean, missing: readonly string[]): "success" | "timeout" | "error" {
  if (done.outcome.timedOut || done.outcome.exitCode === 124) return "timeout";
  return failed || done.fetchError !== "" || missing.length > 0 ? "error" : "success";
}

/** Pusty katalog wyników założony domyślnie nie zostaje w katalogu roboczym; katalog wskazany w `results_dir` zostaje zawsze. */
function dropDefault(plan: RunPlan, done: Finished, files: readonly ResultFile[]): boolean {
  if (files.length > 0 || done.fetchError !== "" || (plan.input.results_dir ?? "").trim() !== "") return false;
  return dropEmptyResults(plan.resultsDir);
}

/**
 * Składa wynik narzędzia uruchomienia. Łączy wiersz stanu, wykaz plików wynikowych, uwagi oraz
 * wyjście polecenia i dołącza dane strukturalne opisujące zakończenie; przy ucięciu wyjścia
 * zachowywany jest jego początek i koniec.
 *
 * @param plan Dane uruchomienia ustalone przed startem polecenia.
 * @param done Dane zakończenia obejmujące wynik polecenia, czas i uwagi.
 * @returns Wynik narzędzia z tekstem, oznaczeniem błędu oraz danymi strukturalnymi.
 */
function report(plan: RunPlan, done: Finished): ToolResult {
  const files = listFiles(plan.resultsDir);
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  const missing = missingExpected(plan.input.expect_files ?? [], files);
  const failed = done.outcome.exitCode !== 0 || done.outcome.timedOut || done.outcome.stopped;
  const count = String(files.length) + " " + plural(files.length, "plik", "pliki", "plików") + (files.length === 0 ? "" : " " + humanSize(bytes));
  const dropped = dropDefault(plan, done, files);
  const head = statusWord(done.outcome, plan.timeoutS) + " · " + seconds(done.durationMs) + " · " + count + (dropped ? "" : " → " + plan.resultsDir);
  const output = outputPart(plan.input.output ?? "auto", done.outcome, failed);
  const type = resultType(done, failed, missing);
  const data = {
    type,
    exitCode: done.outcome.exitCode,
    signal: done.outcome.signal,
    durationMs: done.durationMs,
    bytes,
    stdoutPath: done.outcome.stdoutPath,
    stderrPath: done.outcome.stderrPath,
    resultsDir: dropped ? null : plan.resultsDir,
    files: files.slice(0, MAX_RESULT_FILES).map((file) => plan.resultsDir + "/" + file.name),
    missing,
    work: plan.name,
  };
  const lines = [head, ...fileLines(files), ...noteLines(plan, done, missing), ...(output === "" ? [] : [output])];
  return { text: lines.join("\n"), isError: type !== "success", keep: "both", data, exitCode: done.outcome.exitCode, signal: done.outcome.signal };
}

/**
 * Wykonuje przygotowane uruchomienie: zakłada katalog roboczy, uruchamia polecenie z raportowaniem
 * postępu, przenosi wyniki, usuwa katalog roboczy, finalizuje obserwację zmian odwracalnych
 * i składa wynik narzędzia.
 *
 * @param plan Dane uruchomienia ustalone przed startem polecenia.
 * @param context Kontekst narzędzia udostępniający zegar, zdarzenia, wykonanie poleceń oraz audyt.
 * @returns Wynik narzędzia opisujący zakończenie polecenia.
 * @sideeffect Zakłada i usuwa katalog roboczy, przenosi pliki wynikowe oraz zapisuje wpis audytu.
 */
async function perform(plan: RunPlan, context: ToolContext): Promise<ToolResult> {
  const settings = plan.access.settings;
  const started = context.clock.monotonicNow();
  const stage = await prepareStage(context, settings, plan.name, plan.files, plan.resultsDir, plan.timeoutS * 1000);
  context.delivery(plan.input.notify ?? "all");
  context.emit(stage.remote ? "wykonanie na " + settings.nexus : "wykonanie");
  const outcome = await execute(context, settings, stage, plan.input.command, plan.timeoutS, plan.limits, (_stream, line) => {
    const note = progressNote(plan.progress, line);
    if (note !== "") context.emit(note);
  });
  const trashed = plan.input.replace === true ? trashPrevious(context, plan.resultsDir) : "";
  const fetchError = await fetchResults(context, settings, stage, plan.input.keep_work === true, plan.timeoutS * 1000);
  if (plan.input.keep_work !== true && fetchError === "") await removeWork(context, settings, stage);
  const changed = plan.observation?.finish()?.id ?? "";
  context.audit({ event: "programs_run", exit: outcome.exitCode, remote: stage.remote });
  return report(plan, { outcome, stage, fetchError, trashed, changed, durationMs: context.clock.monotonicNow() - started });
}

async function permit(context: ToolContext, input: RunInput): Promise<void> {
  const decision = await context.permission({ tool: context.call.tool, sideEffects: "exec", input, target: input.command.slice(0, 500) });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na uruchomienie polecenia" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

/**
 * Realizuje narzędzie uruchomienia programu. Przeprowadza kontrole przed startem, które przy
 * niepowodzeniu kończą wywołanie bez uruchomienia polecenia, uzyskuje zgodę na wykonanie,
 * oczekuje na miejsce w kolejce zadań zasobochłonnych, a następnie wykonuje uruchomienie
 * i zwalnia miejsce po jego zakończeniu.
 *
 * @param input Parametry wywołania opisujące polecenie, pliki, limity oraz zachowanie.
 * @param context Kontekst narzędzia udostępniający środowisko, zgodę, zdarzenia oraz wykonanie
 *   poleceń.
 * @returns Wynik narzędzia opisujący zakończenie polecenia albo przyczynę odrzucenia przed
 *   startem.
 * @throws Błąd narzędzia, gdy kontrole przed startem albo udzielenie zgody zakończą się
 *   niepowodzeniem.
 * @sideeffect Zajmuje i zwalnia miejsce w kolejce zadań zasobochłonnych oraz wykonuje polecenie.
 */
async function programsRun(input: RunInput, context: ToolContext): Promise<ToolResult> {
  reviewCommand(input.command, context);
  const access = await openAccess(context);
  checkAssignment(access, input.command);
  const files = inputFiles(context, input.files ?? []);
  const progress = progressPattern(input.progress_regex);
  const gate = cardGate(access, context, input.command);
  if (gate.blocked !== null) return gate.blocked;
  const alarm = commandAlarm(input.command, input.intended ?? []);
  if (alarm.text !== "") return { text: alarm.text, isError: true, data: { type: "blocked" } };
  const name = runName(context);
  const resultsDir = resultsDirectory(context, input.results_dir, name, input.replace === true, access.settings.resultsDirectory);
  await permit(context, input);
  const granted = await HEAVY.acquire(access.settings.runParallel, context.signal, (position) => context.emit("w kolejce zadań ciężkich: " + String(position)));
  if (!granted) return { text: "STOP · zatrzymano przed uruchomieniem polecenia", isError: true, data: { type: "error" } };
  try {
    const observation = observeTargets(context, alarm.confirmed, input.command);
    return await perform({ input, access, files, resultsDir, name, timeoutS: input.timeout_s ?? 3600, progress, note: gate.note, observation, limits: runLimits(input, access.settings) }, context);
  } finally {
    HEAVY.release();
  }
}

/**
 * Definicja narzędzia uruchamiającego polecenia powłoki z programami katalogu. Narzędzie wykonuje
 * działania o skutkach ubocznych, należy do puli zadań programów i doręcza wynik samoczynnie po
 * zakończeniu polecenia.
 */
const runTool = defineTool<RunInput>({
  name: "ProgramsRun",
  title: "Uruchomienie programów katalogu",
  description:
    "Wykonuje polecenie bash z programami katalogu na serwerze programów; z innego serwera przesyła pliki wejściowe i pobiera wyniki. Pliki z `files` leżą w $INPUT_DIR, polecenie działa w $OUTPUT_DIR, " +
    "a zawartość $OUTPUT_DIR trafia do `results_dir`. Wynik (wiersz stanu z kodem wyjścia i czasem, pliki wynikowe z rozmiarami, początek i koniec wyjścia) jest doręczany samoczynnie po zakończeniu; " +
    "`notify` ogranicza zdarzenie wyniku, a postęp z `progress_regex` widać w zdarzeniach stanu. `expect_files` wymienia pliki, których brak oznacza błąd. Katalog wyników z zawartością wymaga `replace=true` " +
    "(poprzednia zawartość trafia do kosza sesji); pusty katalog domyślny jest usuwany. `max_mem_mb`, `max_cpu_s` i `nice` ograniczają zasoby polecenia. " +
    "Polecenie zmieniające albo usuwające pliki poza $OUTPUT_DIR jest wstrzymywane alarmem do potwierdzenia w `intended`. Program bez odczytanej karty wstrzymuje pierwsze wywołanie i zwraca kartę skróconą. " +
    "Zatrzymanie zadania kończy polecenie także na serwerze programów. " +
    "Odrzucane: programy spoza przydziału profilu, brak pliku wejściowego, ścieżka chroniona, polecenia czekające. Zwykłe polecenia systemu sesji (ls, git, edycja plików) wykonuje Bash.",
  sideEffects: "exec",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  keep: "both",
  pool: "programs",
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", minLength: 1, maxLength: 20000, description: "Polecenie bash wykonywane w $OUTPUT_DIR; pliki wejściowe leżą w $INPUT_DIR. Domyślnie brak (wymagany)." },
      files: { type: "array", maxItems: 100, items: { type: "string", minLength: 1 }, description: "Pliki lub katalogi udostępniane w $INPUT_DIR; nazwy muszą być różne. Domyślnie brak plików." },
      results_dir: { type: "string", maxLength: 4096, description: "Katalog, do którego trafia zawartość $OUTPUT_DIR. Domyślnie program-results/<nazwa uruchomienia> w katalogu roboczym (katalog zmienia DANACO_PROGRAMS_RESULTS_DIR)." },
      timeout_s: { type: "integer", minimum: 10, maximum: 86400, description: "Limit czasu polecenia w sekundach. Domyślnie 3600." },
      keep_work: { type: "boolean", description: "Zostawia katalog roboczy uruchomienia (input i output) po przeniesieniu wyników. Domyślnie false." },
      expect_files: { type: "array", maxItems: 50, items: { type: "string", minLength: 1 }, description: "Wzorce plików (`*`, `**`, `?`), które muszą powstać w results_dir; brak oznacza błąd z wykazem. Domyślnie brak." },
      replace: { type: "boolean", description: "Zezwala na katalog wyników z zawartością; poprzednia zawartość trafia do kosza sesji (Undo). Domyślnie false." },
      progress_regex: { type: "string", maxLength: 200, description: "Wyrażenie regularne wiersza postępu; grupa 1 liczbowa daje procent w zdarzeniach stanu. Domyślnie brak (ostatni wiersz wyjścia)." },
      output: { type: "string", enum: ["auto", "errors", "none"], description: "Wyjście polecenia w wyniku: auto (stdout i stderr), errors (wiersze błędów) albo none. Domyślnie auto." },
      intended: { type: "array", maxItems: 50, items: { type: "string", minLength: 1 }, description: "Cele spoza $OUTPUT_DIR wymienione w alarmie, potwierdzone jako zamierzone. Domyślnie brak." },
      max_mem_mb: { type: "integer", minimum: 0, description: "Limit pamięci wirtualnej polecenia w MB, nie większy od limitu Operatora; 0 oznacza limit Operatora. Domyślnie 0." },
      max_cpu_s: { type: "integer", minimum: 0, description: "Limit czasu CPU procesu polecenia w sekundach, nie większy od limitu Operatora; 0 oznacza limit Operatora. Domyślnie 0." },
      nice: { type: "integer", minimum: 0, maximum: 19, description: "Obniżenie priorytetu polecenia (nice), nie mniejsze od wartości Operatora. Domyślnie 0." },
      notify: { type: "string", enum: ["all", "error", "none"], description: "Zdarzenie wyniku uruchomionego polecenia: all, error (tylko wynik z błędem) albo none (wynik wyłącznie w pliku sesji i w Work); odrzucenia przed uruchomieniem są doręczane zawsze. Domyślnie all." },
    },
    required: ["command"],
    additionalProperties: false,
  },
  run: programsRun,
});

export { runTool };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
