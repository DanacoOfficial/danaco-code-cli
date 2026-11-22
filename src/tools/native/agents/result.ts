// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: result (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentResult, które zwraca stan i wynik agenta
//   w tle: nagłówek, raport zwięzły, wybraną część wyniku, pełny tekst wyniku oraz zestawienie
//   zmian w katalogu agenta względem rewizji wyjściowej.
// Zależności: funkcja `defineTool` i typy rdzenia narzędzi natywnych oraz funkcje i typy modułów
//   `common`, `report`, `store`, `turn` i `workspace`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { NUMBER_PROPERTY, WORK_ID_PROPERTY, agentView, resolveAgent, runtimeOf, turnResult } from "./common.ts";
import { headline, parseSections } from "./report.ts";
import type { AgentRecord } from "./store.ts";
import type { AgentsRuntime } from "./turn.ts";
import { uncommittedLine, workspaceChanges } from "./workspace.ts";

const SECTIONS = ["summary", "changes", "tests", "questions", "log"] as const;

/** Liczba kroków zwracanych przez sekcję `log`. */
const LOG_STEPS = 30;

/** Wejście odczytu wyniku agenta. */
interface ResultInput extends Record<string, unknown> {
  number?: number;
  work_id?: string;
  full?: boolean;
  section?: (typeof SECTIONS)[number];
  diff?: boolean;
}

/**
 * Zwraca tekst wybranej części wyniku agenta. Część `log` zwraca ostatnie kroki z dziennika, a
 * pozostałe części odczytuje się z zapisanego wyniku; pusta część jest opisana słowem brak.
 *
 * @param runtime Zależności wywołania narzędzia, w tym magazyn agentów i ustawienia.
 * @param record Wpis agenta, którego część wyniku jest odczytywana.
 * @param section Identyfikator części wyniku do odczytu.
 * @returns Tekst wskazanej części wyniku albo opis jej braku.
 */
function sectionText(runtime: AgentsRuntime, record: AgentRecord, section: (typeof SECTIONS)[number]): string {
  if (section === "log") return runtime.store.readSteps(record.number, LOG_STEPS).join("\n") || "brak kroków";
  return parseSections(runtime.store.readResult(record.number))[section] || "brak";
}

/**
 * Buduje tekstowe zestawienie zmian w katalogu agenta względem rewizji wyjściowej.
 *
 * @param context Kontekst wywołania narzędzia, używany do uruchomienia poleceń git.
 * @param record Wpis agenta, którego katalog jest porównywany.
 * @returns Zestawienie zmian albo nota o katalogu poza repozytorium git.
 */
async function diffText(context: ToolContext, record: AgentRecord): Promise<string> {
  const changes = await workspaceChanges(context, record);
  if (!changes.available) return "zmiany: katalog agenta poza repozytorium git";
  const lines = [changes.stat === "" ? "zmiany względem rewizji wyjściowej: brak" : changes.stat, uncommittedLine(changes)];
  return lines.filter((line) => line !== "").join("\n");
}

/**
 * Realizuje wywołanie narzędzia AgentResult: rozpoznaje wskazanego agenta i zwraca raport zwięzły,
 * pełny tekst wyniku albo wybraną część, opcjonalnie uzupełnione zestawieniem zmian w katalogu.
 *
 * @param input Parametry wywołania wskazujące agenta i zakres odczytu wyniku.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik narzędzia z tekstem raportu i danymi strukturalnymi agenta.
 * @throws ToolError, gdy wskazania agenta są sprzeczne albo wskazany agent nie istnieje.
 */
async function runResult(input: ResultInput, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const record = resolveAgent(runtime, input);
  const head = headline(record, context.clock.now());
  let result: ToolResult;
  if (input.full === true) result = { text: head + "\n" + (runtime.store.readResult(record.number) || "brak wyniku"), data: { agent: agentView(record) } };
  else if (input.section !== undefined) result = { text: head + "\n" + sectionText(runtime, record, input.section), data: { agent: agentView(record) } };
  else result = turnResult(runtime, record);
  if (input.diff === true) result.text += "\n" + (await diffText(context, record));
  return result;
}

const RESULT_DESCRIPTION =
  "Zwraca stan i wynik agenta w tle tej sesji: nagłówek, podsumowanie, zmiany, testy i pytania agenta; pełny tekst leży w pliku.\n\n" +
  "# Instrukcje\n" +
  "- Wynik tury agenta nadchodzi sam jako wynik AgentStart albo AgentSend; to narzędzie służy do ponownego odczytu, stanu pracującego agenta i wybranej części wyniku.\n" +
  "- section zwraca jedną część: summary, changes, tests, questions albo log (ostatnie kroki agenta).\n" +
  "- full równe true zwraca cały tekst wyniku do granicy max_chars; diff równe true dodaje zestawienie zmian w katalogu agenta.\n\n" +
  "NIE należy odpytywać cyklicznie; koniec tury jest doręczany sam. NIE należy używać do wykazu agentów; służy do tego AgentList.\n\n" +
  "Przykład: number 3, section „questions”.";

/**
 * Definicja narzędzia AgentResult, które zwraca wynik agenta w tle.
 */
const agentResult = defineTool<ResultInput>({
  name: "AgentResult",
  title: "Wynik agenta w tle",
  description: RESULT_DESCRIPTION,
  sideEffects: "read",
  control: true,
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      number: NUMBER_PROPERTY,
      work_id: WORK_ID_PROPERTY,
      full: { type: "boolean", description: "Zwraca cały tekst wyniku zamiast raportu zwięzłego. Domyślnie false." },
      section: { type: "string", enum: SECTIONS, description: "Część wyniku do odczytu: summary, changes, tests, questions albo log. Domyślnie brak (raport zwięzły)." },
      diff: { type: "boolean", description: "Dodaje zestawienie zmian w katalogu agenta względem rewizji wyjściowej. Domyślnie false." },
    },
    additionalProperties: false,
  },
  run: runResult,
});

export { agentResult };
export type { ResultInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
