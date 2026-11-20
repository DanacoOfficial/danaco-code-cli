// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/verifier.
//
// Odpowiedzialność: moduł obejmuje część weryfikatora pracy niezależną od obsługi zdarzeń —
// wyznaczanie ścieżki pliku werdyktu, atomowy zapis i odczyt werdyktu, tworzenie wpisu stanu
// weryfikacji oraz wyliczanie terminów ważności weryfikacji.
//
// Zależności: biblioteki standardowe node:crypto i node:fs, moduł config (grupy zmiennych),
// moduł shared/clock (zegar) oraz moduły pomocnicze work-mode odwzorowujące semantykę środowiska
// wykonawczego Python (gate/python, python-digits, python-coerce, python-process, python-io,
// python-value).
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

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

/** Grupa zmiennych konfiguracyjnych sterujących trybem pracy i terminami weryfikatora. */
const VERIFIER = defineGroup("VERIFIER", {
  PROCESS: { kind: "optional" },
  DETACHED: { kind: "optional" },
  DEAD_AFTER_S: { kind: "optional" },
});

/** Zapas czasu na dopisanie wyniku po upływie czasu weryfikatora. */
const GRACE_SECONDS = 60;
/** Domyślna liczba prób weryfikacji, gdy konfiguracja nie określa wartości. */
const DEFAULT_ATTEMPTS = 3;
/** Domyślny czas w sekundach, po którym brak procesu i werdyktu oznacza awarię weryfikatora. */
const DEFAULT_DEAD_AFTER_SECONDS = 10;

/** Zestaw zależności weryfikatora: zegar, identyfikator procesu oraz generator identyfikatorów. */
interface VerifierDeps {
  readonly clock: Clock;
  readonly pid: number;
  readonly newId?: () => string;
}

/**
 * Rozstrzyga, czy bieżący proces pełni rolę procesu weryfikatora.
 *
 * @param env Źródło zmiennych konfiguracyjnych.
 * @returns Wartość prawda, gdy zmienna trybu procesu weryfikatora jest ustawiona na wartość aktywną.
 */
function processVerifier(env: EnvSource): boolean {
  return readGroup(VERIFIER, env).PROCESS === "1";
}

/**
 * Rozstrzyga, czy weryfikator działa w trybie odłączonym od procesu nadrzędnego.
 *
 * @param env Źródło zmiennych konfiguracyjnych.
 * @returns Wartość prawda, gdy tryb odłączony jest włączony; domyślnie tryb odłączony jest aktywny.
 */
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

/**
 * Wyznacza liczbę prób weryfikacji na podstawie konfiguracji, nie mniejszą niż jedna próba.
 *
 * @param config Słownik konfiguracji zawierający opcjonalny klucz liczby prób weryfikatora.
 * @returns Liczba prób weryfikacji; wartość domyślna, gdy konfiguracja jest błędna lub brakująca.
 */
function attemptsNumber(config: PyDict): number {
  try {
    return Math.max(1, intOf(pyGet(config, "proby_weryfikatora", DEFAULT_ATTEMPTS)));
  } catch (failure) {
    if (failure instanceof PyTypeError || failure instanceof PyValueError) return DEFAULT_ATTEMPTS;
    throw failure;
  }
}

/**
 * Składa ścieżkę pliku werdyktu dla zadanej sesji i identyfikatora weryfikacji.
 *
 * @param stateDirectory Katalog stanu, w którym przechowywane są pliki werdyktu.
 * @param session Identyfikator sesji.
 * @param verificationId Identyfikator weryfikacji.
 * @returns Bezwzględna ścieżka pliku werdyktu.
 */
function verdictPath(stateDirectory: string, session: string, verificationId: string): string {
  return joinPaths(stateDirectory, `werdykt-${session}-${verificationId}.json`);
}

/**
 * Tworzy nowy wpis stanu weryfikacji z unikalnym identyfikatorem, znacznikiem czasu rozpoczęcia
 * oraz posortowaną listą punktów podlegających ocenie.
 *
 * @param deps Zależności weryfikatora dostarczające zegar oraz generator identyfikatorów.
 * @param points Lista numerów punktów objętych weryfikacją.
 * @param attempt Numer próby weryfikacji; domyślnie pierwsza próba.
 * @param scope Zakres weryfikacji; domyślnie zakres pracy.
 * @param kind Rodzaj weryfikacji; domyślnie ocena punktów.
 * @returns Słownik opisujący nowy wpis stanu weryfikacji.
 */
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

/**
 * Odczytuje i parsuje plik werdyktu ze wskazanej ścieżki.
 *
 * @param path Ścieżka pliku werdyktu.
 * @returns Słownik werdyktu albo wartość null, gdy plik nie istnieje, nie daje się odczytać albo
 *   jego treść nie jest słownikiem.
 */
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

/**
 * Usuwa plik werdyktu ze wskazanej ścieżki, pomijając błąd braku pliku.
 *
 * @param path Ścieżka pliku werdyktu do usunięcia.
 * @returns Brak wartości; usunięcie pliku jest efektem ubocznym.
 * @throws Błąd inny niż błąd systemu operacyjnego związany z brakiem pliku.
 */
function removeVerdict(path: string): void {
  try {
    unlinkSync(path);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
  }
}

/**
 * Wyznacza długość wartości zgodnie z semantyką funkcji `len()` środowiska wykonawczego Python.
 *
 * @param value Łańcuch znaków, tablica albo słownik.
 * @returns Liczba elementów wartości.
 * @throws PyTypeError, gdy wartość nie posiada określonej długości.
 */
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

/**
 * Rozstrzyga, czy weryfikacja przekroczyła termin ważności.
 *
 * @param clock Zegar dostarczający bieżący czas, gdy nie podano argumentu now.
 * @param verification Wpis stanu weryfikacji.
 * @param config Słownik konfiguracji z wartościami terminów.
 * @param now Opcjonalny bieżący czas w sekundach.
 * @returns Wartość prawda, gdy upłynął dopuszczalny czas weryfikacji.
 */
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

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
