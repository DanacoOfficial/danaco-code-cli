// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł widoków podsystemu agentów. Odpowiada za kartę agenta, zbiór kart wykazu, oś czasu
// zdarzeń agenta, węzeł postępu oczekiwania oraz odnośniki `danaco://` zwracane w danych wyniku.

import { pathToFileURL } from "node:url";
import { cards, progress, timeline, viewModel, withId } from "../../view/index.ts";
import type { Card, KeyValueEntry, Severity, TimelineEntry, ViewModel, ViewNode } from "../../view/index.ts";
import { STATE_LABELS } from "./describe.ts";
import { duration, secondsOf } from "./store.ts";
import type { AgentRecord, AgentState, AgentStore } from "./store.ts";
import type { AgentsSettings } from "./config.ts";

// --- Odnośniki wyniku ---
/** Odnośnik do zasobu albo pliku dołączany do danych wyniku. */
interface ResultLink {
  uri: string;
  description: string;
  mime: string;
  name: string;
}

/** Szablony adresów zasobów agentów (jak `agent_watch` pierwowzoru). */
const URIS = {
  status: (number: number): string => "danaco://agent/" + String(number) + "/status",
  result: (number: number): string => "danaco://agent/" + String(number) + "/result",
  agents: "danaco://agents",
} as const;

/** Odnośnik do katalogu agenta jako `file://`. */
function directoryLink(store: AgentStore, number: number, description: string, name: string): ResultLink {
  return { uri: pathToFileURL(store.agentDir(number)).toString(), description, mime: "inode/directory", name };
}

// --- Karta agenta ---
/** Waga karty według stanu agenta. */
function severityOf(state: AgentState): Severity {
  switch (state) {
    case "error":
      return "error";
    case "finished":
    case "ready":
      return "success";
    case "stopped":
      return "warning";
    case "starting":
      return "notice";
    case "working":
      return "info";
  }
}

/** Karta jednego agenta: tytuł z numerem i celem, pola stanu, typu, modelu, czasu i kosztu. */
function agentCard(record: AgentRecord, settings: AgentsSettings, nowMs: number, resultPath?: string): Card {
  const fields: KeyValueEntry[] = [
    { key: "state", value: STATE_LABELS[record.state], severity: severityOf(record.state) },
    { key: "type", value: record.type || "-" },
    { key: "model", value: settings.MODEL_LABEL },
    { key: "duration", value: duration(record, nowMs) },
    { key: "cost", value: record.totalCostUsd.toFixed(2) + " USD" },
    { key: "turns", value: String(record.turns) },
  ];
  if (record.lastStep.length > 0) fields.push({ key: "last step", value: record.lastStep });
  if (record.error.length > 0) fields.push({ key: "error", value: record.error, severity: "error" });
  if (resultPath !== undefined) fields.push({ key: "result file", value: resultPath });
  const card: Card = { title: "agent #" + String(record.number) + ": " + (record.description || "-"), id: "agent-" + String(record.number), severity: severityOf(record.state), fields };
  return card;
}

/** Widok z jedną kartą agenta. */
function agentView(record: AgentRecord, settings: AgentsSettings, nowMs: number, resultPath?: string): ViewModel {
  return viewModel(withId(cards([agentCard(record, settings, nowMs, resultPath)]), "agents"));
}

/** Widok wykazu: karty wszystkich agentów. */
function listView(records: AgentRecord[], settings: AgentsSettings, nowMs: number, store: AgentStore): ViewModel {
  const items = records.map((record) => agentCard(record, settings, nowMs, store.hasResultFile(record.number) ? store.resultPath(record.number) : undefined));
  return viewModel(withId(cards(items), "agents"));
}

// --- Oś czasu agenta ---
/** Zdarzenia agenta na osi czasu: start, ostatni krok, koniec. */
function agentTimeline(record: AgentRecord, nowMs: number): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const start = secondsOf(record.startedAt);
  if (start !== null) entries.push({ at: start * 1000, label: "started", detail: record.type });
  if (record.lastStep.length > 0) entries.push({ at: nowMs, label: "last step", detail: record.lastStep, severity: "info" });
  const end = secondsOf(record.endedAt);
  if (end !== null) entries.push({ at: end * 1000, label: STATE_LABELS[record.state], severity: severityOf(record.state), detail: record.error.length > 0 ? record.error : undefined } as TimelineEntry);
  return entries;
}

/** Widok wyniku: karta agenta i oś czasu. */
function resultView(record: AgentRecord, settings: AgentsSettings, nowMs: number, resultPath: string | null): ViewModel {
  const root: ViewNode = withId(cards([agentCard(record, settings, nowMs, resultPath ?? undefined)]), "agents");
  root.children = [withId(timeline(agentTimeline(record, nowMs)), "agent-timeline")];
  return viewModel(root);
}

// --- Postęp oczekiwania ---
/** Widok postępu oczekiwania: wartość w sekundach, całość i etykieta. */
function waitProgress(elapsedS: number, totalS: number, label: string): ViewModel {
  return viewModel(withId(progress(elapsedS, totalS, label), "agents-wait"));
}

export { URIS, agentCard, agentTimeline, agentView, directoryLink, listView, resultView, severityOf, waitProgress };
export type { ResultLink };
