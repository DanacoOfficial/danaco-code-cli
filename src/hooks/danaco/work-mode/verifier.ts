// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Część weryfikatora pracy niezależna od obsługi zdarzeń: ścieżki i plik werdyktu, wpis stanu
// `verification` oraz terminy. Port verifier.py.

import { randomUUID } from "node:crypto";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import { PyAttributeError, PyTypeError, PyValueError, isDict, joinPaths, pyGet, pyIndex, pyIter, pyTypeName } from "../gate/python.ts";
import { pythonIsDigit } from "./python-digits.ts";
import { floatOf, intOf } from "./python-coerce.ts";
import { decodeText, readPythonFile } from "./python-process.ts";
import { PythonDecodeError, isOsError } from "./python-io.ts";
import { PythonJsonError, isPyDict, parsePythonJson, pyFloat, pyTruthy, pythonDumps } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

const VERIFIER = defineGroup("VERIFIER", {
  PROCESS: { kind: "optional" },
  DETACHED: { kind: "optional" },
  DEAD_AFTER_S: { kind: "optional" },
});

/** Zapas czasu na dopisanie wyniku po upływie czasu weryfikatora. */
const GRACE_SECONDS = 60;
const DEFAULT_ATTEMPTS = 3;
const DEFAULT_DEAD_AFTER_SECONDS = 10;

interface VerifierDeps {
  readonly clock: Clock;
  readonly pid: number;
  readonly newId?: () => string;
}

function processVerifier(env: EnvSource): boolean {
  return readGroup(VERIFIER, env).PROCESS === "1";
}

function modeDetached(env: EnvSource): boolean {
  return (readGroup(VERIFIER, env).DETACHED ?? "1") !== "0";
}

/**
 * Po tylu sekundach od startu brak procesu i brak werdyktu oznacza awarię; wartość zmienia
 * DANACO_VERIFIER_DEAD_AFTER_S.
 */
function deadAfterSeconds(env: EnvSource): number {
  const text = readGroup(VERIFIER, env).DEAD_AFTER_S ?? String(DEFAULT_DEAD_AFTER_SECONDS);
  try {
    const seconds = floatOf(text);
    return seconds > 0 ? seconds : 0;
  } catch (failure) {
    if (failure instanceof PyValueError) return DEFAULT_DEAD_AFTER_SECONDS;
    throw failure;
  }
}

function attemptsNumber(config: PyDict): number {
  try {
    return Math.max(1, intOf(pyGet(config, "proby_weryfikatora", DEFAULT_ATTEMPTS)));
  } catch (failure) {
    if (failure instanceof PyTypeError || failure instanceof PyValueError) return DEFAULT_ATTEMPTS;
    throw failure;
  }
}

function verdictPath(stateDirectory: string, session: string, verificationId: string): string {
  return joinPaths(stateDirectory, `werdykt-${session}-${verificationId}.json`);
}

function newVerification(deps: VerifierDeps, points: readonly number[], attempt = 1, scope = "praca", kind = "points"): PyDict {
  const id = (deps.newId ?? (() => randomUUID().replaceAll("-", "")))().slice(0, 12);
  return {
    id,
    start: pyFloat(deps.clock.now() / 1000),
    points: [...points].sort((left, right) => left - right),
    attempt,
    bounced: false,
    quiet_stop: false,
    scope,
    kind,
  };
}

/** Zapis atomowy z prawami 0600: czytelnik nigdy nie widzi pliku w połowie. */
function writeVerdict(path: string, payload: PyDict, pid: number): void {
  const temporary = `${path}.${pid}.tmp`;
  writeFileSync(temporary, pythonDumps(payload, false, false), { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, path);
}

function loadVerdict(path: string): PyDict | null {
  let data: PyValue;
  try {
    data = parsePythonJson(decodeText(readPythonFile(path)));
  } catch (failure) {
    if (isOsError(failure) || failure instanceof PythonDecodeError || failure instanceof PythonJsonError) return null;
    throw failure;
  }
  return isPyDict(data) ? data : null;
}

function removeVerdict(path: string): void {
  try {
    unlinkSync(path);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
  }
}

function lengthOf(value: unknown): number {
  if (typeof value === "string" || Array.isArray(value) || isDict(value)) return pyIter(value).length;
  throw new PyTypeError(`object of type '${pyTypeName(value)}' has no len()`);

}

/** Ile sekund proces ma na wynik: dowody wszystkich punktów, weryfikator i zapas. */
function deadlineSeconds(verification: PyDict, config: PyDict): number {
  if (pyGet(verification, "kind") === "plan") return floatOf(pyGet(config, "czas_oceny_planu_s", 600)) + GRACE_SECONDS;
  const count = lengthOf(pyGet(verification, "points", []));
  return count * floatOf(pyIndex(config, "czas_dowodu_s")) + floatOf(pyIndex(config, "czas_weryfikatora_s")) + GRACE_SECONDS;
}

function expired(clock: Clock, verification: PyDict, config: PyDict, now?: number): boolean {
  const current = now ?? clock.now() / 1000;
  return current - floatOf(pyGet(verification, "start", 0)) > deadlineSeconds(verification, config);
}

/** Wyniki dowodów z pliku (klucze JSON są napisami) z powrotem na numery punktów. */
function resultsWithVerdict(verdict: PyDict): Map<number, PyDict> {
  const stored = pyGet(verdict, "results");
  const raw = pyTruthy(stored) ? stored : {};
  if (!isDict(raw)) throw new PyAttributeError(`'${pyTypeName(raw)}' object has no attribute 'items'`);
  const results = new Map<number, PyDict>();
  for (const [key, value] of Object.entries(raw)) {
    if (!pythonIsDigit(key.replace(/^-+/, "")) || !isPyDict(value as PyValue)) continue;
    results.set(intOf(key), value as PyDict);
  }
  return results;
}

export {
  VERIFIER,
  GRACE_SECONDS,
  DEFAULT_ATTEMPTS,
  processVerifier,
  modeDetached,
  deadAfterSeconds,
  attemptsNumber,
  verdictPath,
  newVerification,
  writeVerdict,
  loadVerdict,
  removeVerdict,
  deadlineSeconds,
  expired,
  resultsWithVerdict,
};
export type { VerifierDeps };
