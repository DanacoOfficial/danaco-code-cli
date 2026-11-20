// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: guard (sektor guardów hooków Danaco Code).
// Odpowiedzialność: moduł stanowi hook guardów serwera oraz polecenia hasła. Tryb `prompt`
//   (UserPromptSubmit) rozpoznaje polecenia /auth, /auth-set oraz /auth-delete i zatrzymuje
//   wiadomość przed przekazaniem jej modelowi, tryb `haslo` obsługuje przekazanie sesji
//   aplikacji, a tryb `tool` (PreToolUse) uruchamia guardy pomocnicze; awaria oceny przy
//   narzędziu zapisu kończy się odmową wykonania operacji.
// Zależności: warstwa uruchomienia hooków oraz komunikatów, moduły zgodności z Pythonem oraz
//   pozostałe moduły guardów (hasło, gniazdo hasła, znacznik sesji oraz czyszczenie transkryptu).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { HookRun } from "../hook-run.ts";
import { cleanSeparator } from "../messages.ts";
import type { HookMessages, HookOutput } from "../messages.ts";
import type { MessageValues } from "../python-format.ts";
import { pythonStrip } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { toolFingerprint } from "../state.ts";
import type { HookState } from "../state.ts";
import { isPyDict, pyStr, pyTruthy } from "../work-mode/python-value.ts";
import type { PyDict } from "../work-mode/python-value.ts";
import { invokeSocket } from "./password-socket.ts";
import type { SocketClient } from "./password-socket.ts";
import {
  CODE_TOO_MANY_ATTEMPTS,
  CODE_TOO_SHORT,
  NO_PASSWORD_CODE,
  PASSWORD_SET_CODE,
  SESSION,
  SESSION_LOCKED_CODE,
  WRONG_PASSWORD_CODE,
  CommandTimeout,
  parseResultRows,
  unlockedFlag,
  unlockedForGuard,
} from "./password.ts";
import type { CommandRunner, FlowResult, PasswordContext } from "./password.ts";
import { PythonTypeError, isOsError, loadsJson, pythonErrorRepr, typeName } from "./python-os.ts";
import { MODE_MARKER, alwaysUnlocked, computerAccess, decision as markerDecision } from "./session-marker.ts";
import type { SessionMarkerContext } from "./session-marker.ts";
import { cleanFile, cleanInBackground } from "./transcript.ts";
import type { TranscriptLauncher } from "./transcript.ts";

/** Nazwa polecenia wiadomości, która zaczyna się jak polecenie hasła, ale nim nie jest. */
const UNRECOGNIZED = "nierozpoznane";

/** Znaki formatujące usuwane przed rozpoznaniem polecenia (spacje zerowej szerokości, BOM). */
const FORMATTING_CHARACTERS = /[\u200B-\u200F\u2060\uFEFF]/g;

/** Nazwa polecenia hasła z opcjonalną przestrzenią pluginu (grupa: rodzina nazwy). */
const PREFIX_VALUE = String.raw`/(?:[\w.-]+:)?(auth|password|haslo)`;

/** Opcjonalne podpolecenie (grupa: podpolecenie). */
const SUBCOMMAND = String.raw`(?:-(new|delete|set|remove|nowe|usun))?`;

/** Początek wiadomości podobny do polecenia hasła. */
const COMMAND_LOOKALIKES = pythonRegex(String.raw`^\s*/(?:[\w.-]+:)?(?:auth|password|haslo)`, { ignoreCase: true });

/** Polecenie hasła wpisane w czacie z argumentem po białym znaku. */
const COMMAND = pythonRegex(String.raw`^\s*` + PREFIX_VALUE + SUBCOMMAND + String.raw`(?=\s|$)(?:\s+(.*?))?\s*$`, { dotAll: true, ignoreCase: true });

/** Polecenie rozwinięte przez aplikację (`<command-name>`). */
const EXPANDED = pythonRegex(String.raw`<command-name>\s*` + PREFIX_VALUE + SUBCOMMAND + String.raw`\s*</command-name>`, { ignoreCase: true });

/** Argumenty polecenia rozwiniętego (`<command-args>`). */
const ARGUMENTS = pythonRegex("<command-args>(.*?)</command-args>", { dotAll: true });

