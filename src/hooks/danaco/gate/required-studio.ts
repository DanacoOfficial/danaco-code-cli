// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hooka `dcc_studio_mandatory_hook` (grupa RESOURCES): studio projektowe. Praca wizualna poza
// studiem przechodzi z informacją, a pobranie wyników sandboxu bez obejrzenia bieżącego arkusza
// podglądu kończy się odmową. Tryb `after` zalicza obejrzany arkusz. Port
// `gate/required_studio.py`.

import { chmodSync, closeSync, openSync, readSync, renameSync, writeSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS, pythonSplitLines, pythonStrip } from "../python-format.ts";
import { realPath, safeName } from "../state.ts";
import { pythonDumps } from "../work-mode/python-value.ts";
import type { PyValue } from "../work-mode/python-value.ts";
import { invocations, makeDirectories, randomTemporaryName, segments, withoutHeredocs } from "./programs-hook.ts";
import type { GateDeps } from "./programs-hook.ts";
import {
  absolutePath,
  baseName,
  codePointSlice,
  compareText,
  dirName,
  eventValue,
  globPattern,
  isDict,
  isDirectory,
  isFile,
  isOsError,
  isValueError,
  joinPaths,
  loadJson,
  pyEquals,
  pyGet,
  pyIndex,
  pyIter,
  pyStr,
  pyTruthy,
  splitExtension,
} from "./python.ts";
import { REDIRECT, groupsFromContent, minorFix, moveTargets, neutralPath, pathException, reviewConfiguration }
  from "./required-review.ts";
import {
  CLIENT_NAME,
  CLIENT_NAMES,
  STUDIO_VM_POOL,
  StudioBudget,
  accountSessions,
  inApplicationProject,
  inWorkingDirectory,
  jsonFromResult,
  runClient,
  sessionTask,
  studioConfiguration,
  studioInvocations,
  taskPrefix,
} from "./studio-sessions.ts";
import type { StudioDeps, StudioInvocation } from "./studio-sessions.ts";

// --- Zmienne i stałe ---
/** Grupa zmiennych SESSIONS: katalog sesji kont i katalog użytkowników z sesjami. */
const SESSIONS = defineGroup("SESSIONS", {
  ROOT: { kind: "optional" },
  USERS: { kind: "optional" },
});

/** Podkatalog stanu w katalogu sesji. */
const STUDIO_STATE_DIRECTORY = "hook-state";

/** Plik stanu obejrzanych arkuszy. */
const STUDIO_STATE_FILE = "obejrzane-arkusze-studia.json";

/** Narzędzia zapisu plików sesji. */
const STUDIO_WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Narzędzia zapisu serwerów MCP (ostatni człon nazwy narzędzia). */
const STUDIO_MCP_WRITE_TOOLS = new Set(["Write", "Edit", "NotebookEdit", "danaco_write", "danaco_edit",
  "danaco_notebook_edit"]);

/** Narzędzia poleceń powłoki i uruchamiania programów. */
const STUDIO_COMMAND_TOOLS = /^(Bash|mcp__.*danaco_programs_run|mcp__Danaco__(Bash|PowerShell|ProgramsRun))(?=\n?$)/;

/** Narzędzie pobrania wyników sandboxu studia. */
const STUDIO_GET_TOOL = /^(mcp__danaco-vm-design-studio__get|mcp__Danaco__VmDesignStudioGet)(?=\n?$)/;

/** Cel przekierowania w cudzysłowie. */
const QUOTED_TARGET = new RegExp(
  `(>>?|(?<![${PYTHON_WORD_CLASS}])tee(?:[${PYTHON_SPACE_CLASS}]+-a)?)[${PYTHON_SPACE_CLASS}]*(['"])([^'"]*)\\2`,
  "gu",
);

/** Treść w apostrofach albo cudzysłowie. */
const QUOTED_TEXT = /'[^']*'|"[^"]*"/g;

