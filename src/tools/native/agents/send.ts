// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: send (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentSend, które doręcza wiadomość wskazanym
//   agentom w tle, wznawia agentów niepracujących, kolejkuje wiadomości po bieżącej turze albo
//   przerywa krok, a następnie zwraca odpowiedź agenta jako wynik wywołania.
// Zależności: klasa błędu, funkcja `defineTool` i typy rdzenia narzędzi natywnych oraz funkcje
//   i typy modułów `common`, `report`, `store`, `turn` i `workspace`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineTool, errorText } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { AGENT_POOL, NUMBERS_PROPERTY, NUMBER_PROPERTY, WORK_ID_PROPERTY, requirePermission, resolveAgents, runtimeOf, turnResult } from "./common.ts";
import { taskPrompt } from "./report.ts";
import type { AgentRecord } from "./store.ts";
import { enqueueTurn, runTurn, stopCurrentTurn, turnRefusal } from "./turn.ts";
import type { AgentsRuntime } from "./turn.ts";
import { scopeCollision } from "./workspace.ts";

/** Wejście wiadomości do agenta. */
interface SendInput extends Record<string, unknown> {
  text: string;
  number?: number;
  numbers?: number[];
  work_id?: string;
  interrupt?: boolean;
}

/** Odmowa wznowienia agenta, który nie pracuje: limit równoległości albo kolizja zakresu zapisu. */
function resumeRefusal(runtime: AgentsRuntime, record: AgentRecord): ToolError | null {
  const agents = runtime.store.all();
  const working = agents.filter((agent) => agent.state === "working" && agent.number !== record.number);
  if (working.length >= runtime.settings.maxParallel)
    return new ToolError("limit", "W sesji pracuje już " + String(working.length) + " agentów (limit " + String(runtime.settings.maxParallel) + ").", "Wznów agenta po zakończeniu jednego z nich.");
  const collision = scopeCollision(record.writeScope, agents, record.number);
  if (collision === null) return null;
  return new ToolError("scope_conflict", "Zakres zapisu agenta #" + String(record.number) + " nakłada się na zakres pracującego agenta #" + String(collision.number) + ".", "Wznów agenta po zakończeniu tamtego.");
}

/** Sposób doręczenia: wznowienie agenta, kolejka po bieżącej turze albo przerwanie kroku. */
function deliveryMode(runtime: AgentsRuntime, record: AgentRecord, interrupt: boolean): string {
  if (record.state !== "working") {
    const refusal = resumeRefusal(runtime, record) ?? turnRefusal(runtime, record);
    if (refusal !== null) throw refusal;
    return "wznowiony wiadomością";
  }
  if (record.host !== process.pid)
    throw new ToolError("busy", "Agent #" + String(record.number) + " pracuje pod innym procesem Code CLI.", "Wyślij wiadomość po zakończeniu jego tury.");
  if (interrupt && stopCurrentTurn(runtime, record, "przerwano krok korektą z AgentSend")) return "krok przerwany, wiadomość doręczona";
  return "wiadomość doręczona po turze";
}

/** Treść tury z wiadomością; agent bez sesji Code CLI dostaje ponownie zadanie. */
function messagePrompt(record: AgentRecord, text: string): string {
  return record.cliSession === "" ? taskPrompt(record) + "\n\n[Wiadomość zlecającego]\n" + text : text;
}

/**
 * Doręcza wiadomość jednemu agentowi w kolejce jego tur. Zatrzymanie agenta po przyjęciu wiadomości
 * (zmiana pola `generation`) albo zatrzymanie tego wywołania unieważnia doręczenie.
 */
async function sendToAgent(runtime: AgentsRuntime, record: AgentRecord, text: string, interrupt: boolean, summaryChars: number): Promise<ToolResult> {
  const { context, store } = runtime;
  const mode = deliveryMode(runtime, record, interrupt);
  context.emit("#" + String(record.number) + " " + mode);
  const finished = await enqueueTurn(store, record.number, async () => {
    const current = store.load(record.number);
    if (current.generation !== record.generation) throw new ToolError("stopped", "Agent #" + String(record.number) + " został zatrzymany przed doręczeniem wiadomości.", "Ponowne AgentSend wznawia agenta.");
    if (context.signal.aborted) throw new ToolError("stopped", "Wywołanie zatrzymane przed doręczeniem wiadomości agentowi #" + String(record.number) + ".");
    const refusal = turnRefusal(runtime, current);
    if (refusal !== null) throw refusal;
    return runTurn(runtime, record.number, messagePrompt(current, text));
  });
  return turnResult(runtime, finished, mode, summaryChars);
}

