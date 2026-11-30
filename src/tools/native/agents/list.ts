// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: list (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentList, które zwraca wykaz agentów sesji z ich
//   stanem, typem, czasem, kosztem, celem i zakresem zapisu, zwija wpisy niezmienione od
//   poprzedniego wykazu oraz podaje sumę kosztu i budżet pozostały.
// Zależności: funkcja `defineTool` i typy rdzenia narzędzi natywnych oraz funkcje i typy modułów
//   `common`, `report`, `settings`, `store` i `workspace`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { agentView, runtimeOf } from "./common.ts";
import { money, oneLine, shortDuration } from "./report.ts";
import type { AgentsSettings } from "./settings.ts";
import type { AgentRecord, AgentState } from "./store.ts";
import { scopeOverlaps } from "./workspace.ts";

/** Filtry `state` zgodne z MCP i stany natywne, które obejmują (`null` oznacza wszystkie). */
const FILTERS: Record<string, readonly AgentState[] | null> = {
  all: null,
  working: ["working"],
  starting: ["working"],
  finished: ["finished"],
  ready: ["finished"],
  failed: ["failed"],
  error: ["failed"],
  stopped: ["stopped"],
};

/** Wejście wykazu agentów. */
interface ListInput extends Record<string, unknown> {
  state?: string;
}

/**
 * Buduje wiersz wykazu dla pojedynczego agenta, na przykład `#3 working wykonawca 4m 0.42$ cel zapis=/katalog`.
 *
 * @param record Wpis agenta prezentowany w wierszu.
 * @param now Bieżący znacznik czasu używany do wyliczenia czasu pracy.
 * @param goalChars Najwyższa liczba znaków opisu celu w wierszu.
 * @returns Jednowierszowy opis agenta.
 */
function listLine(record: AgentRecord, now: number, goalChars: number): string {
  const parts = ["#" + String(record.number), record.state, record.type, shortDuration((record.endedAt ?? now) - record.startedAt), money(record.costUsd), oneLine(record.description, goalChars)];
  if (record.writeScope.length > 0) parts.push("zapis=" + record.writeScope.join(","));
  if (record.state === "working" && record.lastStep !== "") parts.push("| " + oneLine(record.lastStep, 60));
  return parts.join(" ");
}

/**
 * Buduje wiersz końcowy wykazu z liczbą agentów, liczbą pracujących, sumą kosztu i budżetem pozostałym.
 *
 * @param records Wpisy agentów uwzględniane w podsumowaniu.
 * @param settings Ustawienia Operatora, z których pobierany jest limit równoległości i budżet łączny.
 * @returns Jednowierszowe podsumowanie wykazu.
 */
function totalsLine(records: readonly AgentRecord[], settings: AgentsSettings): string {
  const spent = records.reduce((sum, record) => sum + record.costUsd, 0);
  const working = records.filter((record) => record.state === "working").length;
  const budget = settings.budgetTotalUsd > 0 ? ", budżet pozostały " + money(Math.max(settings.budgetTotalUsd - spent, 0)) : "";
  return "razem " + String(records.length) + ", pracuje " + String(working) + " z " + String(settings.maxParallel) + ", koszt " + money(spent) + budget;
}

/**
 * Realizuje wywołanie narzędzia AgentList: filtruje agentów według stanu, zwija wpisy niezmienione
 * od poprzedniego wykazu, oznacza nakładające się zakresy zapisu i dołącza wiersz podsumowania.
 *
 * @param input Parametry wywołania z opcjonalnym filtrem stanu.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik narzędzia z tekstem wykazu i danymi strukturalnymi wybranych agentów.
 */
async function runList(input: ListInput, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const all = runtime.store.all();
  if (all.length === 0) return { text: "Brak agentów w tej sesji.", data: { agents: [] } };
  const filter = input.state ?? "all";
  const allowed = FILTERS[filter] ?? null;
  const selected = allowed === null ? all : all.filter((record) => allowed.includes(record.state));
  const seen = runtime.store.readSeen();
  const collapse = (record: AgentRecord): boolean => filter === "all" && record.state !== "working" && seen[String(record.number)] === record.updatedAt;
  const now = context.clock.now();
  const lines = selected.filter((record) => !collapse(record)).map((record) => listLine(record, now, runtime.settings.goalChars));
  const collapsed = selected.filter(collapse);
  if (collapsed.length > 0) lines.push("bez zmian od poprzedniego wykazu: " + collapsed.map((record) => "#" + String(record.number) + " " + record.state).join(", "));
  if (selected.length === 0) lines.push("Brak agentów w stanie " + filter + ".");
  const overlaps = scopeOverlaps(all);
  if (overlaps.length > 0) lines.push("UWAGA nakładające się zakresy zapisu: " + overlaps.join("; "));
  lines.push(totalsLine(all, runtime.settings));
  if (filter === "all") runtime.store.writeSeen(Object.fromEntries(all.map((record) => [String(record.number), record.updatedAt])));
  return { text: lines.join("\n"), data: { agents: selected.map(agentView) } };
}

const LIST_DESCRIPTION =
  "Zwraca wykaz agentów w tle uruchomionych przez tę sesję: numer, stan, typ, czas, koszt, cel i zakres zapisu, a na końcu sumę kosztu i pozostały budżet.\n\n" +
  "# Instrukcje\n" +
  "- Należy użyć po wznowieniu sesji, przed uruchomieniem kolejnego agenta (zakresy zapisu) albo gdy numer agenta jest nieznany.\n" +
  "- state filtruje wykaz: all, working, finished, failed albo stopped.\n" +
  "- Agenci zakończeni bez zmian od poprzedniego wykazu są zwinięci do jednego wiersza; filtr inny niż all pokazuje ich w całości.\n\n" +
  "NIE należy używać do wyniku jednego agenta; służy do tego AgentResult. NIE należy odpytywać cyklicznie; koniec tury agenta jest doręczany sam.\n\n" +
  "Przykład: state „working”.";

/**
 * Definicja narzędzia AgentList, które wypisuje agentów w tle uruchomionych w sesji.
 */
const agentList = defineTool<ListInput>({
  name: "AgentList",
  title: "Wykaz agentów w tle",
  description: LIST_DESCRIPTION,
  sideEffects: "read",
  control: true,
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      state: {
        type: "string",
        enum: ["all", "working", "finished", "failed", "stopped", "error", "starting", "ready"],
        description: "Filtr stanu agentów: all, working, finished, failed (obejmuje stan error) albo stopped. Domyślnie all.",
      },
    },
    additionalProperties: false,
  },
  run: runList,
});

export { agentList };
export type { ListInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