/** Nazwa pliku arkusza podglądu z identyfikatorem w grupie pierwszej. */
const SHEET = /^studio-arkusz-([A-Za-z0-9_.-]+)\.png(?=\n?$)/;

/** Początek pliku PNG. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Największa liczba zapamiętanych arkuszy. */
const MAX_REMEMBERED_SHEETS = 200;

/** Błędy klienta oznaczające brak arkusza. */
const ERRORS_WITHOUT_SHEET = ["brak arkusza", "nieznana operacja", "jeszcze nie powstał"];

/** Zastępczy przedrostek zadania, gdy identyfikator sesji jest nieznany. */
const UNKNOWN_PREFIX = "<8 znaków identyfikatora sesji>";

/** Początek nazwy katalogu sesji z datą. */
const DATED_DIRECTORY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-/;

// --- Zależności i wyniki ---
/** Zależności hooka studia: zależności bram i modułu studia, nazwa serwera i katalog tymczasowy. */
interface RequiredStudioDeps extends GateDeps, StudioDeps {
  nodename: string;
  systemTemporaryDirectory: string;
}

/** Kontekst jednego uruchomienia: zależności, zegar budżetu i konfiguracje. */
interface StudioRun {
  deps: RequiredStudioDeps;
  budget: StudioBudget;
}

/** Czy narzędzie zapisuje plik. */
function writesFile(tool: string): boolean {
  const last = tool.includes("__") ? tool.slice(tool.lastIndexOf("__") + 2) : tool;
  return STUDIO_WRITE_TOOLS.has(tool) || (tool.startsWith("mcp__") && STUDIO_MCP_WRITE_TOOLS.has(last));
}

/** Odmowa PreToolUse z banerami zapamiętanych par komunikatów. */
function studioRefusal(messages: HookMessages, reason: string): HookRun {
  return answered(messages.attachOfficial({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  }));
}

/** Informacja PreToolUse: kontekst dla modelu i baner z zapamiętanych par. */
function inform(messages: HookMessages, text: string): HookRun {
  return answered(messages.attachOfficial({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text } }));
}

// --- Stan obejrzanych arkuszy ---
/** Katalog sesji kont: `DANACO_SESSIONS_ROOT` albo `/<serwer>/danaco-users/sessions`. */
function sessionsRoot(deps: RequiredStudioDeps): string {
  return readGroup(SESSIONS, deps.env).ROOT || `/${deps.nodename}/danaco-users/sessions`;
}

/** Katalogi sesji o podanym początku identyfikatora we wszystkich układach katalogów kont. */
function sessionDirectoryCandidates(deps: RequiredStudioDeps, id8: string): string[] {
  const values = readGroup(SESSIONS, deps.env);
  const root = sessionsRoot(deps).replace(/\/+$/, "");
  const users = values.USERS || dirName(root);
  const accounts = values.ROOT ? "" : `/${deps.nodename}/danaco-cache/accounts/*/sessions/*`;
  const bases = [`${root}/*`, `${users}/*/sessions/*`, `${users}/*/*/sessions/*`, ...(accounts ? [accounts] : [])];
  const result: string[] = [];
  for (const base of bases) {
    for (const middle of ["", "*/"]) {
      for (const sub of ["", "*/subagents/"]) {
        for (const candidate of globPattern(`${base}/${middle}${sub}*-${id8}`)) {
          const real = realPath(candidate);
          if (DATED_DIRECTORY.test(baseName(candidate)) && isDirectory(candidate) && !result.includes(real)) result.push(real);
        }
      }
    }
  }
  return result.sort(compareText);
}

/** Katalog sesji o podanym identyfikatorze (plik `session.json`) albo null. */
function sessionDirectory(deps: RequiredStudioDeps, sessionId: string): string | null {
  for (const directory of sessionDirectoryCandidates(deps, codePointSlice(sessionId, 0, 8))) {
    let data: unknown;
    try {
      data = loadJson(joinPaths(directory, "session.json"));
    } catch (error) {
      if (isOsError(error) || isValueError(error)) continue;
      throw error;
    }
    if (pyEquals(pyGet(data, "session_id"), sessionId)) return directory;
  }
  return null;
}