/** Nazwy kanoniczne według pary (rodzina, podpolecenie); brak podpolecenia to pusty napis. */
const CANONICAL_NAMES: Readonly<Record<string, string>> = {
  "auth|": "auth",
  "auth|set": "auth-set",
  "auth|new": "auth-set",
  "auth|delete": "auth-delete",
  "password|": "auth",
  "password|set": "auth-set",
  "password|remove": "auth-delete",
  "haslo|": "auth",
  "haslo|nowe": "auth-set",
  "haslo|usun": "auth-delete",
};

/** Narzędzia, dla których awaria guarda daje odmowę (poza narzędziami `mcp__*`). */
const FAIL_CLOSED_TOOLS: ReadonlySet<string> = new Set(["Bash", "Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Narzędzia odczytu plików. */
const READ_TOOLS: ReadonlySet<string> = new Set(["Read", "NotebookRead"]);

/** Pola pojedynczej ścieżki pliku w wejściu narzędzia. */
const FILE_PATHS: readonly string[] = ["file_path", "notebook_path", "path"];

/** Pola list plików wejściowych narzędzi MCP. */
const MCP_FILE_FIELDS: readonly string[] = ["pliki", "files", "paths", "input_files"];

/** Pola plików wynikowych narzędzi MCP. */
const MCP_RESULT_FIELDS: readonly string[] = ["wyniki_do", "output", "out", "plik", "sciezka", "path", "file_path"];

/** Polecenie Danaco Official: podpolecenie programu i klucz komunikatu braku argumentu. */
const COMMANDS: Readonly<Record<string, readonly [string, string | null]>> = {
  auth: ["unlock", "missing_unlock"],
  "auth-set": ["set", "missing_set"],
  "auth-delete": ["delete", null],
};

/** Czas (sekundy) oczekiwania na program hasła uruchomiony przez `sudo`. */
const HELPER_TIMEOUT = 35;

/** Rozstrzygnięcie guarda: `deny` albo `ask` oraz powód. */
type GuardDecision = readonly [string, string];

/** Guardy pomocnicze wywoływane przez hook (dostarcza je port pozostałych guardów serwera). */
interface GuardModules {
  config: {
    evaluate(tool: string, input: PyDict, cwd: string): string | null;
    shellCommand(tool: string, input: PyDict): string | null;
    writesFile(tool: string): boolean;
    evaluatePassword(tool: string, input: PyDict): string | null;
  };
  secrets: {
    evaluate(command: string, cwd: string): GuardDecision | null;
    secretPath(path: string, cwd: string): boolean;
  };
  disk: {
    evaluate(command: string, cwd: string): GuardDecision | null;
    evaluateFileWrite(path: string, cwd: string): GuardDecision | null;
  };
  computer: {
    processAccount(): string;
    decision(tool: string, input: PyDict, account: string, unlocked: boolean): string | null;
  };
  rmTarget: { evaluate(command: string): string | null };
  delete: { evaluate(command: string): string | null };
}

/**
 * Otoczenie hooka: komunikaty, stan guarda, guardy, hasło, znacznik, gniazdo, `sudo` i
 * transkrypt.
 */
interface GuardContext {
  messages: HookMessages;
  state: HookState;
  modules: GuardModules;
  password: PasswordContext;
  marker: SessionMarkerContext;
  socket: SocketClient;
  helper: string;
  run: CommandRunner;
  transcript: TranscriptLauncher;
  now: () => number;
}

/** Zbiór wyniku jednego uruchomienia: wypisany wynik JSON i tekst wyjścia błędów. */
interface GuardOutput {
  output?: HookOutput;
  stderr: string[];
}

/** Zwraca wynik z banerami zapamiętanych komunikatów i bez separatorów fragmentów. */
function printable(context: GuardContext, data: HookOutput): HookOutput {
  return cleanSeparator(context.messages.attachOfficial(data)) as HookOutput;
}

function markAsk(context: GuardContext, event: PyDict): void {
  const session = pyTruthy(event["session_id"]) ? pyStr(event["session_id"]) : "";
  if (!session) return;
  const fingerprint = toolFingerprint(pyTruthy(event["tool_name"]) ? pyStr(event["tool_name"]) : "", event["tool_input"]);
  context.state.updateGuardState(session, (state) => {
    if (!Object.hasOwn(state, "ask")) state["ask"] = {};
    const asked = state["ask"];
    if (!isPyDict(asked)) throw new PythonTypeError("'" + typeof asked + "' object has no attribute 'update'");
    asked[fingerprint] = context.now();
  });
}

/** Wypisuje decyzję PreToolUse z banerem; podpowiedź `/auth` trafia wyłącznie do banera. */
function printDecision(context: GuardContext, sink: GuardOutput, event: PyDict, decision: string, reason: string, hint = false): void {
  const result = context.messages.attachOfficial({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason },
  });
  if (hint) {
    const parts = [result.systemMessage, context.messages.official("guard.hint")].filter((part) => typeof part === "string" && part !== "");
    result.systemMessage = parts.join("\n\n");
  }
  if (decision === "ask") markAsk(context, event);
  sink.output = cleanSeparator(result) as HookOutput;
}

/** Zwraca tekst po `casefold()` dla nazw poleceń (długie s jak `s`). */
function casefold(text: string): string {
  return text.toLowerCase().replaceAll("ſ", "s");
}

/**
 * Zwraca nazwę kanoniczną (`auth`, `auth-set`, `auth-delete`) albo nazwę nierozpoznanego
 * polecenia.
 */
function canonicalName(family: string, subcommand: string | undefined): string {
  return CANONICAL_NAMES[casefold(family) + "|" + (subcommand ? casefold(subcommand) : "")] ?? UNRECOGNIZED;
}

/**
 * Rozpoznaje polecenie hasła i argument; wiadomość podobna do polecenia daje nazwę nierozpoznaną.
 */
function recognize(input: string): readonly [string, string] | null {
  const text = input.replace(FORMATTING_CHARACTERS, "");
  const expanded = EXPANDED.exec(text);
  if (expanded) {
    const args = ARGUMENTS.exec(text);
    const name = canonicalName(expanded[1] ?? "", expanded[2]);
    return [name, name === UNRECOGNIZED ? "" : pythonStrip(args ? (args[1] ?? "") : "")];
  }
  const match = COMMAND.exec(text);
  if (match) {
    const name = canonicalName(match[1] ?? "", match[2]);
    return [name, name === UNRECOGNIZED ? "" : pythonStrip(match[3] ?? "")];
  }
  if (COMMAND_LOOKALIKES.test(text)) return [UNRECOGNIZED, ""];
  return null;
}

/** Wywołuje program hasła: najpierw gniazdo usługi roota, przy jego braku `sudo -n`. */
async function invokeHelper(context: GuardContext, command: string, session: string, content: string): Promise<FlowResult> {
  const viaSocket = await invokeSocket(context.socket, command, session, content);
  if (viaSocket !== null) return viaSocket;
  try {
    const result = context.run(["sudo", "-n", context.helper, command, session], content, HELPER_TIMEOUT);
    return parseResultRows(result.stdout);
  } catch (error) {
    if (error instanceof CommandTimeout || isOsError(error)) return [-1, []];
    throw error;
  }
}

/** Zwraca komunikat wyniku polecenia hasła (EN + PL, grupa ACCESS, bez banera). */
function passwordNotice(context: GuardContext, key: string, values: MessageValues = {}): string {
  return context.messages.notice("guard.password." + key, values, false);
}

/** Zwraca klucz komunikatu wyniku i jego wartości dla pary (polecenie, kod programu). */
function messageKey(context: GuardContext, name: string, code: number, sessionUnlocked = false): [string, MessageValues] {
  const policy = context.password.policy;
  const table: Record<string, [string, MessageValues]> = {
    "auth|0": ["unlock_ok", { days: Math.floor(context.password.validity / 86400) }],
    ["auth|" + String(WRONG_PASSWORD_CODE)]: [sessionUnlocked ? "wrong_unlocked" : "wrong_locked", {}],
    ["auth|" + String(NO_PASSWORD_CODE)]: ["not_set", {}],
    ["auth|" + String(CODE_TOO_MANY_ATTEMPTS)]: ["attempts_locked", { minutes: Math.floor(policy.lockS / 60) }],
    "auth-set|0": ["set_ok", {}],
    ["auth-set|" + String(CODE_TOO_SHORT)]: ["too_short", { min: context.password.minLength }],
    ["auth-set|" + String(PASSWORD_SET_CODE)]: ["set_race", {}],
    ["auth-set|" + String(SESSION_LOCKED_CODE)]: ["set_locked", {}],
    "auth-delete|0": ["delete_ok", {}],
    ["auth-delete|" + String(NO_PASSWORD_CODE)]: ["delete_none", {}],
    ["auth-delete|" + String(SESSION_LOCKED_CODE)]: ["delete_locked", {}],
  };
  const known = table[name + "|" + String(code)];
  if (known !== undefined) return known;
  return code === -1 ? ["helper_failed", {}] : ["helper_error", { code }];
}

/** Zwraca komunikat wyniku dla pary (polecenie, kod programu). */
function messageFor(context: GuardContext, name: string, code: number, sessionUnlocked = false): string {
  const [key, values] = messageKey(context, name, code, sessionUnlocked);
  return passwordNotice(context, key, values);
}

/** Czy argument jest ujęty w nawiasy ostre (`<hasło>`). */
function inAngleBrackets(argument: string): boolean {
  return Array.from(argument).length >= 2 && argument.startsWith("<") && argument.endsWith(">");
}

/** Wykonuje rozpoznane polecenie hasła; zwraca komunikat i znacznik przyjętego `/auth`. */
async function runPasswordCommand(context: GuardContext, session: string, command: readonly [string, string]): Promise<[string, boolean]> {
  const [name, argument] = command;
  if (name === UNRECOGNIZED) return [passwordNotice(context, "unrecognized"), false];
  const [subcommand, missingKey] = COMMANDS[name] ?? ["", null];
  let accepted = false;
  let notice: string;
  if (!SESSION.test(session)) {
    notice = passwordNotice(context, "bad_session");
  } else if (missingKey && !argument) {
    notice = passwordNotice(context, missingKey);
  } else if (name === "auth-set" && inAngleBrackets(argument)) {
    notice = passwordNotice(context, "angle_brackets");
  } else {
    const [code, unsent] = await invokeHelper(context, subcommand, session, missingKey ? argument : "");
    accepted = name === "auth" && code === 0;
    notice = messageFor(context, name, code, unlockedFlag(context.password, session));
    if (unsent.length > 0) notice += "\n\n" + passwordNotice(context, "not_synced", { servers: unsent.join(", ") });
  }
  return [notice, accepted];
}

/** Zwraca kontekst sesji odblokowanej (powód odblokowania i dostęp do komputera, EN i PL). */
function unlockedSessionContext(context: GuardContext): HookOutput {
  const account = context.modules.computer.processAccount();
  const value = markerDecision(context.marker);
  const computerKey = computerAccess(context.marker, account, value) ? "guard.context.computer_yes" : "guard.context.computer_no";
  const computer = context.messages.parts(computerKey, { account });
  let reason: [string, string];
  if (alwaysUnlocked(context.marker, account, value)) {
    reason = value.mode === MODE_MARKER
      ? context.messages.parts("guard.context.reason_marker", { profile: pyStr(value.marker?.["profile"] ?? null) })
      : context.messages.parts("guard.context.reason_account", { account });
  } else {
    reason = context.messages.parts("guard.context.reason_password");
  }
  const text = context.messages.notice(
    "guard.context.unlocked",
    { reason_en: reason[0], reason_pl: reason[1], computer_en: computer[0], computer_pl: computer[1] },
    false,
  );
  return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } };
}

