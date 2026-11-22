// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: report (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł dzieli wynik agenta na części, kontroluje zgodność wyniku ze
//   schematem JSON, formatuje wartości prezentacyjne oraz składa nagłówek, raport zwięzły i
//   treść pierwszej tury agenta wraz z zasadami pracy.
// Zależności: funkcje walidacji i typy rdzenia narzędzi natywnych oraz typ wpisu z modułu `store`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { issuesText, validateInput } from "../core/index.ts";
import type { JsonSchemaObject } from "../core/index.ts";
import type { AgentRecord } from "./store.ts";

/** Części wyniku agenta rozpoznawane po nagłówkach wymaganych w zadaniu. */
interface ResultSections {
  summary: string;
  changes: string;
  tests: string;
  questions: string;
}

const SECTION_KEYS: Record<string, keyof ResultSections> = { PODSUMOWANIE: "summary", ZMIANY: "changes", TESTY: "tests", PYTANIA: "questions" };
const SECTION_PATTERN = /^[#*\s]*(PODSUMOWANIE|ZMIANY|TESTY|PYTANIA)[*\s]*:[*\s]*(.*)$/i;
const EMPTY_ANSWERS = new Set(["", "brak", "brak.", "-", "nie", "nie dotyczy"]);

/**
 * Skraca tekst do podanej liczby znaków, dołączając znak wielokropka, gdy tekst przekracza limit.
 *
 * @param text Tekst wejściowy.
 * @param limit Najwyższa liczba znaków wyniku.
 * @returns Tekst przycięty do limitu albo tekst niezmieniony, gdy mieści się w limicie.
 */
function truncate(text: string, limit: number): string {
  const flat = text.trim();
  return flat.length <= limit ? flat : flat.slice(0, Math.max(limit - 1, 0)).trimEnd() + "…";
}

/**
 * Sprowadza tekst do jednego wiersza, zastępując ciągi białych znaków pojedynczą spacją, i skraca go do limitu.
 *
 * @param text Tekst wejściowy.
 * @param limit Najwyższa liczba znaków wyniku.
 * @returns Jednowierszowy tekst przycięty do limitu.
 */
function oneLine(text: string, limit: number): string {
  return truncate(text.replace(/\s+/g, " "), limit);
}

/** Dzieli wynik agenta na sekcje; wynik bez nagłówków jest w całości podsumowaniem. */
function parseSections(text: string): ResultSections {
  const sections: ResultSections = { summary: "", changes: "", tests: "", questions: "" };
  const preface: string[] = [];
  let current: keyof ResultSections | null = null;
  for (const line of text.split("\n")) {
    const match = SECTION_PATTERN.exec(line);
    const key = match === null ? undefined : SECTION_KEYS[(match[1] ?? "").toUpperCase()];
    if (match !== null && key !== undefined) {
      current = key;
      sections[key] = match[2] ?? "";
    } else if (current === null) preface.push(line);
    else sections[current] += "\n" + line;
  }
  for (const key of Object.keys(sections) as (keyof ResultSections)[]) sections[key] = sections[key].trim();
  if (sections.summary === "") sections.summary = preface.join("\n").trim();
  for (const key of ["changes", "tests", "questions"] as const) if (EMPTY_ANSWERS.has(sections[key].toLowerCase())) sections[key] = "";
  return sections;
}

/** Ostatni blok JSON wyniku: blok w ogrodzeniu albo końcowy obiekt; `undefined`, gdy go nie ma. */
function extractJson(text: string): unknown {
  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((match) => match[1] ?? "");
  const candidates = [...fenced.reverse()];
  const brace = text.lastIndexOf("\n{");
  if (text.trimStart().startsWith("{")) candidates.push(text.trim());
  if (brace >= 0) candidates.push(text.slice(brace + 1).trim());
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      continue;
    }
  }
  return undefined;
}

/** Wynik kontroli schematu wyniku: wartość zgodna albo opis naruszeń. */
interface SchemaVerdict {
  value: unknown;
  problem: string;
}

/**
 * Kontroluje zgodność wyniku agenta z podanym schematem JSON, wyodrębniając blok JSON z tekstu.
 *
 * @param schema Schemat JSON wymagany od wyniku.
 * @param text Tekst wyniku agenta.
 * @returns Werdykt z wartością zgodną albo opisem naruszenia lub braku bloku JSON.
 */
function checkResultSchema(schema: JsonSchemaObject, text: string): SchemaVerdict {
  const value = extractJson(text);
  if (value === undefined) return { value: undefined, problem: "brak bloku JSON w wyniku" };
  const issues = validateInput(schema, value);
  return { value, problem: issues.length === 0 ? "" : issuesText(issues) };
}

/**
 * Formatuje czas trwania podany w milisekundach na zwięzły tekst w sekundach, minutach albo godzinach.
 *
 * @param ms Czas trwania w milisekundach.
 * @returns Zwięzły tekstowy opis czasu trwania.
 */
