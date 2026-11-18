// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Przerywanie tury agenta w chwili wiadomości Danaco Official: żądania `interrupt` i nowej tury
// wpisywane do wejścia klienta uruchomionego w trybie `--input-format stream-json`.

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

/** Środowisko, proces i zegar. */
interface ProcessDeps {
  readonly env: EnvSource;
  readonly pid: number;
  readonly clock: Clock;
}

/** Czy klient czyta polecenia ze strumienia z potoku, do którego wolno pisać. */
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

/** Wpisuje jeden wiersz JSON do wejścia klienta; true, gdy trafił. */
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

/** Żądanie przerwania tury (jak przycisk stop). */
function interruptTurn(deps: ProcessDeps, client: number | null): boolean {
  const nanoseconds = BigInt(Math.trunc(deps.clock.now())) * 1_000_000n;
  const id = `danaco-praca-${deps.pid}-${nanoseconds}`;
  return typeToClient(client, { type: "control_request", request_id: id, request: { subtype: "interrupt" } });
}

/** Nowa tura wiadomością wpisaną do wejścia klienta. */
function resumeTurn(client: number | null, text: string, session = ""): boolean {
  const message = { role: "user", content: text };
  return typeToClient(client, { type: "user", message, parent_tool_use_id: null, session_id: session });
}

/** (ppid, pgrp, stan) procesu albo null, gdy nie istnieje. */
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

/** Wszystkie procesy nadrzędne procesu, bez init. */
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

/** Nazwa procesu z `comm`; pusty napis przy błędzie. */
function processName(pid: number): string {
  try {
    return pythonStrip(decodeReplace(readFileSync(`/proc/${pid}/comm`)));
  } catch (failure) {
    if (isOsError(failure)) return "";
    throw failure;
  }
}

/** Najbliższy proces nadrzędny, który nie jest powłoką ani interpreterem hooka: sam klient. */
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

/** Wiersz poleceń procesu z `cmdline`; pusty napis przy błędzie. */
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