/**
 * Czy kontekst sesji odblokowanej ma zostać wydany (raz po uwierzytelnieniu i po kompaktowaniu).
 */
function contextPending(context: GuardContext, session: string): boolean {
  return !pyTruthy(context.state.readGuardState(session)["context_sent"]);
}

/** Ustawia flagę wydania kontekstu sesji odblokowanej. */
function markContext(context: GuardContext, session: string, sent: boolean): void {
  if (!session) return;
  context.state.updateGuardState(session, (state) => {
    state["context_sent"] = sent;
  });
}

/** Zatrzymuje wiadomość z poleceniem hasła przed modelem; wynik polecenia trafia do banera. */
function holdPrompt(context: GuardContext, sink: GuardOutput, notice: string): void {
  const note = passwordNotice(context, "note");
  sink.output = printable(context, {
    decision: "block",
    reason: context.messages.notice("guard.password.handled", {}, false),
    systemMessage: notice + "\n\n" + note,
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", suppressOriginalPrompt: true },
  });
}

/** Zwraca pole zdarzenia jak `str(zdarzenie.get(pole) or "")`. */
function field(event: PyDict, name: string): string {
  return pyTruthy(event[name]) ? pyStr(event[name]) : "";
}

/**
 * Obsługuje UserPromptSubmit: czyści transkrypt, wykonuje polecenie hasła albo wydaje kontekst.
 */
