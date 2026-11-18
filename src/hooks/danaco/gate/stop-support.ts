// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wspólny agentów Stop kontroli odpowiedzi: zależności, odczyt transkryptu i konto sesji.

import { readFileSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { ControlBase, JsonObject } from "../control-base.ts";
import type { HookMessages } from "../messages.ts";
import { pythonStrip } from "../python-format.ts";
import { PythonFloat, isPyDict, parsePythonJson, pyStr, pyTruthy } from "../work-mode/python-value.ts";
import type { PyDict, PyValue } from "../work-mode/python-value.ts";
import { PythonDecodeError, decodeUtf8, isOsError, readTextLines } from "../work-mode/python-io.ts";

/** Zależności agenta Stop; `processAccount` odpowiada `pwd.getpwuid(os.geteuid())`. */
interface StopAgentDeps {
  readonly env: EnvSource;
  readonly messages: HookMessages;
  readonly control: ControlBase;
  readonly roleFile: string;
  readonly processAccount: () => string | null;
  readonly stateFallbackDirectory: string;
}

/** Zmienna konta sesji `DANACO_SESSION_ACCOUNT`. */
const SESSION_ACCOUNT = defineGroup("SESSION", { ACCOUNT: { kind: "optional" } });

const ACCOUNT_VARIABLE = "DANACO_ACCOUNT";

/** Konto deweloperskie rozpoznawane domyślnie. */
const DEVELOPER_ACCOUNT = "danaco-official";

const ZERO_WIDTH = /[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;

/** Czyta transkrypt jak agent serwera: błąd systemu daje listę pustą, zły UTF-8 wyjątek; złe wiersze są pomijane. */
function readTranscript(path: string): JsonObject[] {
  if (path.includes("\0")) throw new PythonDecodeError("embedded null byte");
  let rows: string[];
  try {
    rows = readTextLines(path);
  } catch (failure) {
    if (isOsError(failure)) return [];
    throw failure;
  }
  const lines: JsonObject[] = [];
  for (const row of rows) {
    const stripped = pythonStrip(row);
    if (stripped === "") continue;
    let parsed: PyValue;
    try {
      parsed = parsePythonJson(stripped);
    } catch {
      continue;
    }
    if (isPyDict(parsed)) lines.push(parsed as JsonObject);
  }
  return lines;
}

/** Zwraca konto sesji ze zmiennych środowiska, a bez nich konto procesu. */
function sessionAccount(deps: StopAgentDeps): string | null {
  const names = [readGroup(SESSION_ACCOUNT, deps.env).ACCOUNT, deps.env[ACCOUNT_VARIABLE]];
  for (const name of names) {
    const value = pythonStrip(name ?? "");
    if (value !== "") return value;
  }
  return deps.processAccount();
}

/** Czyta wykaz kont deweloperskich z pliku ról; błędny plik daje konto domyślne, a `restrictToDefault` część wspólną z nim. */
function developerAccounts(roleFile: string, restrictToDefault: boolean): ReadonlySet<string> {
  const fallback = new Set([DEVELOPER_ACCOUNT]);
  try {
    const data = parsePythonJson(decodeUtf8(readFileSync(roleFile)));
    if (!isPyDict(data)) return fallback;
    const accounts = data["developer_accounts"];
    if (Array.isArray(accounts) && accounts.length > 0 && accounts.every((item) => typeof item === "string")) {
      const listed = new Set(accounts as string[]);
      return restrictToDefault ? new Set([...fallback].filter((item) => listed.has(item))) : listed;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

/** Długość napisu w punktach kodowych, jak `len()`. */
function pythonLength(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

class PythonIntError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

/** Zamienia wartość JSON na liczbę całkowitą jak `int()`; wartości niedozwolone dają błąd. */
function pythonInt(value: PyValue): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof PythonFloat) return value.value;
  if (typeof value === "number") {
    if (Number.isNaN(value)) throw new PythonIntError("ValueError", "cannot convert float NaN to integer");
    if (!Number.isFinite(value)) throw new PythonIntError("OverflowError", "cannot convert float infinity to integer");
    return Math.trunc(value);
  }
  if (typeof value === "string") {
    const stripped = pythonStrip(value);
    if (!/^[+-]?\d+(?:_\d+)*$/.test(stripped)) throw new PythonIntError("ValueError", "invalid literal for int()");
    return Number(stripped.replaceAll("_", ""));
  }
  throw new PythonIntError("TypeError", "int() argument must be a string, a bytes-like object or a real number");
}

/** Zdarzenie z identyfikatorem sesji w postaci tekstu jak `str(event.get("session_id") or "")`. */
function withholdEvent(event: PyDict): JsonObject {
  return { ...event, session_id: pyTruthy(event["session_id"]) ? pyStr(event["session_id"]) : "" };
}

/** Zamienia znaki podobne według tabeli, jak `str.translate`. */
function homoglyphFolder(table: Readonly<Record<string, string>>): (text: string) => string {
  const pattern = new RegExp("[" + Object.keys(table).join("") + "]", "g");
  return (text) => text.replace(pattern, (letter) => table[letter] ?? letter);
}

export { ACCOUNT_VARIABLE, DEVELOPER_ACCOUNT, PythonIntError, ZERO_WIDTH, developerAccounts, homoglyphFolder, pythonInt, pythonLength, readTranscript, sessionAccount, withholdEvent };
export type { StopAgentDeps };
