// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: wait (składowa orkiestracji programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentWait, które rejestruje barierę na zbiorze
//   agentów w tle, kończy wywołanie od razu i doręcza jedno zdarzenie po rozstrzygnięciu warunku,
//   oraz udostępnia odczyt stanu bariery, jej wykaz i anulowanie.
// Zależności: klasa błędu, funkcja definiująca narzędzie poleceń i typy rdzenia narzędzi natywnych
//   oraz funkcje i typy modułów `barrier`, `ports` i `store`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { EnvSource, JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../../core/index.ts";
import { TOOL, activeCount, arm, cancel, evaluate, headLine, renderBarrier, restore } from "./barrier.ts";
import type { BarrierDeps, BarrierMode, BarrierRecord } from "./barrier.ts";
import { AGENTS_SERVICE } from "./ports.ts";
import type { AgentsPort } from "./ports.ts";
import { RecordStore } from "./store.ts";

type Input = Record<string, unknown>;

const AREA = "agents/wait";
const SETTING_PREFIX = "DANACO_TOOLS_AGENTS_WAIT_";

function operatorNumber(env: EnvSource, name: string, fallback: number): number {
  const raw = (env[SETTING_PREFIX + name] ?? "").trim();
  const value = Number(raw);
  return raw === "" || !Number.isFinite(value) || value < 0 ? fallback : value;
}

/** Zależności bariery; każde polecenie najpierw uzbraja bariery zapisane w sesji, których proces nie prowadzi. */
function dependencies(context: ToolContext): BarrierDeps {
  const deps: BarrierDeps = {
    agents: context.service<AgentsPort>(AGENTS_SERVICE),
    notify: (notice) => context.notify(notice),
    clock: context.clock,
    store: new RecordStore<BarrierRecord>(context.session, AREA, "wait"),
    sessionDir: context.session.dir,
    audit: (event) => context.audit(event),
  };
  restore(deps);
  return deps;
}

function selectAgents(input: Input, port: AgentsPort): number[] {
  const given = input["agents"] as number[] | undefined;
  if (given === undefined) {
    const running = port.list().filter((snapshot) => snapshot.state === "running").map((snapshot) => snapshot.number);
    if (running.length === 0) throw new ToolError("no_agents", "W sesji nie działa żaden agent w tle.", "Parametr agents wskazuje numery agentów.");
    return running;
  }
  const numbers = [...new Set(given)];
  const unknown = numbers.filter((number) => port.get(number) === undefined);
  if (unknown.length > 0) throw new ToolError("not_found", "Brak agentów: " + unknown.map((number) => "#" + number).join(", ") + ".");
  return numbers;
}

function requiredCount(input: Input, mode: BarrierMode, size: number): number {
  const count = input["count"];
  if (mode !== "count") {
    if (count !== undefined) throw new ToolError("invalid_argument", "Parametr count wymaga mode=count.");
    return 0;
  }
  if (typeof count !== "number") throw new ToolError("invalid_argument", "Warunek count wymaga parametru count.");
  if (count > size) throw new ToolError("invalid_argument", "Parametr count (" + count + ") przekracza liczbę agentów (" + size + ").");
  return count;
}

/** Termin bariery: wartość z wywołania przycięta do limitu Operatora; limit jest też terminem domyślnym. */
function deadlineAt(input: Input, context: ToolContext): number | null {
  const top = operatorNumber(context.env, "DEADLINE_MAX_S", 0);
  const given = typeof input["deadline_s"] === "number" ? input["deadline_s"] : 0;
  const seconds = top === 0 ? given : given === 0 ? top : Math.min(given, top);
  return seconds === 0 ? null : context.clock.now() + seconds * 1000;
}

/**
 * Realizuje polecenie rejestracji bariery: wybiera agentów, składa rekord bariery, ocenia warunek
 * przy rejestracji i uzbraja barierę, gdy warunek nie jest jeszcze spełniony.
 *
 * @param input Parametry wywołania opisujące zbiór agentów, warunek i termin bariery.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z opisem stanu bariery po rejestracji.
 * @throws ToolError, gdy liczba czynnych barier przekracza limit Operatora albo parametry są sprzeczne.
 */
async function registerCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const deps = dependencies(context);
  const top = Math.floor(operatorNumber(context.env, "MAX_ACTIVE", 32));
  if (activeCount(deps) >= top) throw new ToolError("limit", "Liczba czynnych barier osiągnęła limit Operatora (" + top + ").", "Polecenie cancel zwalnia barierę.");
  const agents = selectAgents(input, deps.agents);
  const mode = (input["mode"] as BarrierMode | undefined) ?? "all";
  const record: BarrierRecord = {
    id: deps.store.nextId(),
    label: typeof input["label"] === "string" ? input["label"] : "",
    agents,
    mode,
    count: requiredCount(input, mode, agents.length),
    success_only: input["success_only"] === true,
    deadline_at: deadlineAt(input, context),
    state: "waiting",
    created_at: context.clock.now(),
    closed_at: null,
    registered_by: context.call.id,
    delivery: "",
  };
  const state = evaluate(record, deps.agents);
  context.audit({ event: "barrier_registered", barrier: record.id, agents, mode, state });
  if (state !== "waiting") {
    record.state = state;
    record.closed_at = record.created_at;
    record.delivery = context.call.id;
    deps.store.save(record);
    return { text: renderBarrier(record, deps.agents, context.clock.now()) + "\nwarunek rozstrzygnięty przy rejestracji; osobne zdarzenie nie nadejdzie", data: { barrier_id: record.id, state } };
  }
  deps.store.save(record);
  arm(record, deps);
  return { text: headLine(record, deps.agents, context.clock.now()) + "; jedno zdarzenie nadejdzie samoczynnie po rozstrzygnięciu warunku", data: { barrier_id: record.id, state } };
}