async function handlePrompt(context: GuardContext, sink: GuardOutput, event: PyDict): Promise<void> {
  const session = field(event, "session_id");
  const transcriptPath = field(event, "transcript_path");
  if (transcriptPath) cleanFile(transcriptPath);
  const command = recognize(field(event, "prompt"));
  if (command === null) {
    if (unlockedForGuard(context.password, session, context.modules.computer.processAccount()) && contextPending(context, session)) {
      sink.output = printable(context, unlockedSessionContext(context));
      markContext(context, session, true);
    }
    return;
  }
  const spawnError = cleanInBackground(transcriptPath, context.transcript);
  if (spawnError !== undefined) sink.stderr.push(spawnError);
  const [notice, accepted] = await runPasswordCommand(context, session, command);
  if (accepted) markContext(context, session, false);
  holdPrompt(context, sink, notice);
}

/** Obsługuje relay sesji aplikacji: polecenie hasła z wejścia aplikacji, wynik bez hasła. */
async function handleRelayPassword(context: GuardContext, sink: GuardOutput, event: PyDict): Promise<void> {
  const command = recognize(field(event, "prompt"));
  if (command === null) {
    sink.output = printable(context, { obsluzone: false });
    return;
  }
  const session = field(event, "session_id");
  const [notice, accepted] = await runPasswordCommand(context, session, command);
  if (accepted) markContext(context, session, false);
  sink.output = printable(context, { obsluzone: true, komunikat: notice + "\n\n" + passwordNotice(context, "note"), kontynuuj: accepted });
}

