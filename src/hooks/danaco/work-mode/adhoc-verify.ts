// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/adhoc-verify.
//
// Odpowiedzialność: moduł realizuje doraźną niezależną ocenę zmian: zbiera różnicę względem
// bieżącego stanu repozytorium, przekazuje ją weryfikatorowi, zapisuje zadanie oraz wynik oceny i
// składa tekst wyniku zwracany przy najbliższym zdarzeniu.
//
// Zależności: biblioteki standardowe node:crypto i node:fs, typy Clock i HookMessages, moduły
// gate/python i python-format oraz moduły work-mode evidence, goal, python-io, python-process,
// python-value i verifier.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import { PyAttributeError, PyTypeError, isDict, isDirectory, joinPaths, pyGet, pyIndex, pyIter, pyStr, pyTruthy, pyTypeName } from "../gate/python.ts";
import { pythonStrip } from "../python-format.ts";
import { callVerifier, configuration, modelVerifier } from "./evidence.ts";
import type { EvidenceDeps } from "./evidence.ts";
import { readGoal } from "./goal.ts";
import type { GoalDeps } from "./goal.ts";
import { isOsError, decodeIgnoreTail, headCodePoints, PythonDecodeError } from "./python-io.ts";
import { ProcessTimeout, decodeText, readPythonFile, runProcess } from "./python-process.ts";
import { PythonJsonError, isPyDict, parsePythonJson, pyFloat, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { removeVerdict, writeVerdict } from "./verifier.ts";

const CHANGES_LIMIT_BYTES = 60 * 1024;
const MODEL = "opus-5-5";
const MAX_REASONS = 3;

/** Funkcje weryfikatora i celu sesji, które moduł wywołuje; wiąże je `bindAdhocPorts`. */
interface AdhocPorts {
  readonly configuration: () => PyDict;
  readonly modelVerifier: (name: string, config: PyDict) => string;
  readonly callVerifier: (prompt: string, model: string, config: PyDict) => PyDict;
  readonly readGoal: (sessionId: string) => string;
}

/** Zależności doraźnej oceny: komunikaty, porty weryfikatora i celu, zegar oraz identyfikator procesu. */
interface AdhocDeps {
  readonly messages: HookMessages;
  readonly ports: AdhocPorts;
  readonly clock: Clock;
  readonly pid: number;
  readonly newId?: () => string;
  readonly sleep?: (milliseconds: number) => void;
}

/** Wiąże porty z modułami dowodów i celu sesji. */
function bindAdhocPorts(evidence: EvidenceDeps, goal: GoalDeps): AdhocPorts {
  return {
    configuration: () => configuration(evidence),
    modelVerifier: (name, config) => modelVerifier(evidence, name, config),
    callVerifier: (prompt, model, config) => callVerifier(evidence, prompt, model, config),
    readGoal: (sessionId) => readGoal(goal, sessionId),
  };
}

/**
 * Składa ścieżkę pliku wyniku doraźnej oceny dla zadanej sesji i identyfikatora zadania.
 *
 * @param stateDirectory Katalog stanu, w którym przechowywane są pliki wyników.
 * @param session Identyfikator sesji.
 * @param id Identyfikator zadania oceny.
 * @returns Ścieżka pliku wyniku oceny.
 */
function resultFile(stateDirectory: string, session: string, id: string): string {
  return joinPaths(stateDirectory, `dorazna-${session}-${id}.json`);
}

/**
 * Sprowadza wartość do tekstu pozbawionego otaczających białych znaków, wymagając typu łańcucha.
 *
 * @param value Wartość wejściowa.
 * @returns Tekst bez otaczających białych znaków albo łańcuch pusty dla wartości fałszywej.
 * @throws PyAttributeError, gdy wartość prawdziwa nie jest łańcuchem znaków.
 */
function stripText(value: unknown): string {
  if (!pyTruthy(value)) return "";
  if (typeof value !== "string") throw new PyAttributeError(`'${pyTypeName(value)}' object has no attribute 'strip'`);
  return pythonStrip(value);
}

/**
 * Uruchamia polecenie z ograniczonym limitem czasu i przechwytuje jego standardowe wyjście.
 *
 * @param command Polecenie złożone z programu oraz argumentów.
 * @returns Struktura z kodem zakończenia i standardowym wyjściem albo wartość null przy błędzie
 *   uruchomienia lub przekroczeniu limitu czasu.
 */
function capture(command: readonly string[]): { code: number; stdout: string } | null {
  let result;
  try {
    result = runProcess(command, { timeoutSeconds: 10 });
  } catch (failure) {
    if (isOsError(failure) || failure instanceof ProcessTimeout) return null;
    throw failure;
  }
  decodeText(result.stderrBytes);
  return { code: result.returncode, stdout: decodeText(result.stdoutBytes) };
}

/** Diff względem HEAD i lista plików nieśledzonych, razem do 60 KB; poza repozytorium pusty napis. */
function collectChanges(deps: AdhocDeps, cwd: unknown): string {
  if (typeof cwd !== "string" || !cwd || !isDirectory(cwd)) return "";
  const git = ["git", "-c", "safe.directory=*", "-C", cwd];
  const diff = capture([...git, "diff", "HEAD"]);
  if (diff === null || diff.code !== 0) return "";
  const untracked = capture([...git, "ls-files", "--others", "--exclude-standard"]);
  if (untracked === null) return "";
  let text = diff.stdout;
  if (pythonStrip(untracked.stdout)) text += deps.messages.text("work_mode.adhoc.untracked") + untracked.stdout;
  const encoded = Buffer.from(text, "utf8");
  if (encoded.length > CHANGES_LIMIT_BYTES) text = decodeIgnoreTail(encoded.subarray(0, CHANGES_LIMIT_BYTES)) + deps.messages.text("work_mode.adhoc.truncated");
  return text;
}

/** Kryterium oceny: argument polecenia, a bez niego zlecenie pracy, a bez niego cel sesji. */
function criterion(deps: AdhocDeps, argument: string, state: PyDict, sessionId: string): string {
  if (stripText(argument)) return stripText(argument);
  const work = pyIndex(state, "praca");
  if (stripText(pyGet(work, "zlecenie"))) return stripText(pyIndex(work, "zlecenie"));
  return pythonStrip(deps.ports.readGoal(sessionId));
}

/**
 * Składa treść zapytania do weryfikatora z kryterium oceny oraz zebranych zmian.
 *
 * @param deps Zależności doraźnej oceny.
 * @param criterionText Tekst kryterium oceny.
 * @param changes Zebrane zmiany poddawane ocenie.
 * @returns Treść zapytania do weryfikatora.
 */
function promptText(deps: AdhocDeps, criterionText: unknown, changes: string): string {
  const messages = deps.messages;
  return messages.text("work_mode.adhoc.prompt", {
    criterion: pyTruthy(criterionText) ? pyStr(criterionText) : messages.text("work_mode.adhoc.no_criterion"),
    changes: changes || messages.text("work_mode.adhoc.no_changes"),
  });
}

/** Zadanie weryfikacji zapisane w `state["verification"]["adhoc"]`; funkcja zmienia `state`. */
function prepare(deps: AdhocDeps, state: PyDict, sessionId: string, argument: string, cwd: string): PyDict {
  const id = (deps.newId ?? (() => randomUUID().replaceAll("-", "")))().slice(0, 12);
  const task: PyDict = {
    id,
    start: pyFloat(deps.clock.now() / 1000),
    cwd,
    criterion: headCodePoints(criterion(deps, argument, state, sessionId), 4000),
    status: "trwa",
  };
  if (!Object.hasOwn(state, "verification")) setKey(state, "verification", {});
  const verification = state["verification"];
  if (!isPyDict(verification as PyValue)) throw new PyTypeError(`'${pyTypeName(verification)}' object does not support item assignment`);
  setKey(verification as PyDict, "adhoc", task);
  return task;
}

/** Treść procesu odłączonego: diff, weryfikator i atomowy zapis pliku wyniku; zwraca wynik. */
function execute(deps: AdhocDeps, task: PyDict, stateDirectory: string, session: string): PyDict {
  const result: PyDict = { id: pyIndex(task, "id") as PyValue, finished: null, verdict: "", reason: "", reasons: [], error: "" };
  try {
    const config = deps.ports.configuration();
    const prompt = promptText(deps, pyGet(task, "criterion", ""), collectChanges(deps, pyGet(task, "cwd", "")));
    const answer = deps.ports.callVerifier(prompt, deps.ports.modelVerifier(MODEL, config), config);
    const point = pyIter(pyGet(answer, "punkty", [])).find(isDict) ?? {};
    result["verdict"] = pyGet(point, "werdykt") === "zaliczony" ? "zaliczony" : "niezaliczony";
    const reason = pyGet(point, "powod");
    result["reason"] = headCodePoints(pyStr(pyTruthy(reason) ? reason : ""), 400);
    const reasons = pyGet(point, "powody");
    result["reasons"] = pyIter(pyTruthy(reasons) ? reasons : [])
      .filter((item) => pyTruthy(item))
      .map((item) => headCodePoints(pyStr(item), 300))
      .slice(0, MAX_REASONS);
  } catch (failure) {
    const name = failure instanceof Error ? failure.name : "Exception";
    const message = failure instanceof Error ? failure.message : String(failure);
    result["error"] = headCodePoints(`${name}: ${message}`, 300);
  }
  result["finished"] = pyFloat(deps.clock.now() / 1000);
  writeVerdict(resultFile(stateDirectory, session, pyStr(pyIndex(task, "id"))), result, deps.pid);
  return result;
}

/**
 * Składa tekst wyniku doraźnej oceny do prezentacji.
 *
 * @param deps Zależności doraźnej oceny.
 * @param result Słownik wyniku oceny.
 * @returns Tekst wyniku oceny albo komunikat o jej niedostępności.
 * @throws PyAttributeError, gdy pole werdyktu nie jest łańcuchem znaków.
 */
function resultText(deps: AdhocDeps, result: PyDict): string {
  const messages = deps.messages;
  if (pyTruthy(pyGet(result, "error"))) return messages.text("work_mode.adhoc.unavailable", { error: pyStr(pyGet(result, "error")) });
  const verdict = pyIndex(result, "verdict");
  if (typeof verdict !== "string") throw new PyAttributeError(`'${pyTypeName(verdict)}' object has no attribute 'upper'`);
  const reason = pyGet(result, "reason");
  const lines = [messages.text("work_mode.adhoc.verdict", { model: MODEL, verdict: verdict.toUpperCase(), reason: pyTruthy(reason) ? ` — ${pyStr(reason)}` : "" })];
  const reasons = pyGet(result, "reasons");
  pyIter(pyTruthy(reasons) ? reasons : []).forEach((item, index) => lines.push(`  ${index + 1}. ${pyStr(item)}`));
  return lines.join("\n");
}

/** Odpowiednik `wartość[:count]` dla napisu i listy; inne typy zgłaszają `TypeError` jak Python. */
function firstElements(value: unknown, count: number): PyValue {
  if (typeof value === "string") return headCodePoints(value, count);
  if (Array.isArray(value)) return value.slice(0, count) as PyValue;
  if (isDict(value)) throw new PyTypeError("unhashable type: 'slice'");
  throw new PyTypeError(`'${pyTypeName(value)}' object is not subscriptable`);
}

/**
 * Odczytuje i parsuje plik wyniku doraźnej oceny.
 *
 * @param path Ścieżka pliku wyniku.
 * @returns Odczytana wartość wyniku albo wartość undefined, gdy pliku nie da się odczytać lub
 *   sparsować.
 */
function readResult(path: string): PyValue | undefined {
  try {
    return parsePythonJson(decodeText(readPythonFile(path)));
  } catch (failure) {
    if (isOsError(failure) || failure instanceof PythonDecodeError || failure instanceof PythonJsonError) return undefined;
    throw failure;
  }
}

/** Wynik bieżącego zadania, gdy plik już istnieje: zapis w `state["verification"]["last"]` i tekst dla Danaco Official; funkcja zmienia `state`. */
function receive(deps: AdhocDeps, state: PyDict, stateDirectory: string, session: string): string {
  const verification = pyGet(state, "verification");
  const stored = pyGet(pyTruthy(verification) ? verification : {}, "adhoc");
  const task = pyTruthy(stored) ? stored : {};
  if (pyGet(task, "status") !== "trwa") return "";
  const path = resultFile(stateDirectory, session, pyStr(pyIndex(task, "id")));
  const result = readResult(path);
  if (result === undefined) return "";
  removeVerdict(path);
  setKey(task as PyDict, "status", "gotowe");
  if (!isPyDict(result)) throw new PyTypeError(`'${pyTypeName(result)}' object is not a mapping`);
  const last: PyDict = {};
  for (const [key, value] of Object.entries(result)) setKey(last, key, value);
  setKey(last, "criterion", firstElements(pyGet(task, "criterion", ""), 300));
  setKey(pyIndex(state, "verification") as PyDict, "last", last);
  return resultText(deps, result);
}

/** Czeka do `limitSeconds` na plik wyniku, sprawdzając co pół sekundy; prawda, gdy plik istnieje. */
function wait(deps: AdhocDeps, stateDirectory: string, session: string, id: string, limitSeconds: number): boolean {
  const sleep = deps.sleep ?? ((milliseconds: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds));
  const end = deps.clock.now() / 1000 + (limitSeconds > 0 ? limitSeconds : 0);
  const path = resultFile(stateDirectory, session, id);
  while (deps.clock.now() / 1000 < end) {
    if (existsSync(path)) return true;
    sleep(500);
  }
  return existsSync(path);
}

export { MODEL, CHANGES_LIMIT_BYTES, MAX_REASONS, bindAdhocPorts, resultFile, collectChanges, criterion, promptText, prepare, execute, resultText, receive, wait };
export type { AdhocDeps, AdhocPorts };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