/** Plik stanu obejrzanych arkuszy: w katalogu sesji albo w katalogu tymczasowym systemu. */
function studioStateFile(deps: RequiredStudioDeps, sessionId: string): string {
  const directory = sessionId ? sessionDirectory(deps, sessionId) : null;
  if (directory) return joinPaths(directory, STUDIO_STATE_DIRECTORY, STUDIO_STATE_FILE);
  return joinPaths(deps.systemTemporaryDirectory, `danaco-${STUDIO_STATE_DIRECTORY}`,
    `${safeName(sessionId)}-${STUDIO_STATE_FILE}`);
}

/** Obejrzane arkusze sesji; nieczytelny stan daje pustą listę. */
function viewedSheets(deps: RequiredStudioDeps, sessionId: string): string[] {
  let sheets: unknown;
  try {
    sheets = pyGet(loadJson(studioStateFile(deps, sessionId)), "arkusze", []);
  } catch (error) {
    if (isOsError(error) || isValueError(error) || (error instanceof Error && error.name === "AttributeError")) return [];
    throw error;
  }
  return pyIter(sheets).map((sheet) => pyStr(sheet));
}

/** Zapisuje obejrzany arkusz (ostatnie 200) przez plik tymczasowy z prawami 0660. */
function saveViewed(deps: RequiredStudioDeps, sessionId: string, sheetId: string): void {
  const target = studioStateFile(deps, sessionId);
  const sheets = [...viewedSheets(deps, sessionId).filter((sheet) => sheet !== sheetId), sheetId];
  makeDirectories(dirName(target), 0o2770);
  const temporary = joinPaths(dirName(target), ".zapis-" + (deps.temporaryName ?? randomTemporaryName)());
  const descriptor = openSync(temporary, "wx", 0o600);
  try {
    writeSync(descriptor, pythonDumps({ arkusze: sheets.slice(-MAX_REMEMBERED_SHEETS) }, false, false), null, "utf8");
  } finally {
    closeSync(descriptor);
  }
  chmodSync(temporary, 0o660);
  renameSync(temporary, target);
}

/** Pierwsze bajty pliku. */
function fileHead(path: string, length: number): Buffer {
  const descriptor = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    const read = readSync(descriptor, buffer, 0, length, null);
    return buffer.subarray(0, read);
  } finally {
    closeSync(descriptor);
  }
}

/** Tryb after: odczyt pliku arkusza podglądu zalicza jego obejrzenie. */
function studioModeAfter(deps: RequiredStudioDeps, event: Record<string, unknown>): HookRun {
  const inputValue = pyGet(event, "tool_input");
  const input = pyTruthy(inputValue) ? inputValue : {};
  const filePath = pyGet(input, "file_path");
  const chosen = pyTruthy(filePath) ? filePath : pyGet(input, "path");
  const path = pyStr(pyTruthy(chosen) ? chosen : "");
  const match = SHEET.exec(baseName(path));
  if (!match || !isFile(path)) return passed();
  if (!fileHead(path, PNG.length).equals(PNG)) return passed();
  saveViewed(deps, pyStr(pyGet(event, "session_id", "")), match[1] as string);
  return passed();
}

// --- Klient studia ---
/** Czy sesja ma otwarty sandbox studia; null, gdy nie da się tego ustalić. */
function studioSessionOpen(run: StudioRun, sessionId: string): boolean | null {
  if (!taskPrefix(sessionId)) return null;
  const open = accountSessions(run.deps, run.budget, undefined, sessionId);
  return open === null ? null : open.length > 0;
}

/**
 * Informacja dla `design-studio start` z zadaniem spoza sesji; pusty napis, gdy polecenie jest
 * poprawne.
 */