/**
 * Zwraca elementy wartości jak iteracja Pythona po `wartość or []` (napis: znaki, słownik:
 * klucze).
 */
function iterateValue(value: unknown): unknown[] {
  if (!pyTruthy(value)) return [];
  if (typeof value === "string") return Array.from(value);
  if (Array.isArray(value)) return value;
  if (isPyDict(value)) return Object.keys(value);
  throw new PythonTypeError(typeName(value) + " object is not iterable");
}

/** Zwraca najostrzejszą decyzję guardów konfiguracji, sekretów i dysku albo `null`. */
function evaluateTool(context: GuardContext, tool: string, input: PyDict, cwd: string): GuardDecision | null {
  const modules = context.modules;
  const notice = (key: string, values: MessageValues): string => context.messages.notice(key, values);
  const reason = modules.config.evaluate(tool, input, cwd);
  if (reason) return ["deny", notice("guard.config.prefix", { reason })];
  const command = modules.config.shellCommand(tool, input);
  if (command !== null) {
    const result = modules.secrets.evaluate(command, cwd);
    if (result && result[0] === "deny") return ["deny", notice("guard.secrets.prefix", { reason: result[1] })];
  }
  if (READ_TOOLS.has(tool)) {
    for (const name of FILE_PATHS) {
      const path = field(input, name);
      if (path && modules.secrets.secretPath(path, cwd)) return ["deny", notice("guard.secrets.read_tool", { path, tool })];
    }
  }
  if (tool.startsWith("mcp__")) {
    for (const name of MCP_FILE_FIELDS) {
      for (const path of iterateValue(input[name])) {
        if (typeof path === "string" && path && modules.secrets.secretPath(path, cwd)) return ["deny", notice("guard.secrets.mcp_file", { tool, path })];
      }
    }
    for (const name of FILE_PATHS) {
      const path = input[name];
      if (typeof path === "string" && path && modules.secrets.secretPath(path, cwd)) return ["deny", notice("guard.secrets.mcp_file", { tool, path })];
    }
  }
  if (command !== null) {
    const result = modules.disk.evaluate(command, cwd);
    if (result) return [result[0], notice("guard.disk.prefix", { reason: result[1] })];
  }
  const targets: string[] = [];
  if (modules.config.writesFile(tool)) {
    for (const name of FILE_PATHS) if (pyTruthy(input[name])) targets.push(pyStr(input[name]));
  }
  if (tool.startsWith("mcp__")) {
    for (const name of MCP_RESULT_FIELDS) {
      const value = input[name];
      if (typeof value === "string" && value) targets.push(value);
    }
  }
  for (const target of targets) {
    const result = modules.disk.evaluateFileWrite(target, cwd);
    if (result) return [result[0], notice("guard.disk.prefix", { reason: result[1] })];
  }
  return null;
}

