// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: findings (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wybiera z tekstu agenta bloki ustaleń, sprawdza każde ustalenie względem
//   stanu przebiegu, scala ustalenia bez powtórzeń oraz składa ich tekstową prezentację.
// Zależności: typ ustalenia z modułu `types`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Finding } from "./types.ts";

const FENCE = /```(?:json)?[ \t]*\n([\s\S]*?)```/g;
const PLACE = /^([^:\s][^:]*):(\d+)(?:-(\d+))?$/;
const TEXT_LIMIT = 2000;

/** Schemat ustaleń przekazywany agentowi. */
const FINDINGS_FORMAT = '```json\n{"findings":[{"place":"ścieżka/pliku:wiersz","description":"opis","evidence":"dowód z kodu","edit":"op-N albo null"}]}\n```';

/** Zebrane ustalenia odpowiedzi agenta: znacznik obecności bloku ustaleń, ustalenia przyjęte oraz pozostałe dane. */
interface Collected {
  /** Czy odpowiedź zawierała blok ustaleń (także z pustą listą). */
  present: boolean;
  accepted: Finding[];
  rejected: string[];
}

/** Kontrole ustaleń względem rejestru przebiegu: liczba wierszy pliku oraz obecność edycji o wskazanej operacji. */
interface Checks {
  /** Liczba wierszy pliku albo `null`, gdy plik nie jest znany rejestrowi. */
  linesOf(path: string): number | null;
  hasEdit(operation: string): boolean;
}

function textField(item: Record<string, unknown>, key: string): string | null {
  const value = item[key];
  return typeof value === "string" && value.trim() !== "" && value.length <= TEXT_LIMIT ? value.trim() : null;
}

function placeProblem(place: string, checks: Checks): string | null {
  const match = PLACE.exec(place);
  if (match === null) return "miejsce musi mieć postać ścieżka:wiersz albo ścieżka:wiersz-wiersz";
  const lines = checks.linesOf(match[1] ?? "");
  if (lines === null) return "plik nie został odczytany albo leży poza repozytorium";
  const from = Number(match[2]);
  const to = Number(match[3] ?? match[2]);
  return from >= 1 && from <= to && to <= Math.max(lines, 1) ? null : "wiersz poza plikiem (wierszy " + lines + ")";
}

function editProblem(edit: unknown, checks: Checks): string | null {
  if (edit === null || edit === undefined) return null;
  if (typeof edit !== "string") return "edit musi być identyfikatorem operacji albo null";
  return checks.hasEdit(edit) ? null : "edycja " + edit.slice(0, 40) + " nie została wykonana w tym przebiegu";
}

/**
 * Sprawdza jedno surowe ustalenie względem stanu przebiegu.
 *
 * @param raw Surowe ustalenie odczytane z bloku ustaleń.
 * @param checks Funkcje kontrolne stanu przebiegu.
 * @returns Zweryfikowane ustalenie albo opis naruszenia w postaci napisu.
 */
function checkFinding(raw: unknown, checks: Checks): Finding | string {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "ustalenie musi być obiektem";
  const item = raw as Record<string, unknown>;
  const place = textField(item, "place");
  const description = textField(item, "description");
  const evidence = textField(item, "evidence");
  if (place === null || description === null || evidence === null) return "wymagane niepuste pola place, description, evidence (do " + TEXT_LIMIT + " znaków)";
  const problem = placeProblem(place, checks) ?? editProblem(item["edit"], checks);
  if (problem !== null) return place.slice(0, 80) + ": " + problem;
  return { place, description, evidence, edit: typeof item["edit"] === "string" ? item["edit"] : null };
}

function parseBlock(body: string): unknown[] | null {
  try {
    const value = JSON.parse(body) as unknown;
    const list = typeof value === "object" && value !== null ? (value as Record<string, unknown>)["findings"] : undefined;
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/**
 * Wybiera z tekstu agenta bloki ustaleń i sprawdza zawarte w nich ustalenia względem stanu przebiegu.
 *
 * @param text Tekst odpowiedzi agenta.
 * @param checks Funkcje kontrolne stanu przebiegu.
 * @returns Zebrane ustalenia z podziałem na przyjęte i odrzucone wraz z informacją o obecności bloku.
 */
function collectFindings(text: string, checks: Checks): Collected {
  const collected: Collected = { present: false, accepted: [], rejected: [] };
  for (const match of text.matchAll(FENCE)) {
    const list = parseBlock(match[1] ?? "");
    if (list === null) continue;
    collected.present = true;
    for (const raw of list) {
      const checked = checkFinding(raw, checks);
      if (typeof checked === "string") collected.rejected.push(checked);
      else collected.accepted.push(checked);
    }
  }
  return collected;
}

function findingKey(finding: Finding): string {
  return finding.place + "\0" + finding.description;
}

/**
 * Dopisuje ustalenia do zbioru bieżącego; ustalenie o tym samym miejscu i opisie zastępuje wcześniejsze.
 *
 * @param current Bieżący zbiór ustaleń.
 * @param added Ustalenia do dopisania.
 * @returns Zbiór ustaleń po scaleniu bez powtórzeń.
 */
function mergeFindings(current: Finding[], added: readonly Finding[]): Finding[] {
  const merged = new Map(current.map((item) => [findingKey(item), item]));
  for (const item of added) merged.set(findingKey(item), item);
  return [...merged.values()];
}

function findingLine(finding: Finding, index: number): string {
  return index + 1 + ". " + finding.place + " — " + finding.description + (finding.edit === null ? "" : " [" + finding.edit + "]");
}

/**
 * Składa tekstową prezentację ustaleń, opcjonalnie wraz z dowodami.
 *
 * @param findings Ustalenia do przedstawienia.
 * @param withEvidence Wartość prawda dołącza dowód każdego ustalenia.
 * @returns Tekstowa prezentacja ustaleń albo opis ich braku.
 */
function findingsText(findings: readonly Finding[], withEvidence: boolean): string {
  if (findings.length === 0) return "brak ustaleń";
  return findings.map((item, index) => findingLine(item, index) + (withEvidence ? "\n   dowód: " + item.evidence : "")).join("\n");
}

export { FINDINGS_FORMAT, collectFindings, mergeFindings, findingsText };
export type { Collected, Checks };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