function startOutsideSession(run: StudioRun, text: string, configuration: Record<string, unknown>, sessionId: string): string {
  const prefix = taskPrefix(sessionId);
  if (!prefix) return "";
  for (const invocation of studioInvocations(text, configuration)) {
    const task = invocation.zadanie;
    if (invocation.operacja !== "start" || /[$`]/.test(task) || sessionTask(task, sessionId)) continue;
    return run.deps.messages.notice("studio.task_outside_session", {
      given: task || "-",
      prefix,
      client: CLIENT_NAME,
      pool: STUDIO_VM_POOL,
    });
  }
  return "";
}

/** Wynik `arkusz --stan` dla sandboxu z polecenia i przyczyna odmowy. */
function currentSheet(run: StudioRun, invocation: StudioInvocation): [Record<string, unknown> | null, string] {
  const args = [...(invocation.zadanie ? ["--zadanie", invocation.zadanie] : []), invocation.strefa, "arkusz", "--stan",
    ...(invocation.profil ? ["--profil", invocation.profil] : [])];
  const result = runClient(run.deps, run.budget, args);
  if (result === null) return [null, ""];
  if (result.returncode !== 0) {
    const error = pythonStrip(result.stderr || "");
    if (ERRORS_WITHOUT_SHEET.some((known) => error.includes(known))) return [null, ""];
    if (!error) return [null, `kod wyjścia ${result.returncode}`];
    const lines = pythonSplitLines(error);
    return [null, codePointSlice(lines[lines.length - 1] as string, 0, 300)];
  }
  const data = jsonFromResult(result.stdout);
  return isDict(data) && pyTruthy(pyGet(data, "arkusz_id")) ? [data, ""] : [null, ""];
}

/** Czy arkusz zbudowano z pliku wizualnego właściwego dla profilu. */
function visualSheet(sheet: Record<string, unknown>, configuration: Record<string, unknown>): boolean {
  const sourceValue = pyGet(sheet, "zrodlo");
  const source = pyStr(pyTruthy(sourceValue) ? sourceValue : "");
  const profileValue = pyGet(sheet, "profil");
  const extensions = pyGet(configuration["rozszerzenia_zrodel_arkusza"], pyStr(pyTruthy(profileValue) ? profileValue : ""));
  return extensions === null || !source || (extensions as string[]).includes(splitExtension(source)[1].toLowerCase());
}

/** Czy trwa budowa nowego arkusza z pliku wizualnego profilu. */
function sourceInBuildVisual(sheet: Record<string, unknown>, configuration: Record<string, unknown>): boolean {
  if (pyGet(sheet, "w_budowie") !== true) return false;
  const source = pyGet(sheet, "w_budowie_zrodlo");
  return visualSheet({ ...sheet, zrodlo: pyTruthy(source) ? source : "" }, configuration);
}

// --- Rozbiór polecenia i komunikaty arkusza ---
/** Wywołania pobrania `danaco-vm … design-studio[-rodzaj] download …`. */
function studioDownloads(text: string, configuration: Record<string, unknown>): StudioInvocation[] {
  return studioInvocations(text, configuration).filter((invocation) => invocation.operacja === "download");
}

/**
 * Pierwsza prawdziwa wartość pól wejścia jako napis (str() Pythona), w pozostałych przypadkach
 * pusty napis.
 */
function firstField(input: unknown, names: string[]): string {
  for (const name of names) {
    const value = pyGet(input, name);
    if (pyTruthy(value)) return pyStr(value);
  }
  return "";
}

/** Wywołanie pobrania w postaci polecenia dla narzędzia `get` studia. */
function mcpDownload(input: unknown): StudioInvocation {
  return {
    program: CLIENT_NAME,
    strefa: STUDIO_VM_POOL,
    operacja: "download",
    zadanie: firstField(input, ["job", "zadanie", "task"]),
    profil: firstField(input, ["profil", "profile"]),
    argumenty: [],
  };
}

/** Początek polecenia klienta z opcją zadania. */
function commandPrefix(invocation: StudioInvocation): string {
  return invocation.program + (invocation.zadanie ? ` --zadanie ${invocation.zadanie}` : "");
}

/** Komunikat o nieobejrzanym arkuszu z poleceniem obejrzenia. */
function sheetNotice(messages: HookMessages, invocation: StudioInvocation, sheet: Record<string, unknown>): string {
  const profile = invocation.profil ? ` --profil ${invocation.profil}` : "";
  const sheetId = pyStr(pyIndex(sheet, "arkusz_id"));
  return messages.notice("studio.sheet_not_viewed", { sheet: sheetId }) + "\n\n"
    + messages.notice("studio.sheet_command", {
      sheet: sheetId,
      prefix: commandPrefix(invocation),
      pool: invocation.strefa,
      profile,
    }, false);
}

/** Komunikat o arkuszu w budowie z poleceniem oczekiwania. */
function underConstructionNotice(messages: HookMessages, invocation: StudioInvocation, sheet: Record<string, unknown>): string {
  const profile = invocation.profil ? ` --profil ${invocation.profil}` : "";
  const sourceValue = pyGet(sheet, "w_budowie_zrodlo");
  const source = pyStr(pyTruthy(sourceValue) ? sourceValue : "praca profilu");
  return messages.notice("studio.sheet_building", { source, sheet: pyStr(pyIndex(sheet, "arkusz_id")) }) + "\n\n"
    + messages.notice("studio.sheet_wait_command", { prefix: commandPrefix(invocation), pool: invocation.strefa, profile },
      false);
}

/**
 * Komunikat odmowy pobrania, gdy bieżący arkusz nie został obejrzany; pusty napis, gdy pobranie
 * jest dozwolone.
 */
function missingSheetViewing(run: StudioRun, downloads: StudioInvocation[], configuration: Record<string, unknown>,
  sessionId: string): string {
  const messages = run.deps.messages;
  let viewed: string[] | null = null;
  for (const invocation of downloads) {
    if (/[$`]/.test(invocation.zadanie)) {
      return messages.notice("studio.task_variable", { given: invocation.zadanie, prefix: taskPrefix(sessionId) || UNKNOWN_PREFIX });
    }
    const [sheet, reason] = currentSheet(run, invocation);
    if (reason) return messages.notice("studio.sheet_check_failed", { reason });
    if (sheet === null) continue;
    if (sourceInBuildVisual(sheet, configuration)) return underConstructionNotice(messages, invocation, sheet);
    if (!visualSheet(sheet, configuration)) continue;
    if (viewed === null) viewed = viewedSheets(run.deps, sessionId);
    if (!viewed.includes(pyStr(pyIndex(sheet, "arkusz_id")))) return sheetNotice(messages, invocation, sheet);
  }
  return "";
}