/**
 * Obsługuje PreToolUse: guardy komputera i celu rm działają zawsze, guard kasowania i pozostałe
 * guardy poza sesją odblokowaną, a w sesji odblokowanej obowiązuje wyłącznie ochrona hasła.
 */
function handleTool(context: GuardContext, sink: GuardOutput, event: PyDict): void {
  const modules = context.modules;
  const account = modules.computer.processAccount();
  const unlocked = unlockedForGuard(context.password, field(event, "session_id"), account);
  const rawInput = pyTruthy(event["tool_input"]) ? event["tool_input"] : {};
  const input: PyDict = isPyDict(rawInput) ? rawInput : {};
  const tool = field(event, "tool_name");
  let reason = modules.computer.decision(tool, input, account, unlocked);
  if (reason) return printDecision(context, sink, event, "deny", reason);
  const command = modules.config.shellCommand(tool, input);
  reason = command !== null ? modules.rmTarget.evaluate(command) : null;
  if (reason) return printDecision(context, sink, event, "deny", reason);
  reason = command !== null && !unlocked ? modules.delete.evaluate(command) : null;
  if (reason) return printDecision(context, sink, event, "deny", reason, true);
  if (unlocked) {
    reason = modules.config.evaluatePassword(tool, input);
    if (reason) printDecision(context, sink, event, "deny", context.messages.notice("guard.config.prefix", { reason }));
    return;
  }
  const result = evaluateTool(context, tool, input, field(event, "cwd"));
  if (result) printDecision(context, sink, event, result[0], result[1], true);
}

/** Czy awaria guarda przy narzędziu daje odmowę (Bash, zapis plików, narzędzia MCP). */
function failClosedTool(tool: string): boolean {
  return FAIL_CLOSED_TOOLS.has(tool) || tool.startsWith("mcp__");
}

/** Tryby hooka: `prompt`, `tool` i `haslo`. */
const MODES: readonly string[] = ["prompt", "tool", "haslo"];

function finish(sink: GuardOutput): HookRun {
  const run: HookRun = { exitCode: 0 };
  if (sink.output !== undefined) run.output = sink.output;
  if (sink.stderr.length > 0) run.stderr = sink.stderr.join("\n");
  return run;
}

/**
 * Uruchamia hook dla odczytanego zdarzenia; wyjątek daje komunikat, a przy narzędziu zapisu
 * odmowę.
 */
async function guardHook(mode: string, event: unknown, context: GuardContext): Promise<HookRun> {
  context.messages.clearPairs();
  const sink: GuardOutput = { stderr: [] };
  if (!MODES.includes(mode)) {
    sink.stderr.push(context.messages.notice("guard.usage"));
    return finish(sink);
  }
  if (!isPyDict(event)) return finish(sink);
  try {
    if (mode === "prompt") await handlePrompt(context, sink, event);
    else if (mode === "tool") handleTool(context, sink, event);
    else await handleRelayPassword(context, sink, event);
  } catch (error) {
    reportFailure(context, sink, mode, event, error);
  }
  return finish(sink);
}

function reportFailure(context: GuardContext, sink: GuardOutput, mode: string, event: unknown, error: unknown): void {
  const description = pythonErrorRepr(error);
  sink.stderr.push(context.messages.notice("guard.hook_error", { error: description }));
  const tool = isPyDict(event) ? field(event, "tool_name") : "";
  if (mode === "tool" && failClosedTool(tool)) {
    sink.output = printable(context, context.messages.denyResult("guard.failure", { tool, error: description }));
  }
}

/** Uruchamia hook dla treści wejścia standardowego (JSON jak `json.load` Pythona). */
async function guardMain(mode: string, stdin: string, context: GuardContext): Promise<HookRun> {
  if (!MODES.includes(mode)) return guardHook(mode, null, context);
  let event: unknown;
  try {
    event = loadsJson(stdin);
  } catch (error) {
    context.messages.clearPairs();
    const sink: GuardOutput = { stderr: [] };
    reportFailure(context, sink, mode, null, error);
    return finish(sink);
  }
  return guardHook(mode, event, context);
}

export {
  COMMANDS,
  FAIL_CLOSED_TOOLS,
  UNRECOGNIZED,
  canonicalName,
  evaluateTool,
  failClosedTool,
  guardHook,
  guardMain,
  messageFor,
  messageKey,
  recognize,
  runPasswordCommand,
  unlockedSessionContext,
};
export type { GuardContext, GuardDecision, GuardModules };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
