// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/interruption.
//
// Odpowiedzialność: moduł przerywa bieżącą turę agenta i rozpoczyna nową, wpisując żądania przerwania
// oraz nowej tury do wejścia klienta pracującego w trybie strumienia JSON; udostępnia też funkcje
// wyznaczania procesów nadrzędnych oraz identyfikatora procesu klienta.
//
// Zależności: biblioteka standardowa node:fs, moduł config (grupy zmiennych), typ Clock oraz moduły
// python-format, work-mode/python-io i work-mode/python-value.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { closeSync, constants, openSync, readFileSync, readlinkSync, writeSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import { pythonSplit, pythonStrip } from "../python-format.ts";
import { decodeReplace, isOsError } from "./python-io.ts";
import { pythonDumps } from "./python-value.ts";
import type { PyDict } from "./python-value.ts";

/** Grupa WORK: jawny identyfikator procesu klienta. */
const CLIENT = defineGroup("WORK", { CLIENT_PID: { kind: "optional" } });

/** Powłoki pomijane przy szukaniu klienta. */
const SHELL: ReadonlySet<string> = new Set(["sh", "bash", "dash", "zsh", "fish"]);

/** Zależności operacji na procesach: środowisko konfiguracji, identyfikator procesu oraz zegar. */
interface ProcessDeps {
  readonly env: EnvSource;
  readonly pid: number;
  readonly clock: Clock;
}

/**
 * Rozstrzyga, czy klient odczytuje polecenia ze strumienia doprowadzonego potokiem, do którego
 * dopuszczalny jest zapis.
 *
 * @param client Identyfikator procesu klienta.
 * @returns Wartość prawda, gdy wejście klienta jest potokiem, a klient pracuje w trybie strumienia JSON.
 */
function inputStreaming(client: number): boolean {
  let args: string[];
  try {
    if ((readlinkSync(`/proc/${client}/fd/0`).split(":", 1)[0] as string) !== "pipe") return false;
    args = decodeReplace(readFileSync(`/proc/${client}/cmdline`)).split("\0");
  } catch (failure) {
    if (isOsError(failure)) return false;
    throw failure;
  }
  if (args.includes("--input-format=stream-json")) return true;
  return args.some((arg, index) => arg === "--input-format" && index + 1 < args.length && args[index + 1] === "stream-json");
}

/**
 * Wpisuje pojedynczy wiersz JSON do wejścia klienta.
 *
 * @param client Identyfikator procesu klienta albo wartość pusta.
 * @param value Wartość zapisywana jako wiersz JSON.
 * @returns Wartość prawda, gdy zapis do wejścia klienta powiódł się; w przeciwnym razie wartość fałsz.
 */
function typeToClient(client: number | null, value: PyDict): boolean {
  if (!client || !inputStreaming(client)) return false;
  let descriptor: number;
  try {
    descriptor = openSync(`/proc/${client}/fd/0`, constants.O_WRONLY | constants.O_NONBLOCK);
  } catch (failure) {
    if (isOsError(failure)) return false;
    throw failure;
  }
  try {
    writeSync(descriptor, Buffer.from(pythonDumps(value, false, false) + "\n", "utf8"));
  } catch (failure) {
    if (isOsError(failure)) return false;
    throw failure;
  } finally {
    closeSync(descriptor);
  }
  return true;
}

/**
 * Wysyła do klienta żądanie przerwania bieżącej tury.
 *
 * @param deps Zależności operacji na procesach.
 * @param client Identyfikator procesu klienta albo wartość pusta.
 * @returns Wartość prawda, gdy żądanie trafiło do wejścia klienta.
 */
function interruptTurn(deps: ProcessDeps, client: number | null): boolean {
  const nanoseconds = BigInt(Math.trunc(deps.clock.now())) * 1_000_000n;
  const id = `danaco-praca-${deps.pid}-${nanoseconds}`;
  return typeToClient(client, { type: "control_request", request_id: id, request: { subtype: "interrupt" } });
}

/**
 * Rozpoczyna nową turę, wpisując wiadomość do wejścia klienta.
 *
 * @param client Identyfikator procesu klienta albo wartość pusta.
 * @param text Treść wiadomości rozpoczynającej nową turę.
 * @param session Identyfikator sesji dołączany do wiadomości.
 * @returns Wartość prawda, gdy wiadomość trafiła do wejścia klienta.
 */