/**
 * Realizuje wywołanie narzędzia AgentSend: sprawdza treść wiadomości, rozpoznaje wskazanych agentów,
 * wymusza zgodę i doręcza wiadomość jednemu albo wielu agentom, składając ich odpowiedzi w jeden wynik.
 *
 * @param input Parametry wywołania z treścią wiadomości i wskazaniem agentów.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik narzędzia z odpowiedziami agentów; przy niepowodzeniu któregokolwiek doręczenia wynik jest oznaczony jako błąd.
 * @throws ToolError, gdy treść wiadomości jest pusta lub przekracza dopuszczalną długość, albo gdy zgoda nie została udzielona.
 */
async function runSend(input: SendInput, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const text = input.text.trim();
  const records = text === "" ? [] : resolveAgents(runtime, input);
  if (text === "" || text.length > runtime.settings.messageMaxChars)
    throw new ToolError("invalid_argument", "text: wymagane od 1 do " + String(runtime.settings.messageMaxChars) + " znaków.");
  await requirePermission(context, "exec", input, records.map((record) => "#" + String(record.number)).join(", "));
  const first = records[0];
  if (records.length === 1 && first !== undefined) return sendToAgent(runtime, first, text, input.interrupt === true, runtime.settings.summaryChars);
  const summaryChars = Math.max(Math.floor(runtime.settings.summaryChars / records.length), 150);
  const outcomes = await Promise.all(
    records.map((record) =>
      sendToAgent(runtime, record, text, input.interrupt === true, summaryChars).catch((failure: unknown): ToolResult => ({ text: "#" + String(record.number) + " " + errorText(failure), isError: true })),
    ),
  );
  const result: ToolResult = { text: outcomes.map((outcome) => outcome.text).join("\n\n"), data: { agents: outcomes.map((outcome) => outcome.data ?? null) } };
  if (outcomes.some((outcome) => outcome.isError === true)) result.isError = true;
  return result;
}

const SEND_DESCRIPTION =
  "Przesyła wiadomość agentowi w tle tej sesji i doręcza jego odpowiedź jako wynik tego wywołania.\n\n" +
  "# Instrukcje\n" +
  "- Należy użyć do decyzji, o którą agent prosi, korekty zadania albo kolejnego etapu tej samej pracy.\n" +
  "- Agent zakończony, zatrzymany albo po błędzie zostaje wznowiony w tej samej sesji Code CLI i zachowuje kontekst.\n" +
  "- Agent pracujący dostaje wiadomość zaraz po bieżącej turze; interrupt równe true przerywa bieżący krok i doręcza korektę natychmiast.\n" +
  "- Wywołanie wraca od razu; odpowiedź agenta nadchodzi sama po zakończeniu jego tury. numbers wysyła tę samą wiadomość wielu agentom.\n\n" +
  "NIE należy używać do nowej, niezależnej pracy; służy do tego AgentStart.\n\n" +
  "Przykład: number 3, text „Pomiń moduł płatności; dokończ testy modułu faktur”.";

/**
 * Definicja narzędzia AgentSend, które wysyła wiadomość do agenta w tle.
 */
const agentSend = defineTool<SendInput>({
  name: "AgentSend",
  title: "Wiadomość do agenta w tle",
  description: SEND_DESCRIPTION,
  sideEffects: "exec",
  pool: AGENT_POOL,
  inputSchema: {
    type: "object",
    properties: {
      number: NUMBER_PROPERTY,
      text: { type: "string", minLength: 1, description: "Treść wiadomości dla agenta. Domyślnie brak (wymagany)." },
      numbers: NUMBERS_PROPERTY,
      work_id: WORK_ID_PROPERTY,
      interrupt: { type: "boolean", description: "Przerywa bieżący krok pracującego agenta przed doręczeniem wiadomości. Domyślnie false." },
    },
    required: ["text"],
    additionalProperties: false,
  },
  run: runSend,
});

export { agentSend, sendToAgent };
export type { SendInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