// --- Rozpoznawanie pracy wizualnej ---
/** Rodzaj pliku: `projektowy`, `strona` albo pusty napis, gdy plik nie wymaga studia. */
function fileKind(deps: RequiredStudioDeps, path: string, content: string, configuration: Record<string, unknown>,
  reviewSettings: Record<string, unknown>): string {
  if (!path || path.startsWith("/dev/") || pathException(path, reviewSettings)) return "";
  const extension = splitExtension(path)[1].toLowerCase();
  let kind = "";
  if ((configuration["rozszerzenia_projektowe"] as string[]).includes(extension)) kind = "projektowy";
  else if ((configuration["rozszerzenia_stron"] as string[]).includes(extension)) kind = "strona";
  else if (neutralPath(path, reviewSettings)) {
    const groups = groupsFromContent(content);
    kind = groups.startsWith("znak") ? "projektowy" : groups ? "strona" : "";
  }
  if (!kind) return "";
  if ((kind === "strona" || (configuration["rozszerzenia_wdrozeniowe"] as string[]).includes(extension))
    && inApplicationProject(deps, path, configuration)) {
    return "";
  }
  if (kind === "strona" && inWorkingDirectory(deps, path, configuration)) return "";
  return kind;
}

/** Powody informacji dla zapisu pliku wizualnego. */
function writeReasons(deps: RequiredStudioDeps, tool: string, input: unknown, configuration: Record<string, unknown>,
  reviewSettings: Record<string, unknown>): string[] {
  const path = firstField(input, ["file_path", "notebook_path"]);
  const fresh = [pyStr(pyGet(input, "content", "")), pyStr(pyGet(input, "new_string", "")),
    pyStr(pyGet(input, "new_source", ""))];
  const edits = pyGet(input, "edits");
  for (const edit of pyIter(pyTruthy(edits) ? edits : [])) fresh.push(pyStr(pyGet(edit, "new_string", "")));
  if (!fileKind(deps, path, fresh.join("\n"), configuration, reviewSettings)) return [];
  if (minorFix(tool, input, path, reviewSettings)) return [];
  return [`zapis pliku wizualnego \`${baseName(path)}\``];
}

