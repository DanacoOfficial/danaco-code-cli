// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { cleanOutput, rejectWaitingCommand } from "../core/index.ts";
import type { ToolResult } from "../core/index.ts";
import { flagOf, invalid, listOf, numberOf, runClient, studioProfile, textOf } from "./call.ts";
import type { Call } from "./call.ts";
import { mergedOutput } from "./client.ts";
import type { ClientResult } from "./client.ts";
import { CLIENT_FLAGS, EXEC_VERBS } from "./names.ts";
import { isRecord, statusLine } from "./output.ts";

/** Znacznik końca danych wejściowych w dokumencie osadzonym. */
const STDIN_MARK = "DANACO_STDIN_END";
/** Wzorzec wierszy uznawanych za błędy w trybie `output=errors`. */
const ERROR_PATTERN = /error|błąd|blad|fail|exception|traceback|fatal|denied/i;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function unixQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function powershellQuote(value: string): string {
  return "'" + value.replaceAll("'", "''") + "'";
}

function environmentOf(call: Call): [string, string][] {
  const env = call.input["env"];
  if (!isRecord(env)) return [];
  return Object.entries(env).map(([name, value]) => {
    if (!ENV_NAME.test(name) || typeof value !== "string") throw invalid("Pole env: nazwa „" + name + "” albo jej wartość jest niepoprawna.");
    return [name, value];
  });
}

function workDirectory(call: Call): string {
  const cwd = textOf(call.input, "cwd");
  if (cwd !== "" && (/^([\\/-]|[A-Za-z]:)/.test(cwd) || cwd.split(/[\\/]/).includes(".."))) throw invalid("Pole cwd musi być ścieżką względną wobec katalogu pracy maszyny, bez „..”.");
  return cwd;
}

