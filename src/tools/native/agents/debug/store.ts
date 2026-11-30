// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: store (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł utrwala przebiegi debugowania w obszarze sesji: przydziela katalogi
//   przebiegów, zapisuje i odczytuje stan oraz zapis przebiegu i prowadzi rejestr przebiegów
//   pracujących w tym procesie.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, klasa błędu i typ kontekstu
//   rdzenia narzędzi natywnych oraz typy modułów `session` i `types`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import type { DebugSession } from "./session.ts";
import type { RunRecord } from "./types.ts";

const PROGRAM = "agents";
const DIRECTORY = "debug";
const RUN_PATTERN = /^run-([0-9]+)$/;

/** Przebiegi pracujące w tym procesie; klucz łączy katalog sesji z identyfikatorem przebiegu. */
const LIVE = new Map<string, DebugSession>();

/**
 * Buduje klucz aktywnego przebiegu z katalogu sesji i identyfikatora przebiegu.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param id Identyfikator przebiegu.
 * @returns Klucz aktywnego przebiegu.
 */
function liveKey(context: ToolContext, id: string): string {
  return context.session.dir + "\0" + id;
}

function baseDirectory(context: ToolContext): string {
  const directory = join(context.session.area(PROGRAM), DIRECTORY);
  mkdirSync(directory, { recursive: true });
  return directory;
}

function runNumbers(context: ToolContext): number[] {
  return readdirSync(baseDirectory(context))
    .map((name) => RUN_PATTERN.exec(name))
    .filter((match) => match !== null)
    .map((match) => Number(match[1]))
    .sort((a, b) => a - b);
}

/**
 * Zakłada katalog nowego przebiegu debugowania w obszarze sesji i zwraca jego identyfikator.
 *
 * @param context Kontekst wywołania narzędzia.
 * @returns Identyfikator nowo założonego przebiegu.
 */
function allocateRun(context: ToolContext): string {
  const directory = baseDirectory(context);
  for (let number = (runNumbers(context).pop() ?? 0) + 1; ; number += 1) {
    const path = join(directory, "run-" + number);
    if (existsSync(path)) continue;
    mkdirSync(path);
    return "run-" + number;
  }
}

/**
 * Wyznacza katalog danych przebiegu.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param id Identyfikator przebiegu.
 * @returns Ścieżka katalogu przebiegu.
 */
function runDirectory(context: ToolContext, id: string): string {
  return join(baseDirectory(context), id);
}

/**
 * Zapisuje wartość jako plik JSON w katalogu przebiegu.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param id Identyfikator przebiegu.
 * @param name Nazwa pliku.
 * @param value Wartość do zapisania.
 * @returns Wynik zapisu zwrócony przez sesję.
 */
function writeState(context: ToolContext, id: string, name: string, value: unknown): string {
  return context.session.write([PROGRAM, DIRECTORY, id, name].join("/"), JSON.stringify(value, null, 1) + "\n");
}

/**
 * Odczytuje plik JSON z katalogu przebiegu.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param id Identyfikator przebiegu.
 * @param name Nazwa pliku.
 * @returns Odczytana wartość albo `null`, gdy plik nie istnieje.
 */
function readState<T>(context: ToolContext, id: string, name: string): T | null {
  const path = join(runDirectory(context, id), name);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
}

/** Zapisuje rekord przebiegu w pliku record.json katalogu przebiegu. */
function saveRecord(context: ToolContext, record: RunRecord): void {
  writeState(context, record.id, "record.json", record);
}

/** Zwraca rekordy wszystkich przebiegów zapisanych w sesji. */
function listRecords(context: ToolContext): RunRecord[] {
  return runNumbers(context)
    .map((number) => readState<RunRecord>(context, "run-" + number, "record.json"))
    .filter((record) => record !== null);
}

/**
 * Wczytuje wpis wskazanego przebiegu albo wpis najnowszego przebiegu, gdy identyfikator nie został podany.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param id Identyfikator przebiegu albo wartość inna niż napis, aby wybrać przebieg najnowszy.
 * @returns Wpis wybranego przebiegu.
 * @throws ToolError, gdy wskazany przebieg nie istnieje albo sesja nie ma żadnego przebiegu.
 */
function loadRecord(context: ToolContext, id: unknown): RunRecord {
  const records = listRecords(context);
  const record = typeof id === "string" ? records.find((item) => item.id === id) : records[records.length - 1];
  if (record === undefined) throw new ToolError("not_found", typeof id === "string" ? "Brak przebiegu " + id + "." : "Sesja nie ma żadnego przebiegu.");
  return record;
}

/** Dopisuje wpis do zapisu przebiegu rozmowy agenta debugowania w pliku transcript.jsonl. */
function appendTranscript(context: ToolContext, id: string, entry: unknown): void {
  appendFileSync(join(runDirectory(context, id), "transcript.jsonl"), JSON.stringify(entry) + "\n");
}

export { LIVE, liveKey, allocateRun, runDirectory, writeState, readState, saveRecord, listRecords, loadRecord, appendTranscript };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