/**
 * Czy wywołanie programu to praca wizualna (bez pomocy, wersji i przetwarzania istniejącego pliku).
 */
function workInvocation(name: string, args: string[], configuration: Record<string, unknown>): boolean {
  if (args.some((arg) => (configuration["opcje_bez_pracy"] as string[]).includes(arg))) return false;
  const withSubcommands = configuration["programy_z_podpoleceniami"] as Record<string, string[]>;
  if (Object.hasOwn(withSubcommands, name)) {
    const first = args.find((arg) => !arg.startsWith("-")) ?? "";
    return (withSubcommands[name] as string[]).includes(first);
  }
  if (!(configuration["programy"] as string[]).includes(name)) return false;
  const processing = configuration["opcje_przetwarzania"] as Record<string, string[]>;
  const options = Object.hasOwn(processing, name) ? (processing[name] as string[]) : [];
  return !args.some((arg) => options.some((option) => arg === option || arg.startsWith(option + "=")));
}

/** Ścieżki zapisu przez `>`, `>>` i `tee` poza treścią cudzysłowów, heredoców i poleceń klienta. */
function redirectTargets(text: string): string[] {
  const targets: string[] = [];
  for (const segment of segments(withoutHeredocs(text))) {
    if (invocations(segment).some(([name]) => CLIENT_NAMES.includes(name))) continue;
    const revealed = segment.replace(QUOTED_TARGET, (_match, operator: string, _quote: string, target: string) =>
      `${operator} ${target}`);
    const plain = revealed.replace(QUOTED_TEXT, "''");
    for (const match of plain.matchAll(REDIRECT)) targets.push(match[2] as string);
  }
  return targets;
}

/**
 * Powody informacji dla polecenia powłoki: programy, przekierowania i przeniesienia plików
 * wizualnych.
 */
function commandReasons(deps: RequiredStudioDeps, text: string, configuration: Record<string, unknown>,
  reviewSettings: Record<string, unknown>): string[] {
  const reasons = invocations(text)
    .filter(([name, args]) => workInvocation(name, args, configuration))
    .map(([name]) => `uruchomienie programu \`${name}\``);
  for (const target of redirectTargets(text)) {
    if (fileKind(deps, target, text, configuration, reviewSettings)) {
      reasons.push(`zapis pliku wizualnego \`${baseName(target)}\``);
    }
  }
  for (const target of moveTargets(text)) {
    if (fileKind(deps, target, "", configuration, reviewSettings)) {
      reasons.push(`przeniesienie pliku wizualnego \`${baseName(target)}\``);
    }
  }
  return reasons;
}

