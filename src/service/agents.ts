// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/agents (sektor service Danaco Code).
// Odpowiedzialność: moduł udostępnia interfejsowi Operatora wykaz agentów sesji oraz przebieg każdego
//   z nich. Rejestr agentów przechowuje wyłącznie bieżący stan, dlatego przebieg jest budowany z
//   kolejnych zmian stanu obserwowanych w rejestrze.
// Zależności: typ `AgentRegistry` z rejestru agentów; typy `AgentState` i `AgentStatus` z typów
//   agentów; typ `ControlResult` z modułu sterowania sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { AgentRegistry } from "../agents/registry.ts";
import type { AgentState, AgentStatus } from "../agents/types.ts";
import type { ControlResult } from "./control.ts";

/**
 * Wiersz wykazu agentów prezentowany w interfejsie Operatora. Zawiera identyfikator, etykietę, rolę,
 * stan sprowadzony do czterech wartości, model, koszt, liczbę tur, znaczniki czasu, identyfikator
 * agenta nadrzędnego oraz podsumowanie.
 */
interface AgentRow {
  id: string;
  label: string;
  role: "main" | "background";
  status: "running" | "idle" | "done" | "error";
  model: string;
  cost_usd: number;
  turns: number;
  started_at: string;
  updated_at: string;
  parent_id: string;
  summary: string;
}

/**
 * Zdarzenie przebiegu agenta. Pole `ts` zawiera znacznik czasu, pole `kind` rodzaj zdarzenia, a pole
 * `text` towarzyszący opis.
 */
interface AgentRunEvent {
  ts: string;
  kind: string;
  text: string;
}

/**
 * Port wykazu agentów. Metoda `list` zwraca bieżący wykaz agentów, a metoda `runs` przebieg agenta
 * o wskazanym identyfikatorze albo wartość niezdefiniowaną dla agenta nieznanego.
 */
interface AgentsPort {
  list(): AgentRow[];
  runs(id: string): AgentRunEvent[] | undefined;
}

/**
 * Sprowadza stan agenta z rejestru do jednego z czterech stanów prezentowanych klientowi.
 *
 * @param state Stan agenta w rejestrze.
 * @returns Stan prezentowany klientowi: `running`, `done`, `error` albo `idle`.
 */
function statusOf(state: AgentState): AgentRow["status"] {
  if (state === "running" || state === "stopping") return "running";
  if (state === "done" || state === "stopped") return "done";
  return state === "failed" ? "error" : "idle";
}

/**
 * Formatuje znacznik czasu jako łańcuch w formacie ISO 8601.
 *
 * @param time Znacznik czasu w milisekundach albo wartość niezdefiniowana.
 * @returns Łańcuch w formacie ISO 8601 albo pusty łańcuch dla wartości niezdefiniowanej.
 */
function iso(time: number | undefined): string {
  return time === undefined ? "" : new Date(time).toISOString();
}

/**
 * Buduje wiersz wykazu agentów na podstawie stanu agenta.
 *
 * @param status Stan agenta pochodzący z rejestru.
 * @param updatedAt Znacznik czasu ostatniej zmiany stanu w milisekundach.
 * @returns Wiersz wykazu agentów gotowy do prezentacji.
 */
function agentRow(status: AgentStatus, updatedAt: number): AgentRow {
  const spec = status.spec;
  return {
    id: status.id,
    label: spec.role,
    role: spec.parentId ? "background" : "main",
    status: statusOf(status.state),
    model: spec.modelCode,
    cost_usd: status.spent.costUsd,
    turns: status.spent.toolCalls,
    started_at: iso(status.startedAt ?? status.createdAt),
    updated_at: iso(updatedAt),
    parent_id: spec.parentId ?? "",
    summary: status.error ?? spec.whenToUse ?? "",
  };
}

/**
 * Obserwuje rejestr agentów i buduje port udostępniający ich wykaz oraz przebieg.
 *
 * Przebieg każdego agenta jest ograniczony do zadanej liczby ostatnich zdarzeń, aby długotrwała
 * sesja nie zajmowała rosnącej ilości pamięci. Zdarzenie przebiegu powstaje wyłącznie przy zmianie
 * stanu albo wystąpieniu błędu.
 *
 * @param registry Rejestr agentów obserwowany pod kątem zmian stanu.
 * @param now Funkcja zwracająca bieżący czas w milisekundach.
 * @param limit Maksymalna liczba zdarzeń przebiegu zachowywanych dla jednego agenta.
 * @returns Port udostępniający wykaz agentów oraz ich przebieg.
 */
function watchAgents(registry: AgentRegistry, now: () => number, limit: number): AgentsPort {
  const runs = new Map<string, AgentRunEvent[]>();
  const updated = new Map<string, number>();
  const last = new Map<string, string>();
  const record = (id: string, kind: string, text: string): void => {
    const list = runs.get(id) ?? [];
    list.push({ ts: iso(now()), kind, text });
    if (list.length > limit) list.splice(0, list.length - limit);
    runs.set(id, list);
  };
  registry.changed.subscribe((event) => {
    updated.set(event.id, now());
    if (event.type === "removed") return record(event.id, "removed", "");
    const status = event.status;
    if (!status) return;
    const key = `${status.state}|${status.error ?? ""}`;
    if (last.get(event.id) === key) return;
    last.set(event.id, key);
    record(event.id, status.state, status.error ?? "");
  });
  return {
    list: () =>
      registry.list().map((status) => agentRow(status, updated.get(status.id) ?? status.createdAt)),
    runs: (id) => (registry.get(id) || runs.has(id) ? (runs.get(id) ?? []) : undefined),
  };
}

/**
 * Obsługuje żądanie sterujące dotyczące agentów: wykaz agentów oraz przebieg wskazanego agenta.
 *
 * Brak portu skutkuje wynikiem negatywnym z kodem `unsupported_request`. Żądanie przebiegu wymaga
 * niepustego identyfikatora agenta, a nieznany identyfikator skutkuje wynikiem negatywnym.
 *
 * @param body Treść żądania sterującego w postaci rekordu pól.
 * @param port Opcjonalny port wykazu agentów.
 * @returns Wynik sterowania z wykazem agentów albo przebiegiem agenta, bądź opisem błędu.
 */
function handleAgentsRequest(
  body: Record<string, unknown>,
  port: AgentsPort | undefined,
): ControlResult {
  const subtype = String(body.subtype);
  if (!port) {
    const error = `Unsupported control request subtype: ${subtype}`;
    return { ok: false, error, code: "unsupported_request" };
  }
  if (subtype === "agents_list") return { ok: true, response: { agents: port.list() } };
  const id = body.agent_id;
  if (typeof id !== "string" || id === "") {
    return { ok: false, error: "agent_runs: agent_id must be a non-empty string" };
  }
  const events = port.runs(id);
  if (!events) return { ok: false, error: `agent_runs: unknown agent: ${id}` };
  return { ok: true, response: { events } };
}

/** Lista podtypów żądań sterujących obsługiwanych przez moduł agentów. */
const AGENT_SUBTYPES: readonly string[] = ["agents_list", "agent_runs"];

export { AGENT_SUBTYPES, agentRow, watchAgents, handleAgentsRequest };
export type { AgentRow, AgentRunEvent, AgentsPort };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
