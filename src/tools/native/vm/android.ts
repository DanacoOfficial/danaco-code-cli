// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { cleanOutput } from "../core/index.ts";
import type { ToolResult } from "../core/index.ts";
import { clientValue, flagOf, invalid, numberOf, profileOf, runClient, textOf } from "./call.ts";
import type { Call } from "./call.ts";
import { mergedOutput } from "./client.ts";
import { runCommand } from "./exec.ts";
import { CLIENT_FLAGS, CLIENT_OPERATIONS } from "./names.ts";
import { clientOutcome, failure, isRecord, parseJson } from "./output.ts";
import type { Json } from "./output.ts";
import { AREA, findMachine, updateCallMachine } from "./state.ts";

/** Liczba wierszy bufora awarii dołączanych po nieudanym starcie aplikacji. */
const CRASH_LINES = 30;
/** Liczba ramek stosu spoza pakietu zachowywanych, gdy pakiet nie jest znany. */
const FRAMES_KEPT = 5;
const FRAME_PATTERN = /\bat [\w.$<>]+\(/;
const STAMP_PATTERN = /^(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/;
/** Polecenie urządzenia podające jego czas w zapisie wierszy dziennika. */
const DEVICE_CLOCK = "date '+%m-%d %H:%M:%S'";
const DEVICE_CLOCK_TIMEOUT_S = 30;

/** Czas urządzenia w zapisie dziennika albo pusty napis, gdy urządzenie go nie podało. */
async function deviceStamp(call: Call): Promise<string> {
  const result = await runCommand({ ...call, input: {} }, DEVICE_CLOCK, DEVICE_CLOCK_TIMEOUT_S);
  const found = /^\d\d-\d\d \d\d:\d\d:\d\d$/m.exec(result.stdout);
  return result.code === 0 && found !== null ? found[0] : "";
}

/** Skraca ślady stosu: ramki pakietu aplikacji zostają, pozostałe są zastępowane licznikiem. */
function shortenTraces(lines: readonly string[], pkg: string): string[] {
  const kept: string[] = [];
  let dropped = 0;
  let run = 0;
  const flush = (): void => {
    if (dropped > 0) kept.push("  … " + dropped + " ramek pominiętych");
    dropped = 0;
  };
  for (const line of lines) {
    if (!FRAME_PATTERN.test(line)) {
      flush();
      run = 0;
      kept.push(line);
      continue;
    }
    run += 1;
    if (pkg === "" ? run <= FRAMES_KEPT : line.includes(pkg)) kept.push(line);
    else dropped += 1;
  }
  flush();
  return kept;
}

/**
 * Wiersze dziennika od chwili ostatniego uruchomienia aplikacji; wiersze bez znacznika czasu zostają.
 * Znacznik urządzenia `stamp` jest porównywany wprost, bez udziału zegara i strefy czasowej serwera.
 */
function sinceLaunch(lines: readonly string[], launchedAt: number, stamp = ""): string[] {
  if (stamp !== "") return lines.filter((line) => !STAMP_PATTERN.test(line) || line.slice(0, stamp.length) >= stamp);
  const launched = new Date(launchedAt);
  return lines.filter((line) => {
    const found = STAMP_PATTERN.exec(line);
    if (found === null) return true;
    const [month, day, hour, minute, second] = found.slice(1).map(Number) as [number, number, number, number, number];
    return new Date(launched.getFullYear(), month - 1, day, hour, minute, second).getTime() >= launchedAt - 1000;
  });
}

/** Pobiera dziennik urządzenia: domyślnie poziom ostrzeżeń i wyższy, powtórzenia zwinięte, ślady stosu skrócone. */
async function readLogcat(call: Call, pkg: string, lines: number | null, sinceStart: boolean): Promise<ToolResult> {
  const operation: string[] = [CLIENT_OPERATIONS.logcat];
  if (pkg !== "") operation.push(clientValue(pkg, "package"));
  if (lines !== null) operation.push(CLIENT_FLAGS.lines, String(lines));
  operation.push(CLIENT_FLAGS.filter, textOf(call.input, "filter") || "*:" + (textOf(call.input, "level") || "W"));
  const result = await runClient(call, operation, call.settings.numbers.RUN_TIMEOUT_S);
  if (result.code !== 0) return failure(result);
  let rows = mergedOutput(result).split("\n");
  const machine = findMachine(call.context, call.pool, call.vmSession, profileOf(call));
  const launchedAt = machine?.launchedAt ?? null;
  if (sinceStart && launchedAt !== null) rows = sinceLaunch(rows, launchedAt, machine?.launchStamp ?? "");
  const text = cleanOutput(shortenTraces(rows, pkg).join("\n"));
  return { text: text === "" ? "brak wierszy dziennika" : text, keep: "tail", data: { lines: text === "" ? 0 : text.split("\n").length } };
}

async function toolLogcat(call: Call): Promise<ToolResult> {
  return readLogcat(call, textOf(call.input, "package"), numberOf(call.input, "lines"), flagOf(call.input, "since_start"));
}

/** Uruchamia aplikację; po błędzie dołącza bufor awarii pakietu, po powodzeniu opcjonalnie wiersze dziennika. */
async function launchPackage(call: Call, pkg: string, activity: string, logcatLines: number | null): Promise<ToolResult> {
  const operation = [CLIENT_OPERATIONS.launch, clientValue(pkg, "package"), ...(activity === "" ? [] : [clientValue(activity, "activity")])];
  const launchedAt = call.context.clock.now();
  const stamp = await deviceStamp(call);
  const result = await runClient(call, operation, call.settings.numbers.RUN_TIMEOUT_S);
  if (result.code !== 0) {
    const crash = await readLogcat({ ...call, input: { level: "E" } }, pkg, CRASH_LINES, false);
    const failed = failure(result);
    return { ...failed, text: failed.text + "\n--- dziennik pakietu ---\n" + crash.text };
  }
  updateCallMachine(call, (machine) => {
    machine.launchedAt = launchedAt;
    machine.launchStamp = stamp === "" ? null : stamp;
  });
  const started = clientOutcome(result, "uruchomiono " + pkg);
  if (logcatLines === null) return started;
  const log = await readLogcat(call, pkg, logcatLines, true);
  return { text: started.text + "\n--- dziennik pakietu ---\n" + log.text, data: started.data, keep: "tail" };
}

async function toolRun(call: Call): Promise<ToolResult> {
  return launchPackage(call, textOf(call.input, "package"), textOf(call.input, "activity"), numberOf(call.input, "logcat_lines"));
}

function packageOf(response: Json | undefined): string {
  if (!isRecord(response)) return "";
  const value = response["pakiet"] ?? response["package"];
  return typeof value === "string" ? value : "";
}

/** Instaluje plik APK albo AAB; z `run=true` uruchamia aplikację w tym samym wywołaniu. */
async function toolInstall(call: Call): Promise<ToolResult> {
  const file = clientValue(textOf(call.input, "file"), "file");
  const result = await runClient(call, [CLIENT_OPERATIONS.install, file], call.settings.numbers.INSTALL_TIMEOUT_S);
  const installed = clientOutcome(result, "zainstalowano " + file);
  if (result.code !== 0 || !flagOf(call.input, "run")) return installed;
  const pkg = textOf(call.input, "package") || packageOf(parseJson(result.stdout));
  if (pkg === "") throw invalid("Instalacja zakończona, ale odpowiedź nie podaje nazwy pakietu.", "Uruchom aplikację narzędziem VmAndroidRun z polem package.");
  const launched = await launchPackage(call, pkg, textOf(call.input, "activity"), numberOf(call.input, "logcat_lines"));
  return { ...launched, text: installed.text + "\n" + launched.text };
}

function elementsOf(json: Json | undefined): Record<string, Json>[] | undefined {
  if (Array.isArray(json)) return json.filter(isRecord);
  if (!isRecord(json)) return undefined;
  const list = Object.values(json).find((value) => Array.isArray(value) && value.some(isRecord));
  return Array.isArray(list) ? list.filter(isRecord) : undefined;
}

function firstText(element: Record<string, Json>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = element[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return "";
}

/** Wiersz elementu interfejsu `tekst|id-zasobu x,y`; pusty napis dla elementu bez tekstu, który nie jest klikalny. */
function elementLine(element: Record<string, Json>): string {
  const label = firstText(element, ["tekst", "text", "opis", "content-desc"]);
  const clickable = element["klikalny"] === true || element["clickable"] === true;
  if (label === "" && !clickable) return "";
  const center = Array.isArray(element["srodek"]) ? element["srodek"] : [element["x"] ?? "?", element["y"] ?? "?"];
  return label + "|" + firstText(element, ["id", "zasob", "resource-id"]) + " " + String(center[0]) + "," + String(center[1]);
}

/** Elementy interfejsu urządzenia: klikalne i z tekstem, zawężone wyrażeniem `find`; pełne drzewo w pliku sesji. */
async function toolUi(call: Call): Promise<ToolResult> {
  let wanted: RegExp;
  try {
    wanted = new RegExp(textOf(call.input, "find"), "i");
  } catch {
    throw invalid("Pole find nie jest poprawnym wyrażeniem regularnym.");
  }
  const result = await runClient(call, [CLIENT_OPERATIONS.ui], call.settings.numbers.SHORT_TIMEOUT_S);
  if (result.code !== 0) return failure(result);
  const elements = elementsOf(parseJson(result.stdout));
  const all = elements === undefined ? mergedOutput(result).split("\n") : elements.map(elementLine).filter((line) => line !== "");
  const shown = all.filter((line) => wanted.test(line));
  const tree = call.context.session.write(AREA + "/ui/" + call.context.call.id + ".txt", result.stdout);
  const total = elements === undefined ? all.length : elements.length;
  return { text: ["elementy: " + shown.length + " z " + total + "; pełne drzewo: " + tree, ...shown].join("\n"), data: { shown: shown.length, total, tree } };
}

export { shortenTraces, sinceLaunch, elementLine, toolLogcat, toolRun, toolInstall, toolUi };