function resumeTurn(client: number | null, text: string, session = ""): boolean {
  const message = { role: "user", content: text };
  return typeToClient(client, { type: "user", message, parent_tool_use_id: null, session_id: session });
}

/**
 * Odczytuje podstawowe pola stanu procesu.
 *
 * @param pid Identyfikator procesu.
 * @returns Trójka z identyfikatorem procesu nadrzędnego, identyfikatorem grupy procesów oraz stanem
 *   procesu, albo wartość null, gdy proces nie istnieje.
 */
function fieldStat(pid: number): [number, number, string] | null {
  let text: string;
  try {
    text = decodeReplace(readFileSync(`/proc/${pid}/stat`));
  } catch (failure) {
    if (isOsError(failure)) return null;
    throw failure;
  }
  const cut = text.lastIndexOf(")");
  if (cut < 0) return null;
  const rest = pythonSplit(text.slice(cut + 1));
  const [state, parent, group] = [rest[0], rest[1], rest[2]];
  if (state === undefined || parent === undefined || group === undefined) return null;
  if (!/^[+-]?[0-9]+$/.test(parent) || !/^[+-]?[0-9]+$/.test(group)) return null;
  return [Number(parent), Number(group), state];
}

/**
 * Wyznacza zbiór wszystkich procesów nadrzędnych procesu, z pominięciem procesu początkowego systemu.
 *
 * @param deps Zależności dostarczające identyfikator procesu.
 * @param start Opcjonalny identyfikator procesu początkowego; domyślnie identyfikator z zależności.
 * @returns Zbiór identyfikatorów procesów nadrzędnych.
 */
function ancestors(deps: Pick<ProcessDeps, "pid">, start?: number | null): Set<number> {
  let pid = start ?? deps.pid;
  const result = new Set<number>();
  while (pid > 1) {
    const fields = fieldStat(pid);
    if (fields === null) break;
    pid = fields[0];
    if (pid > 1) result.add(pid);
  }
  return result;
}

/**
 * Odczytuje nazwę procesu.
 *
 * @param pid Identyfikator procesu.
 * @returns Nazwa procesu albo łańcuch pusty przy błędzie odczytu.
 */
function processName(pid: number): string {
  try {
    return pythonStrip(decodeReplace(readFileSync(`/proc/${pid}/comm`)));
  } catch (failure) {
    if (isOsError(failure)) return "";
    throw failure;
  }
}

/**
 * Wyznacza identyfikator procesu klienta jako najbliższy proces nadrzędny, który nie jest powłoką
 * ani interpreterem obsługi zdarzeń.
 *
 * @param deps Zależności operacji na procesach.
 * @param start Opcjonalny identyfikator procesu początkowego; domyślnie identyfikator z zależności.
 * @returns Identyfikator procesu klienta albo wartość null, gdy nie da się go ustalić.
 */
function pidClient(deps: ProcessDeps, start?: number | null): number | null {
  const explicit = pythonStrip(readGroup(CLIENT, deps.env).CLIENT_PID ?? "");
  if (/^[0-9]+$/.test(explicit)) return Number(explicit);
  let pid = start ?? deps.pid;
  while (pid > 1) {
    const fields = fieldStat(pid);
    if (fields === null) return null;
    pid = fields[0];
    const name = processName(pid);
    if (pid > 1 && name && !SHELL.has(name) && !name.startsWith("python")) return pid;
  }
  return null;
}

/**
 * Odczytuje wiersz polecenia, którym uruchomiono proces.
 *
 * @param pid Identyfikator procesu.
 * @returns Wiersz polecenia procesu albo łańcuch pusty przy błędzie odczytu.
 */
function rowCommands(pid: number): string {
  try {
    return decodeReplace(Buffer.from(readFileSync(`/proc/${pid}/cmdline`).toString("latin1").replaceAll("\0", " "), "latin1"));
  } catch (failure) {
    if (isOsError(failure)) return "";
    throw failure;
  }
}

export { CLIENT, SHELL, inputStreaming, typeToClient, interruptTurn, resumeTurn, ancestors, fieldStat, processName, pidClient, rowCommands };
export type { ProcessDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
