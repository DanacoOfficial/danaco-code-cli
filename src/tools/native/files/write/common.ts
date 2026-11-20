// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/write/common (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi wspólne definicje i funkcje narzędzi zapisu programu files:
//   odczyt ustawień zapisu, wczytanie pliku z poszanowaniem kontroli dostępu, kontrolę
//   świeżości i praw zapisu, uzyskanie zgody na skutek uboczny, zapis przez warstwę
//   bezpieczeństwa z alarmem i wycofaniem, szeregowanie zmian tych samych plików oraz
//   składanie wyników i różnic. Definiuje też parametry schematu wspólne narzędziom zapisu.
// Zależności: moduły `node:fs` i `node:path`, klasa błędu, kontrola roli oraz typy z sektora
//   rdzenia narzędzi, funkcje bezpieczeństwa i analizy zmian z programu bezpieczeństwa oraz
//   moduł `pycheck` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, posix, resolve, sep } from "node:path";
import { ToolError, hasOperatorRole } from "../../core/index.ts";
import type { EnvSource, JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { OUTSIDE_ELEMENTS, WHOLE_STRUCTURE, analyzeImpact, applyChanges, checkSyntax, decodeText, describeProblem, detectEol, lineChanges, newProblems, openSafety, sha256, splitLines } from "../../safety/index.ts";
import type { AlarmGroup, ChangeOutcome, ChangeRequest, Eol, FileChange, FileEdit, OperationRecord, SyntaxProblem } from "../../safety/index.ts";
import { syntaxRunner } from "./pycheck.ts";
import { isRemoteWrite, loadRemoteFile, parentExistsRemote, prefetchRemote, readOnlyRemote, remoteCommit } from "./remote.ts";

/** Poziom kontroli składni po zapisie: wyłączony, ostrzegawczy albo odrzucający zmianę z nowym błędem. */
type ValidateMode = "off" | "warn" | "reject";
/** Postać różnicy w wyniku: brak, podsumowanie liczbowe albo pełna różnica. */
type DiffMode = "none" | "stat" | "unified";
/** Poziom szczegółowości wyniku narzędzia zapisu. */
type Verbosity = "quiet" | "normal" | "verbose";

/** Ustawienia Operatora narzędzi zapisu (`DANACO_TOOLS_FILES_WRITE_<NAZWA>`). */
interface WriteSettings {
  scope: string[];
  /** Zapis poza korzeniami odrzucany bez pytania o zgodę (`SCOPE_MODE=deny`). */
  scopeStrict: boolean;
  validateFloor: ValidateMode;
  requireRead: boolean;
  maxBytes: number;
  maxEdits: number;
  massMaxFiles: number;
  /** Liczba elementów, powyżej której `replace_all` jednym krokiem bez celu wymaga potwierdzenia elementów. */
  massElements: number;
  diffLines: number;
}

/** Plik wczytany jednym odczytem: treść bez znacznika BOM oraz cechy stylu potrzebne do zachowania przy zapisie. */
interface LoadedFile {
  path: string;
  exists: boolean;
  text: string;
  sha256: string | null;
  marked: boolean;
  eol: Eol;
  mode: number | null;
}

/** Rejestr odczytów sesji udostępniany przez narzędzie Read (usługa `reads`). */
interface ReadLedger {
  seen(path: string): string | null;
  note(path: string, sha256: string): void;
}

/** Diagnostyka pliku z serwera języka (usługa `lsp`). */
interface DiagnosticsProvider {
  diagnostics(path: string): Promise<SyntaxProblem[]>;
}

/** Żądanie zapisu przez warstwę bezpieczeństwa: opis, zmiany plików, stan sprzed zmiany oraz parametry kontroli. */
interface CommitRequest {
  summary: string;
  edits: FileEdit[];
  /** Treść sprzed zmiany według ścieżki; `null` oznacza brak pliku. */
  before: ReadonlyMap<string, string | null>;
  intended?: readonly string[] | undefined;
  validate: ValidateMode;
  preview: boolean;
  extra?: readonly AlarmGroup[];
  targetLabel?: string;
}

/** Wynik zapisu przez warstwę bezpieczeństwa: rezultat operacji oraz ostrzeżenia kontroli składni. */
interface CommitResult {
  outcome: ChangeOutcome;
  warnings: string[];
}

const PREFIX = "DANACO_TOOLS_FILES_WRITE_";
const VALIDATE_ORDER: readonly ValidateMode[] = ["off", "warn", "reject"];
const BYTE_ORDER_MARK = "\uFEFF";
/** Liczba początkowych znaków skrótu sha256 prezentowanych w wynikach narzędzi zapisu. */
const SHA_SHOWN = 12;

/** Parametr schematu wymieniający elementy spoza celu potwierdzone jako zamierzone. */
const INTENDED: JsonSchemaProperty = {
  type: "array",
  items: { type: "string", minLength: 1 },
  maxItems: 200,
  description: "Elementy spoza celu wymienione w alarmie, potwierdzone jako zamierzone (ścieżka elementu albo plik::ścieżka). Domyślnie brak.",
};
/** Parametr schematu podający oczekiwany skrót sha256 pliku warunkujący przyjęcie zmiany. */
const EXPECT_SHA: JsonSchemaProperty = { type: "string", pattern: "^[0-9a-fA-F]{8,64}$", description: "Oczekiwany sha256 pliku (8–64 znaki szesnastkowe); niezgodny odrzuca zmianę. Domyślnie brak." };
/** Parametr schematu wybierający poziom kontroli składni po zapisie. */
const VALIDATE: JsonSchemaProperty = {
  type: "string",
  enum: ["off", "warn", "reject"],
  description: "Kontrola składni po zapisie (JSON, YAML, TOML, XML, kod): off, warn albo reject (nowy błąd wycofuje zapis). Domyślnie reject.",
};
/** Parametr schematu wybierający postać różnicy w wyniku. */
const DIFF: JsonSchemaProperty = { type: "string", enum: ["none", "stat", "unified"], description: "Różnica w wyniku: none, stat albo unified. Domyślnie stat (unified przy dry_run=true)." };
/** Parametr schematu wybierający poziom szczegółowości wyniku. */
const VERBOSITY: JsonSchemaProperty = { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal." };
/** Parametr schematu włączający zwrot różnicy bez zapisu pliku. */
const DRY_RUN: JsonSchemaProperty = { type: "boolean", description: "Zwraca różnicę bez zapisu. Domyślnie false." };
/** Parametr schematu podający identyfikator planu zmiany uzyskany z podglądu. */
const PLAN_ID: JsonSchemaProperty = { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu (plan-N). Domyślnie brak (wymagany)." };

function positive(env: EnvSource, name: string, fallback: number): number {
  const value = Number(env[PREFIX + name] ?? "");
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/**
 * Czyta ustawienia narzędzi zapisu ze zmiennych środowiskowych o przedrostku `DANACO_TOOLS_FILES_WRITE_`,
 * uzupełniając wartościami domyślnymi każde ustawienie nieokreślone lub niepoprawne.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Kompletny zbiór ustawień narzędzi zapisu.
 */
function readWriteSettings(env: EnvSource): WriteSettings {
  const floor = env[PREFIX + "VALIDATE"];
  return {
    scope: (env[PREFIX + "SCOPE"] ?? "").split(":").filter((root) => root !== ""),
    scopeStrict: (env[PREFIX + "SCOPE_MODE"] ?? "").toLowerCase() === "deny",
    validateFloor: floor === "warn" || floor === "reject" ? floor : "off",
    requireRead: !["0", "false", "off"].includes((env[PREFIX + "REQUIRE_READ"] ?? "1").toLowerCase()),
    maxBytes: positive(env, "MAX_BYTES", 8 * 1024 * 1024),
    maxEdits: positive(env, "MAX_EDITS", 200),
    massMaxFiles: positive(env, "MASS_MAX_FILES", 500),
    massElements: positive(env, "MASS_ELEMENTS", 3),
    diffLines: positive(env, "DIFF_LINES", 6),
  };
}

/** Poziom kontroli po zapisie: wartość agenta podniesiona do minimum ustawionego przez Operatora. */
function validateMode(input: Record<string, unknown>, settings: WriteSettings): ValidateMode {
  const asked = input["validate"] === "off" || input["validate"] === "warn" ? input["validate"] : "reject";
  return VALIDATE_ORDER.indexOf(asked) >= VALIDATE_ORDER.indexOf(settings.validateFloor) ? asked : settings.validateFloor;
}

/**
 * Zwraca usługę opcjonalną kontekstu wywołania o podanej nazwie albo wartość `null`, gdy jest niedostępna.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param name Nazwa usługi.
 * @returns Usługa żądanego typu albo wartość `null`, gdy usługa nie jest dostępna.
 */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch {
    return null;
  }
}

/** Wczytuje plik po kontroli strażnicą; plik nieistniejący daje pustą treść i `exists: false`. */
function loadFile(context: ToolContext, rawPath: unknown, settings: WriteSettings, access: "read" | "write" = "write"): LoadedFile {
  if (isRemoteWrite(context)) return loadRemoteFile(context, rawPath, settings, access);
  const path = context.guard.check(access, rawPath, context.cwd);
  if (!existsSync(path)) return { path, exists: false, text: "", sha256: null, marked: false, eol: "\n", mode: null };
  const stat = statSync(path);
  if (stat.isDirectory()) throw new ToolError("is_directory", "Ścieżka jest katalogiem: " + path + ".");
  if (stat.size > settings.maxBytes) throw new ToolError("too_large", "Plik ma " + String(stat.size) + " B, limit zmiany to " + String(settings.maxBytes) + " B: " + path + ".");
  const bytes = readFileSync(path);
  const decoded = decodeText(bytes);
  if (decoded === null) throw new ToolError("binary", "Plik nie jest tekstem UTF-8: " + path + ".");
  const marked = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const text = decoded.startsWith(BYTE_ORDER_MARK) ? decoded.slice(1) : decoded;
  return { path, exists: true, text, sha256: sha256(bytes), marked, eol: detectEol(text), mode: stat.mode & 0o7777 };
}

/** Treść do zapisu: znacznik BOM istniejącego pliku przywraca warstwa bezpieczeństwa, więc treść idzie bez znacznika i przechodzi pełną kontrolę po zapisie. */
function contentFor(file: LoadedFile, text: string): string {
  return file.marked && text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
}

/** Kontrola świeżości: zgodny `expect_sha256` albo odczyt pliku w sesji zgodny z bieżącą treścią. */
function checkFresh(context: ToolContext, file: LoadedFile, expect: unknown, settings: WriteSettings): void {
  if (!file.exists || file.sha256 === null) {
    if (typeof expect === "string") throw new ToolError("stale", "Plik nie istnieje, a podano expect_sha256: " + file.path + ".");
    return;
  }
  if (typeof expect === "string") {
    if (file.sha256.startsWith(expect.toLowerCase())) return;
    throw new ToolError("stale", "Plik ma sha256 " + file.sha256.slice(0, SHA_SHOWN) + ", oczekiwano " + expect + ": " + file.path + ".", "Odczytaj aktualną treść pliku.");
  }
  const ledger = optionalService<ReadLedger>(context, "reads");
  if (ledger === null || !settings.requireRead) return;
  const seen = ledger.seen(file.path);
  if (seen === null) throw new ToolError("not_read", "Plik nie został odczytany w tej sesji: " + file.path + ".", "Odczytaj plik narzędziem Read albo podaj expect_sha256.");
  if (seen !== file.sha256) throw new ToolError("stale", "Plik zmienił się po odczycie: " + file.path + ".", "Odczytaj aktualną treść pliku.");
}

function outsideScope(path: string, settings: WriteSettings): boolean {
  if (settings.scope.length === 0) return false;
  return !settings.scope.some((root) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep));
}

/** Czy istniejący plik nie ma prawa zapisu dla żadnego konta: zapis przez plik tymczasowy ominąłby to oznaczenie. */
function readOnly(path: string): boolean {
  try {
    const stat = statSync(path);
    return stat.isFile() && (stat.mode & 0o222) === 0;
  } catch {
    return false;
  }
}

/** Zgoda Code CLI przed skutkiem ubocznym; zapis poza korzeniami zapisu Operatora jest oznaczony w prośbie. */
async function requireWrite(context: ToolContext, paths: readonly string[], settings: WriteSettings): Promise<void> {
  const locked = isRemoteWrite(context) ? readOnlyRemote(context, paths) : paths.filter(readOnly);
  if (locked.length > 0) throw new ToolError("read_only", "Plik jest oznaczony tylko do odczytu: " + locked.join(", ") + ".", "Zmiana pliku bez prawa zapisu wymaga jego nadania (chmod u+w) poleceniem terminala.");
  const outside = paths.filter((path) => outsideScope(path, settings));
  if (outside.length > 0 && settings.scopeStrict && !hasOperatorRole(context)) throw new ToolError("outside_scope", "Zapis poza korzeniami zapisu Operatora: " + outside.join(", ") + ".", "Dozwolone korzenie: " + settings.scope.join(", ") + ".");
  const decision = await context.permission({
    tool: context.call.tool,
    sideEffects: "write",
    input: { paths: [...paths], outside_scope: outside.length > 0 },
    target: outside[0] ?? paths[0] ?? "",
  });
  if (decision.behavior === "allow") return;
  const where = outside.length > 0 ? " (poza korzeniami zapisu: " + outside.join(", ") + ")" : "";
  throw new ToolError("permission_denied", "Brak zgody na zapis" + where + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

function requireParent(path: string, create: boolean, context?: ToolContext): void {
  if (create || (context !== undefined && isRemoteWrite(context) ? parentExistsRemote(context, path) : existsSync(dirname(path)))) return;
  throw new ToolError("not_found", "Brak katalogu nadrzędnego: " + dirname(path) + ".", "Podaj mkdir_parents=true.");
}

async function syntaxWarnings(context: ToolContext, request: CommitRequest): Promise<string[]> {
  const runner = syntaxRunner(context);
  const lines: string[] = [];
  for (const edit of request.edits) {
    if (edit.content === null) continue;
    const before = request.before.get(edit.path) ?? null;
    const [known, found] = await Promise.all([before === null ? [] : checkSyntax(edit.path, before, runner), checkSyntax(edit.path, edit.content, runner)]);
    for (const problem of newProblems(known, found)) lines.push(describeProblem(edit.path, problem));
  }
  return lines;
}

function stripMark(edit: FileEdit): FileEdit {
  return edit.content !== null && edit.content.startsWith(BYTE_ORDER_MARK) ? { ...edit, content: edit.content.slice(1) } : edit;
}

/** Zapis nowej treści zaczynającej się znacznikiem BOM w pliku bez znacznika: analiza wpływu i kontrola składni na treści bez znacznika, zapis ze znacznikiem. */
async function applyMarked(context: ToolContext, base: ChangeRequest, request: CommitRequest): Promise<ChangeOutcome> {
  const changes = openSafety(context).changes;
  const plain = base.edits.map(stripMark);
  const checked = await applyChanges(changes, { ...base, edits: plain, preview: true });
  if (checked.status !== "preview" || request.preview) return checked;
  const problems = request.validate === "reject" ? await syntaxWarnings(context, { ...request, edits: plain }) : [];
  if (problems.length > 0) return { ...checked, status: "rolled_back", text: "ODRZUCONO przed zapisem: zmiana wprowadza nowy błąd, pliki bez zmian.\n" + problems.map((row) => "  " + row).join("\n") };
  const edits = base.edits.map((edit) => {
    const before = request.before.get(edit.path) ?? null;
    if (edit.content === null || before === null) return edit;
    return { ...edit, target: [OUTSIDE_ELEMENTS, WHOLE_STRUCTURE, ...analyzeImpact({ path: edit.path, before, after: edit.content }).touched.map((item) => item.path)] };
  });
  return applyChanges(changes, { ...base, edits, verify: false });
}

const FILE_QUEUES = new Map<string, Promise<void>>();
/** Chwila rozpoczęcia wywołania oraz ostatni zapis pliku przez narzędzia tej sesji (chwila i wywołanie). */
const ENTERED = new WeakMap<ToolContext, number>();
const WRITTEN = new Map<string, { at: number; wall: number; call: string }>();

/**
 * Zapis całej treści odrzucany, gdy inne wywołanie zmieniło plik po przyjęciu tego wywołania: treść została wyliczona
 * ze stanu sprzed tamtej zmiany i po cichu by ją cofnęła. Zmiany fragmentów (Edit) są wyliczane od nowa na bieżącej treści.
 */
function requireUnraced(context: ToolContext, path: string): void {
  const last = WRITTEN.get(path);
  if (last === undefined || last.call === context.call.id) return;
  const accepted = context.work.get(context.call.id)?.acceptedAt ?? Number.POSITIVE_INFINITY;
  if (last.at <= (ENTERED.get(context) ?? Number.POSITIVE_INFINITY) && last.wall <= accepted) return;
  throw new ToolError("stale", "Plik został zmieniony przez równoległe wywołanie " + last.call + " po przyjęciu tego zapisu: " + path + ".", "Zapis nie został wykonany; odczytaj aktualną treść pliku i powtórz zmianę.");
}

async function queued<T>(path: string, run: () => Promise<T>): Promise<T> {
  const previous = FILE_QUEUES.get(path) ?? Promise.resolve();
  const current = previous.then(run);
  const settled = current.then(
    () => undefined,
    () => undefined,
  );
  FILE_QUEUES.set(path, settled);
  try {
    return await current;
  } finally {
    if (FILE_QUEUES.get(path) === settled) FILE_QUEUES.delete(path);
  }
}

/**
 * Wykonuje zmiany tych samych plików po kolei: równoległe wywołania zmieniające jeden plik liczą nową treść
 * z treści zapisanej przez poprzednie wywołanie, więc żadna zmiana nie ginie. Pliki są zajmowane w stałej kolejności.
 */
function serialized<T>(context: ToolContext, rawPaths: readonly unknown[], run: () => Promise<T>): Promise<T> {
  if (!ENTERED.has(context)) ENTERED.set(context, performance.now());
  const remote = isRemoteWrite(context);
  const paths = [...new Set(rawPaths.filter((path): path is string => typeof path === "string").map((path) => (remote ? posix.resolve(context.cwd, path) : resolve(context.cwd, path))))].sort();
  // Cel zdalny: stan plików odczytuje się raz przed przygotowaniem zmiany, więc dalsza logika zapisu pozostaje wspólna.
  const prepared = remote ? async (): Promise<T> => (await prefetchRemote(context, rawPaths, readWriteSettings(context.env).maxBytes), run()) : run;
  return paths.reduceRight<() => Promise<T>>((inner, path) => () => queued(path, inner), prepared)();
}

/** Zapis przez warstwę bezpieczeństwa: alarm przed zapisem, transakcja, kontrola po zapisie z wycofaniem, aktualizacja rejestru odczytów. */
async function commit(context: ToolContext, request: CommitRequest): Promise<CommitResult> {
  const lsp = optionalService<DiagnosticsProvider>(context, "lsp");
  const base: ChangeRequest = {
    tool: context.call.tool,
    summary: request.summary,
    edits: request.edits,
    preview: request.preview,
    verify: request.validate === "reject",
    runner: syntaxRunner(context),
    ...(request.intended === undefined ? {} : { intended: request.intended }),
    ...(request.extra === undefined ? {} : { extra: request.extra }),
    ...(request.targetLabel === undefined ? {} : { targetLabel: request.targetLabel }),
    ...(lsp === null ? {} : { diagnose: (path: string) => lsp.diagnostics(path) }),
    expected: request.before,
  };
  if (isRemoteWrite(context)) return remoteCommitted(context, request);
  const marked = request.edits.some((edit) => edit.content !== null && edit.content.startsWith(BYTE_ORDER_MARK));
  const outcome = marked ? await applyMarked(context, base, request) : await applyChanges(openSafety(context).changes, base);
  if (outcome.status !== "applied") return { outcome, warnings: [] };
  const ledger = optionalService<ReadLedger>(context, "reads");
  for (const file of outcome.operation?.files ?? []) {
    WRITTEN.set(file.path, { at: performance.now(), wall: context.clock.now(), call: context.call.id });
    if (ledger !== null && file.afterHash !== null) ledger.note(file.path, file.afterHash);
  }
  return { outcome, warnings: request.validate === "warn" ? await syntaxWarnings(context, request) : [] };
}

/** Zapis na celu zdalnym: wynik transportu uzupełniony o wpisy rejestru odczytów, jak po zapisie lokalnym. */
async function remoteCommitted(context: ToolContext, request: CommitRequest): Promise<CommitResult> {
  const result = await remoteCommit(context, request);
  if (result.outcome.status !== "applied") return result;
  const ledger = optionalService<ReadLedger>(context, "reads");
  for (const file of result.outcome.operation?.files ?? []) {
    WRITTEN.set(file.path, { at: performance.now(), wall: context.clock.now(), call: context.call.id });
    if (ledger !== null && file.afterHash !== null) ledger.note(file.path, file.afterHash);
  }
  return result;
}

/** Zakres zmienionych wierszy nowej treści w postaci `:od-do`; pusty napis, gdy brak różnic. */
function changedRange(before: string, after: string): string {
  const changes = lineChanges(splitLines(before), splitLines(after));
  const first = changes[0];
  const last = changes[changes.length - 1];
  if (first === undefined || last === undefined) return "";
  const from = first.bStart + 1;
  const to = Math.max(from, last.bEnd);
  return from === to ? ":" + String(from) : ":" + String(from) + "-" + String(to);
}

/** Wiersz rozstrzygający wyniku: `OK ścieżka:od-do +N -M sha=… op=op-N`. */
function okLine(file: FileChange, operation: OperationRecord, range = ""): string {
  const hash = file.afterHash === null ? "" : " sha=" + file.afterHash.slice(0, SHA_SHOWN);
  return "OK " + file.path + range + " +" + String(file.added) + " -" + String(file.removed) + hash + " op=" + operation.id;
}

/** Najwyżej `max` wierszy różnicy z numerami wierszy; nadmiar wskazuje plik różnicy operacji w katalogu sesji. */
function diffSample(before: string, after: string, max: number, diffPath: string | null): string[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const all: string[] = [];
  for (const change of lineChanges(a, b)) {
    for (let row = change.aStart; row < change.aEnd; row += 1) all.push("-" + String(row + 1) + " " + (a[row] ?? ""));
    for (let row = change.bStart; row < change.bEnd; row += 1) all.push("+" + String(row + 1) + " " + (b[row] ?? ""));
  }
  if (all.length <= max) return all;
  return [...all.slice(0, max), "… jeszcze " + String(all.length - max) + " wierszy różnicy" + (diffPath === null ? "" : ": " + diffPath)];
}

/** Wynik operacji niezakończonej zapisem: alarm, wycofanie, podgląd albo brak zmian. */
function outcomeResult(result: CommitResult, label: string): ToolResult {
  const { outcome } = result;
  if (outcome.status === "preview") return { text: "PODGLĄD " + label + "\n" + outcome.diff, data: { status: outcome.status } };
  if (outcome.status === "unchanged") return { text: "OK " + label + " bez zmian", data: { status: outcome.status } };
  const data = { status: outcome.status, operation: outcome.operation?.id ?? null, problems: outcome.problems, impact: outcome.impact };
  return { text: outcome.text, isError: true, data };
}

/** Wspólny przedrostek katalogów ścieżek zakończony separatorem; pusty napis, gdy brak wspólnego katalogu. */
function commonRoot(paths: readonly string[]): string {
  const first = paths[0];
  if (first === undefined) return "";
  let root = dirname(first) + sep;
  while (root !== sep && !paths.every((path) => path.startsWith(root))) root = dirname(root.slice(0, -1)) + sep;
  return root === sep + sep ? sep : root;
}

/**
 * Zamienia wartość wejściową na listę napisów, gdy jest tablicą, albo zwraca brak listy.
 *
 * @param value Surowa wartość wejściowa.
 * @returns Lista napisów albo wartość `undefined`, gdy wartość nie jest tablicą.
 */
function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.map(String) : undefined;
}

export { BYTE_ORDER_MARK, DIFF, DRY_RUN, EXPECT_SHA, INTENDED, PLAN_ID, VALIDATE, VERBOSITY };
export { changedRange, checkFresh, commit, commonRoot, diffSample, loadFile, okLine, optionalService, outcomeResult, readWriteSettings, requireParent, requireUnraced, requireWrite, serialized, stringList, validateMode, contentFor };
export type { CommitRequest, CommitResult, DiagnosticsProvider, DiffMode, LoadedFile, ReadLedger, ValidateMode, Verbosity, WriteSettings };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
