// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: widoki prezentacyjne agentów w tle.
// Odpowiedzialność: moduł buduje modele widoków agentów: kartę pojedynczego agenta, zbiór kart wykazu,
// oś czasu zdarzeń, węzeł postępu oczekiwania oraz odnośniki do zasobów i katalogów agentów zwracane w
// danych wyniku narzędzi.
// Zależności: moduł korzysta z konwersji ścieżki na adres pliku, z konstruktorów widoków, z etykiet
// stanów i funkcji czasu modułu opisu oraz z magazynu stanu i ustawień agentów.

import { pathToFileURL } from "node:url";
import { cards, progress, timeline, viewModel, withId } from "../../view/index.ts";
import type { Card, KeyValueEntry, Severity, TimelineEntry, ViewModel, ViewNode } from "../../view/index.ts";
import { STATE_LABELS } from "./describe.ts";
import { duration, secondsOf } from "./store.ts";
import type { AgentRecord, AgentState, AgentStore } from "./store.ts";
import type { AgentsSettings } from "./config.ts";

/** Odnośnik do zasobu albo pliku dołączany do danych wyniku narzędzia: adres, opis, typ MIME i nazwa. */
interface ResultLink {
  uri: string;
  description: string;
  mime: string;
  name: string;
}

/** Szablony adresów zasobów agentów: stan agenta, wynik agenta oraz wykaz agentów. */
const URIS = {
  status: (number: number): string => "danaco://agent/" + String(number) + "/status",
  result: (number: number): string => "danaco://agent/" + String(number) + "/result",
  agents: "danaco://agents",
} as const;

/**
 * Buduje odnośnik do katalogu agenta w postaci adresu pliku.
 *
 * @param store Magazyn stanu agentów sesji.
 * @param number Numer agenta w bieżącej sesji.
 * @param description Opis odnośnika.
 * @param name Nazwa odnośnika.
 * @returns Odnośnik wyniku wskazujący katalog agenta.
 */
function directoryLink(store: AgentStore, number: number, description: string, name: string): ResultLink {
  return { uri: pathToFileURL(store.agentDir(number)).toString(), description, mime: "inode/directory", name };
}

/**
 * Odwzorowuje stan agenta na wagę prezentacyjną karty.
 *
 * @param state Stan agenta.
 * @returns Waga prezentacyjna odpowiadająca stanowi agenta.
 */
function severityOf(state: AgentState): Severity {
  switch (state) {
    case "error":
      return "error";
    case "finished":
    case "ready":
      return "success";
    case "stopped":
      return "warning";
    case "queued":
    case "starting":
      return "notice";
    case "working":
      return "info";
  }
}

/**
 * Buduje kartę pojedynczego agenta: tytuł z numerem i celem oraz pola stanu, typu, modelu, czasu
 * pracy, kosztu i liczby tur, a także opcjonalne pola ostatniego kroku, błędu i pliku wyniku.
 *
 * @param record Wpis agenta.
 * @param settings Ustawienia podsystemu agentów.
 * @param nowMs Bieżący czas w milisekundach.
 * @param resultPath Ścieżka pliku wyniku agenta albo wartość niezdefiniowana.
 * @returns Karta prezentacyjna agenta.
 */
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

/**
 * Buduje model widoku zawierający jedną kartę agenta.
 *
 * @param record Wpis agenta.
 * @param settings Ustawienia podsystemu agentów.
 * @param nowMs Bieżący czas w milisekundach.
 * @param resultPath Ścieżka pliku wyniku agenta albo wartość niezdefiniowana.
 * @returns Model widoku z kartą agenta.
 */
function agentView(record: AgentRecord, settings: AgentsSettings, nowMs: number, resultPath?: string): ViewModel {
  return viewModel(withId(cards([agentCard(record, settings, nowMs, resultPath)]), "agents"));
}

/**
 * Buduje model widoku wykazu z kartami wszystkich przekazanych agentów.
 *
 * @param records Lista wpisów agentów.
 * @param settings Ustawienia podsystemu agentów.
 * @param nowMs Bieżący czas w milisekundach.
 * @param store Magazyn stanu agentów sesji.
 * @returns Model widoku z kartami agentów.
 */
function listView(records: AgentRecord[], settings: AgentsSettings, nowMs: number, store: AgentStore): ViewModel {
  const items = records.map((record) => agentCard(record, settings, nowMs, store.hasResultFile(record.number) ? store.resultPath(record.number) : undefined));
  return viewModel(withId(cards(items), "agents"));
}

/**
 * Buduje wpisy osi czasu dla agenta: rozpoczęcie pracy, ostatni krok oraz zdarzenie końcowe.
 *
 * @param record Wpis agenta.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Lista wpisów osi czasu agenta.
 */
function agentTimeline(record: AgentRecord, nowMs: number): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const start = secondsOf(record.startedAt);
  if (start !== null) entries.push({ at: start * 1000, label: "started", detail: record.type });
  if (record.lastStep.length > 0) entries.push({ at: nowMs, label: "last step", detail: record.lastStep, severity: "info" });
  const end = secondsOf(record.endedAt);
  if (end !== null) entries.push({ at: end * 1000, label: STATE_LABELS[record.state], severity: severityOf(record.state), detail: record.error.length > 0 ? record.error : undefined } as TimelineEntry);
  return entries;
}

/**
 * Buduje model widoku wyniku agenta złożony z karty agenta oraz osi czasu zdarzeń.
 *
 * @param record Wpis agenta.
 * @param settings Ustawienia podsystemu agentów.
 * @param nowMs Bieżący czas w milisekundach.
 * @param resultPath Ścieżka pliku wyniku agenta albo wartość pusta.
 * @returns Model widoku wyniku agenta.
 */
function resultView(record: AgentRecord, settings: AgentsSettings, nowMs: number, resultPath: string | null): ViewModel {
  const root: ViewNode = withId(cards([agentCard(record, settings, nowMs, resultPath ?? undefined)]), "agents");
  root.children = [withId(timeline(agentTimeline(record, nowMs)), "agent-timeline")];
  return viewModel(root);
}

/**
 * Buduje model widoku postępu oczekiwania z upływem czasu, całkowitym czasem i etykietą.
 *
 * @param elapsedS Upłynięty czas oczekiwania w sekundach.
 * @param totalS Całkowity czas oczekiwania w sekundach.
 * @param label Etykieta opisująca postęp.
 * @returns Model widoku postępu oczekiwania.
 */
function waitProgress(elapsedS: number, totalS: number, label: string): ViewModel {
  return viewModel(withId(progress(elapsedS, totalS, label), "agents-wait"));
}

export { URIS, agentCard, agentTimeline, agentView, directoryLink, listView, resultView, severityOf, waitProgress };
export type { ResultLink };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
