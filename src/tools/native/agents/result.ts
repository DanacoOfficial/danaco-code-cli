// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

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

/** Treść wybranej części wyniku; pusta część jest opisana słowem „brak”. */
function sectionText(runtime: AgentsRuntime, record: AgentRecord, section: (typeof SECTIONS)[number]): string {
  if (section === "log") return runtime.store.readSteps(record.number, LOG_STEPS).join("\n") || "brak kroków";
  return parseSections(runtime.store.readResult(record.number))[section] || "brak";
}

/** Zestawienie zmian w katalogu agenta względem rewizji wyjściowej. */
async function diffText(context: ToolContext, record: AgentRecord): Promise<string> {
  const changes = await workspaceChanges(context, record);
  if (!changes.available) return "zmiany: katalog agenta poza repozytorium git";
  const lines = [changes.stat === "" ? "zmiany względem rewizji wyjściowej: brak" : changes.stat, uncommittedLine(changes)];
  return lines.filter((line) => line !== "").join("\n");
}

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