/** Informacja o pracy wizualnej bez otwartego sandboxu studia (z banerem). */
function entryNotice(messages: HookMessages, reasons: string[], sessionId: string): string {
  return messages.notice("studio.entry_missing", {
    work: [...new Set(reasons)].join("; "),
    prefix: taskPrefix(sessionId) || UNKNOWN_PREFIX,
    client: CLIENT_NAME,
    pool: STUDIO_VM_POOL,
  });
}

// --- Tryb before ---
/** Czy wywołanie sięga stanu obejrzanych arkuszy. */
function reachesStudioState(deps: RequiredStudioDeps, tool: string, input: unknown, text: string): boolean {
  if (writesFile(tool)) {
    const path = firstField(input, ["file_path", "notebook_path"]);
    return absolutePath(path, deps.workingDirectory).includes(`/${STUDIO_STATE_DIRECTORY}/`);
  }
  return text.includes(`${STUDIO_STATE_DIRECTORY}/${STUDIO_STATE_FILE}`);
}

/**
 * Tryb before: odmowa pobrania bez obejrzenia arkusza i informacja o pracy wizualnej poza studiem.
 */
function studioModeBefore(run: StudioRun, event: Record<string, unknown>): HookRun {
  const { deps } = run;
  run.budget.reset();
  const tool = pyStr(pyGet(event, "tool_name", ""));
  const inputValue = pyGet(event, "tool_input");
  const input = pyTruthy(inputValue) ? inputValue : {};
  const configuration = studioConfiguration();
  const reviewSettings = reviewConfiguration();
  const commandValue = STUDIO_COMMAND_TOOLS.test(tool) ? pyGet(input, "command") : "";
  const text = typeof commandValue === "string" ? commandValue : "";
  const sessionId = pyStr(pyGet(event, "session_id", ""));
  if (reachesStudioState(deps, tool, input, text)) {
    return studioRefusal(deps.messages, deps.messages.notice("studio.state_protected"));
  }
  if (STUDIO_GET_TOOL.test(tool)) {
    const missing = missingSheetViewing(run, [mcpDownload(input)], configuration, sessionId);
    return missing ? studioRefusal(deps.messages, missing) : passed();
  }
  let reasons: string[];
  if (STUDIO_COMMAND_TOOLS.test(tool) && pythonStrip(text)) {
    const missing = missingSheetViewing(run, studioDownloads(text, configuration), configuration, sessionId);
    if (missing) return studioRefusal(deps.messages, missing);
    const foreignTask = startOutsideSession(run, text, configuration, sessionId);
    if (foreignTask) return inform(deps.messages, foreignTask);
    reasons = commandReasons(deps, text, configuration, reviewSettings);
  } else if (writesFile(tool)) {
    reasons = writeReasons(deps, tool, input, configuration, reviewSettings);
  } else {
    return passed();
  }
  if (reasons.length > 0 && studioSessionOpen(run, sessionId) === false) {
    return inform(deps.messages, entryNotice(deps.messages, reasons, sessionId));
  }
  return passed();
}

// --- Uruchomienie hooka ---
/**
 * Uruchamia hook studia projektowego w trybie `after` (także `po`) albo `before` (także `przed`).
 * Zdarzenie jest tekstem JSON albo wartością już odczytaną. Usterka daje komunikat błędu.
 */
function requiredStudioHook(mode: string, event: unknown, deps: RequiredStudioDeps): HookRun {
  deps.messages.clearPairs();
  try {
    const run: StudioRun = { deps, budget: new StudioBudget(deps) };
    const value = eventValue(event);
    if (!isDict(value)) return passed();
    if (["after", "po"].includes(mode)) return studioModeAfter(deps, value);
    if (["before", "przed"].includes(mode)) return studioModeBefore(run, value);
    return passed();
  } catch (error) {
    return failed(deps.messages, "studio.hook_error", error);
  }
}

export { SESSIONS, STUDIO_STATE_DIRECTORY, STUDIO_STATE_FILE, sessionDirectoryCandidates, requiredStudioHook };
export type { RequiredStudioDeps };