function base64Text(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

/**
 * Polecenie PowerShell z danymi na standardowym wejściu: skrypt i dane trafiają do plików tymczasowych maszyny
 * (treść w Base64), a proces potomny PowerShell czyta wejście z pliku przekierowaniem powłoki cmd. Programy natywne
 * dziedziczą to wejście, a kod wyjścia procesu potomnego jest kodem polecenia.
 */
function windowsStdin(command: string, stdin: string): string {
  return [
    "$stdinPath = Join-Path $env:TEMP ('stdin-' + [guid]::NewGuid() + '.txt')",
    "$scriptPath = [IO.Path]::ChangeExtension($stdinPath, '.ps1')",
    "[IO.File]::WriteAllBytes($stdinPath, [Convert]::FromBase64String('" + base64Text(stdin + "\n") + "'))",
    "[IO.File]::WriteAllBytes($scriptPath, [Convert]::FromBase64String('" + base64Text("\uFEFF" + command) + "'))",
    "cmd /c ('powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"' + $scriptPath + '\" < \"' + $stdinPath + '\"')",
    "$stdinCode = $LASTEXITCODE",
    "Remove-Item -LiteralPath $stdinPath, $scriptPath -Force",
    "exit $stdinCode",
  ].join("; ");
}

/** Składa polecenie PowerShell z katalogiem, zmiennymi i danymi wejściowymi. */
function wrapWindows(command: string, cwd: string, env: [string, string][], stdin: string): string {
  const prefix = (cwd === "" ? "" : "Set-Location -LiteralPath " + powershellQuote(cwd) + "; ") + env.map(([name, value]) => "$env:" + name + " = " + powershellQuote(value) + "; ").join("");
  return prefix + (stdin === "" ? command : windowsStdin(command, stdin));
}

/** Składa polecenie powłoki uniksowej z katalogiem, zmiennymi i danymi wejściowymi. */
function wrapUnix(command: string, cwd: string, env: [string, string][], stdin: string): string {
  const prefix = (cwd === "" ? "" : "cd -- " + unixQuote(cwd) + " && ") + env.map(([name, value]) => "export " + name + "=" + unixQuote(value) + "; ").join("");
  if (stdin === "") return prefix + command;
  if (stdin.split("\n").includes(STDIN_MARK)) throw invalid("Pole stdin nie może zawierać wiersza " + STDIN_MARK + ".");
  return prefix + "{ " + command + "\n} <<'" + STDIN_MARK + "'\n" + stdin + "\n" + STDIN_MARK;
}

/** Uruchamia jedno polecenie w maszynie czasownikiem puli; limit klienta to limit polecenia z marginesem. */
function runCommand(call: Call, command: string, timeoutS: number, onOutput?: (line: string) => void): Promise<ClientResult> {
  const operation = [EXEC_VERBS[call.pool], command, CLIENT_FLAGS.time, String(timeoutS)];
  if (call.pool === "windows" && flagOf(call.input, "desktop")) operation.push(CLIENT_FLAGS.desktop);
  operation.push(...studioProfile(call));
  return runClient(call, operation, timeoutS + call.settings.numbers.CLIENT_MARGIN_S, onOutput);
}

function compileFilter(source: string, name: string): RegExp | undefined {
  if (source === "") return undefined;
  try {
    return new RegExp(source);
  } catch (error) {
    throw invalid("Pole " + name + " nie jest poprawnym wyrażeniem regularnym: " + (error instanceof Error ? error.message : String(error)) + ".");
  }
}

interface Shaping {
  mode: string;
  filter: RegExp | undefined;
  quiet: boolean;
}

/** Treść wyjścia polecenia po zastosowaniu trybu i filtra wierszy. */
function shapeOutput(result: ClientResult, shaping: Shaping): string {
  if (shaping.mode === "none" || (shaping.quiet && result.code === 0)) return "";
  const text = shaping.mode === "stderr" ? cleanOutput(result.stderr) : mergedOutput(result);
  const wanted = shaping.mode === "errors" ? ERROR_PATTERN : shaping.filter;
  if (wanted === undefined) return text;
  return text
    .split("\n")
    .filter((line) => wanted.test(line))
    .join("\n");
}

/** Notatka postępu z wierszy wyjścia: ostatnia wartość pierwszej grupy wyrażenia jako procent. */
function progressWatcher(call: Call): ((line: string) => void) | undefined {
  const pattern = compileFilter(textOf(call.input, "progress_regex"), "progress_regex");
  if (pattern === undefined) return undefined;
  return (line) => {
    const found = pattern.exec(line);
    if (found?.[1] !== undefined) call.context.emit("postęp " + found[1] + "%");
  };
}

function commandsOf(call: Call): string[] {
  const single = textOf(call.input, "command");
  const many = listOf(call.input, "commands");
  if ((single === "") === (many.length === 0)) throw invalid("Podaj dokładnie jedno z pól: command albo commands.");
  return single === "" ? many : [single];
}

function rejectWaitingCommands(call: Call, commands: readonly string[], stdin: string): void {
  const windows = call.pool === "windows";
  for (const command of commands) rejectWaitingCommand(command, windows ? "powershell" : "bash", { platform: windows ? "windows" : "unix", ...(stdin === "" ? {} : { stdin }) });
}

/** Wykonuje polecenie albo kolejne polecenia w maszynie; seria kończy się na pierwszym błędzie. */
async function toolExec(call: Call): Promise<ToolResult> {
  const commands = commandsOf(call);
  const cwd = workDirectory(call);
  const env = environmentOf(call);
  const stdin = textOf(call.input, "stdin");
  rejectWaitingCommands(call, commands, stdin);
  const mode = textOf(call.input, "output") || "auto";
  const shaping: Shaping = { mode, filter: compileFilter(textOf(call.input, "output_filter"), "output_filter"), quiet: flagOf(call.input, "quiet_on_success") };
  const timeoutS = Math.min(numberOf(call.input, "timeout_s") ?? call.settings.numbers.EXEC_TIMEOUT_DEFAULT_S, call.settings.numbers.EXEC_TIMEOUT_MAX_S);
  const watcher = progressWatcher(call);
  const wrap = call.pool === "windows" ? wrapWindows : wrapUnix;
  const blocks: string[] = [];
  const codes: number[] = [];
  for (const [index, command] of commands.entries()) {
    const result = await runCommand(call, wrap(command, cwd, env, stdin), timeoutS, watcher);
    const body = shapeOutput(result, shaping);
    const label = commands.length > 1 ? "[" + (index + 1) + "/" + commands.length + "] " : "";
    blocks.push(label + statusLine(result) + (body === "" ? "" : "\n" + body));
    codes.push(result.code);
    if (result.code !== 0) break;
  }
  const failed = codes.at(-1) !== 0;
  if (failed && codes.length < commands.length) blocks.push("pominięto " + (commands.length - codes.length) + " kolejnych poleceń");
  return { text: blocks.join("\n"), isError: failed, keep: mode === "head" ? "head" : "tail", exitCode: codes.at(-1) ?? null, data: { exit_codes: codes } };
}

export { unixQuote, powershellQuote, wrapUnix, wrapWindows, runCommand, shapeOutput, toolExec };