function shortDuration(ms: number): string {
  const seconds = Math.max(Math.round(ms / 1000), 0);
  if (seconds < 60) return String(seconds) + "s";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return String(minutes) + "m";
  return String(Math.floor(minutes / 60)) + "h" + String(minutes % 60).padStart(2, "0") + "m";
}

/**
 * Formatuje kwotę w dolarach na tekst z dwiema cyframi po przecinku i znakiem waluty.
 *
 * @param usd Kwota w dolarach.
 * @returns Tekstowy zapis kwoty.
 */
function money(usd: number): string {
  return usd.toFixed(2) + "$";
}

/**
 * Wyznacza czas pracy agenta w milisekundach od rozpoczęcia do zakończenia albo do chwili bieżącej.
 *
 * @param record Wpis agenta.
 * @param now Bieżący znacznik czasu używany dla agenta jeszcze pracującego.
 * @returns Czas pracy agenta w milisekundach.
 */
function elapsed(record: AgentRecord, now: number): number {
  return (record.endedAt ?? now) - record.startedAt;
}

/** Wiersz nagłówka agenta: `#3 finished wykonawca model 4m 12 tur 0.42$`. */
function headline(record: AgentRecord, now: number): string {
  const parts = ["#" + String(record.number), record.state, record.type];
  if (record.model !== "") parts.push(record.model);
  parts.push(shortDuration(elapsed(record, now)), String(record.turns) + " tur", money(record.costUsd));
  return parts.join(" ");
}

/** Opcje zwięzłego raportu agenta. */
interface ReportOptions {
  summaryChars: number;
  note?: string;
}

/** Raport agenta dla kontekstu: nagłówek, podsumowanie, zmiany, testy, pytania, błąd i plik pełnego wyniku. */
function agentReport(record: AgentRecord, resultText: string, now: number, options: ReportOptions): string {
  const sections = parseSections(resultText);
  const lines = [headline(record, now) + (options.note === undefined || options.note === "" ? "" : " | " + options.note)];
  if (record.state === "working") lines.push("krok " + String(record.steps) + ": " + (record.lastStep === "" ? "start" : record.lastStep));
  if (record.error !== "") lines.push("błąd: " + oneLine(record.error, 300));
  if (sections.summary !== "") lines.push(truncate(sections.summary, options.summaryChars));
  if (sections.changes !== "") lines.push("zmiany: " + oneLine(sections.changes, 300));
  if (sections.tests !== "") lines.push("testy: " + oneLine(sections.tests, 200));
  if (sections.questions !== "") lines.push("pytania: " + oneLine(sections.questions, 300));
  if (record.branch !== "") lines.push("worktree: " + record.directory + " (gałąź " + record.branch + ")");
  if (resultText.trim().length > sections.summary.length || sections.summary.length > options.summaryChars) lines.push("pełny wynik: " + record.resultPath);
  return lines.join("\n");
}

/** Zasady typu agenta dopisywane przed zadaniem. */
const TYPE_RULES: Record<string, string> = {
  ogolny: "odczyt, zmiany plików i polecenia w zakresie zadania",
  rozpoznanie: "wyłącznie odczyt; nie zmieniaj żadnych plików",
  wykonawca: "wykonaj wydzieloną część zadania do końca",
  weryfikator: "sprawdź wynik bez zmian plików; podaj werdykt i dowody",
  orkiestrator: "prowadź pracę etapami we własnej sesji",
  planowanie: "przygotuj plan; nie zmieniaj żadnych plików",
};

/** Treść pierwszej tury: zasady pracy agenta, wymagany układ wyniku i zadanie. */
function taskPrompt(record: AgentRecord): string {
  const lines = ["[Zasady pracy agenta w tle #" + String(record.number) + "]", "Typ " + record.type + ": " + (TYPE_RULES[record.type] ?? "pracuj w zakresie zadania") + "."];
  lines.push("Katalog roboczy: " + record.directory + ".");
  if (record.writeScope.length > 0) lines.push("Zakres zapisu: " + record.writeScope.join(", ") + ". Nie zapisuj poza tymi katalogami.");
  lines.push("Nie uruchamiaj kolejnych agentów w tle. Nie widzisz rozmowy zlecającego; opieraj się na zadaniu.");
  lines.push("Zakończ odpowiedź sekcjami: PODSUMOWANIE: (do 600 znaków), ZMIANY: (zmienione pliki), TESTY: (uruchomione i wynik), PYTANIA: (do zlecającego albo „brak”).");
  if (record.resultSchema !== null) lines.push("Na samym końcu podaj blok ```json zgodny ze schematem: " + JSON.stringify(record.resultSchema));
  lines.push("", "[Zadanie]", record.task);
  return lines.join("\n");
}

export { agentReport, checkResultSchema, extractJson, headline, money, oneLine, parseSections, shortDuration, taskPrompt, truncate };
export type { ReportOptions, ResultSections, SchemaVerdict };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