function loadBarrier(deps: BarrierDeps, id: string): BarrierRecord {
  const record = deps.store.load(id);
  if (record === undefined) throw new ToolError("not_found", "Brak bariery " + id + ".", "Polecenie list podaje identyfikatory.");
  return record;
}

/**
 * Realizuje polecenie odczytu bieżącego stanu bariery i jej agentów.
 *
 * @param input Parametry wywołania z identyfikatorem bariery.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z opisem stanu bariery.
 * @throws ToolError, gdy bariera o podanym identyfikatorze nie istnieje.
 */
async function statusCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const deps = dependencies(context);
  const record = loadBarrier(deps, String(input["barrier_id"]));
  return { text: renderBarrier(record, deps.agents, context.clock.now()), isError: record.state === "unreachable", data: { barrier_id: record.id, state: record.state, agents: record.agents } };
}

async function listCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const deps = dependencies(context);
  const records = deps.store.list().filter((record) => input["all"] === true || record.state === "waiting");
  if (records.length === 0) return { text: input["all"] === true ? "brak barier w sesji" : "brak czynnych barier" };
  return { text: records.map((record) => headLine(record, deps.agents, context.clock.now())).join("\n"), data: { count: records.length } };
}

/**
 * Realizuje polecenie anulowania bariery bez doręczania zdarzenia.
 *
 * @param input Parametry wywołania z identyfikatorem bariery.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z potwierdzeniem anulowania albo informacją o barierze już rozstrzygniętej.
 * @throws ToolError, gdy bariera o podanym identyfikatorze nie istnieje.
 */
async function cancelCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const deps = dependencies(context);
  const id = String(input["barrier_id"]);
  const before = loadBarrier(deps, id);
  if (before.state !== "waiting") return { text: id + " " + before.state + ": bariera już rozstrzygnięta" };
  cancel(id, deps);
  return { text: id + " cancelled: zdarzenie nie nadejdzie" };
}

const BARRIER_ID: JsonSchemaProperty = { type: "string", pattern: "^wait-[0-9]+$", description: "Identyfikator bariery z wyniku rejestracji albo wykazu. Domyślnie brak (wymagany)." };

/**
 * Definicja narzędzia AgentWait; rejestracja kończy wywołanie od razu, a rozstrzygnięcie warunku
 * bariery doręcza jedno zdarzenie.
 */
const agentWait: ToolDefinition = defineCommandTool({
  name: TOOL,
  description:
    "Rejestruje barierę na zbiorze agentów w tle: warunek (wszyscy, dowolny, N z M) i opcjonalny termin. Wywołanie kończy się od razu; po rozstrzygnięciu warunku jedno zdarzenie ze stanem agentów (spełniony, termin minął albo warunek nieosiągalny) zostaje doręczone samoczynnie pod identyfikatorem wywołania rejestrującego, bez wstrzymywania pracy.",
  sideEffects: "read",
  control: true,
  defaultCommand: "register",
  commands: {
    register: {
      description: "rejestruje barierę i kończy wywołanie",
      properties: {
        agents: { type: "array", items: { type: "integer", minimum: 1 }, minItems: 1, maxItems: 64, description: "Numery agentów objętych barierą. Domyślnie wszyscy działający agenci sesji." },
        mode: { type: "string", enum: ["all", "any", "count"], description: "Warunek: all (wszyscy zakończyli), any (dowolny zakończył), count (zakończyło co najmniej count agentów). Domyślnie all." },
        count: { type: "integer", minimum: 1, maximum: 64, description: "Wymagana liczba zakończonych agentów dla mode=count. Domyślnie brak (wymagany dla count)." },
        success_only: { type: "boolean", description: "Liczy wyłącznie agentów zakończonych powodzeniem; warunek niemożliwy do spełnienia zamyka barierę stanem unreachable. Domyślnie false." },
        deadline_s: { type: "number", minimum: 1, maximum: 86400, description: "Termin w sekundach, po którym bariera zamyka się stanem expired z bieżącym stanem agentów. Domyślnie brak (limit Operatora, o ile ustawiony)." },
        label: { type: "string", maxLength: 80, description: "Etykieta bariery widoczna w zdarzeniu i wykazie. Domyślnie brak." },
      },
      run: registerCommand,
    },
    status: { description: "zwraca bieżący stan bariery i agentów", properties: { barrier_id: BARRIER_ID }, required: ["barrier_id"], run: statusCommand },
    list: { description: "wykaz barier sesji", properties: { all: { type: "boolean", description: "Obejmuje także bariery rozstrzygnięte i anulowane. Domyślnie false." } }, run: listCommand },
    cancel: { description: "anuluje barierę bez zdarzenia", properties: { barrier_id: BARRIER_ID }, required: ["barrier_id"], run: cancelCommand },
  },
});

export { agentWait };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
