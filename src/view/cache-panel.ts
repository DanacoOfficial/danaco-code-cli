// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: view/cache-panel (sektor view Danaco Code).
// Odpowiedzialność: moduł buduje panel stanu pamięci podręcznej konfiguracji zapytania w
//   dwóch postaciach wytwarzanych z jednego modelu panelu: tekstowej dla sesji terminalowej
//   oraz modelu widoku dla klienta usługi. Prezentuje stan pamięci podręcznej, znaczniki
//   ostatniego żądania, przyczynę unieważnienia oraz symulację polityk, a także składa
//   wiersz protokołu usługi przekazywany po zakończeniu tury.
// Zależności: konstruktory węzłów z modułu `builders`, typy modelu widoku z modułu
//   `view-model` oraz typy inspekcji, stanu i modelu panelu z sektora pamięci podręcznej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { keyValue, table, viewModel } from "./builders.ts";
import type { KeyValueEntry, TableCell, TableColumn, ViewModel, ViewNode } from "./view-model.ts";
import type { CacheInspection } from "../cache/inspection.ts";
import type { CachePanelView } from "../cache/view-model.ts";
import type { CacheStatus } from "../cache/status.ts";

/** Wiersz protokołu usługi opisujący stan pamięci podręcznej po turze: wiersz statusu, stan, model widoku oraz identyfikatory. */
type CacheStatusRow = { type: "system"; subtype: "cache_status"; status_line: string; cache: CacheStatus; view: ViewModel; uuid: string; session_id: string };

/** Identyfikator węzła korzenia panelu pamięci podręcznej. */
const CACHE_PANEL_ID = "prompt-cache";

const SIMULATION_COLUMNS: TableColumn[] = [
  { key: "plan", label: "Plan" },
  { key: "breakpoints", label: "Znaczniki", align: "right" },
  { key: "gain", label: "Zysk", align: "right" },
  { key: "delta", label: "Różnica", align: "right" },
  { key: "ttls", label: "TTL" },
];

const NO_PREVIOUS_REQUEST = "brak poprzedniego żądania do porównania";

function percent(ratio: number | null): string {
  return ratio === null ? "—" : String(Math.round(ratio * 100)) + "%";
}

function seconds(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return total < 60 ? String(total) + " s" : String(Math.floor(total / 60)) + " min " + String(total % 60) + " s";
}

function expiry(status: CacheStatus, now: number): string {
  const summary = status.summary;
  if (summary === null || summary.expiresAt === null) return "—";
  const ttl = summary.lastRequest?.ttl ?? "5m";
  return summary.warm ? ttl + ", wygasa za " + seconds(summary.expiresAt - now) : ttl + ", wygasł " + seconds(now - summary.expiresAt) + " temu";
}

function lastMiss(status: CacheStatus, now: number): string {
  const summary = status.summary;
  if (summary === null || summary.lastMissAt === null) return "brak";
  return (status.lastMissLabel ?? "unknown") + " (" + seconds(now - summary.lastMissAt) + " temu)";
}

function coreEntries(status: CacheStatus, now: number): KeyValueEntry[] {
  const totals = status.totals;
  const outcome = status.last?.outcome ?? "—";
  return [
    { key: "Planista", value: status.planner },
    { key: "Żądania", value: String(totals.requests) },
    { key: "Tokeny z cache", value: percent(status.summary?.hitRatio ?? totals.hitRatio) },
    { key: "Odczyt", value: String(totals.readTokens) },
    { key: "Zapis", value: String(totals.writeTokens) + " (1h: " + String(totals.write1hTokens) + ")" },
    outcome === "miss" ? { key: "Wynik ostatniego żądania", value: outcome, severity: "warning" } : { key: "Wynik ostatniego żądania", value: outcome },
    { key: "TTL", value: expiry(status, now) },
    { key: "Ostatnie chybienie", value: lastMiss(status, now) },
    { key: "Przebudowa po wygaśnięciu", value: status.recacheTokens === null ? "oczekiwana po kompaktacji" : String(status.recacheTokens) + " tokenów" },
  ];
}

function statusEntries(status: CacheStatus, now: number): KeyValueEntry[] {
  const entries = coreEntries(status, now);
  if (status.planned !== null) entries.push({ key: "Wybór TTL", value: status.planned.systemTtl + " (" + status.planned.reason + ", " + status.planned.querySource + ")" });
  if (status.degraded !== null) entries.push({ key: "Degradacja", value: status.degraded.action + " → " + status.degraded.state, severity: "warning" });
  if (status.coverage !== null) entries.push({ key: "Pokrycie", value: status.coverage });
  if (status.compact !== null) entries.push({ key: "Kompaktacja", value: status.compact.mode + (status.compact.reason === null ? "" : " (" + status.compact.reason + ")") });
  return entries;
}

function markerRows(panel: CachePanelView): TableCell[][] {
  return panel.markers.map((marker) => [marker.where + "[" + String(marker.index) + "]", marker.ttl, marker.scope ?? "", marker.blockId, marker.segment]);
}

function invalidationEntries(panel: CachePanelView): KeyValueEntry[] {
  const found = panel.invalidation;
  if (found === undefined) return [{ key: "Unieważnienie", value: NO_PREVIOUS_REQUEST }];
  return [
    { key: "Powód", value: found.reason, ...(found.lostTokens > 0 ? { severity: "warning" as const } : {}) },
    { key: "Pierwszy zmieniony blok", value: found.changedBlockId ?? "—" },
    { key: "Stabilny prefiks", value: String(found.stablePrefixTokens) + " tokenów" },
    { key: "Utracone", value: String(found.lostTokens) + " tokenów" },
  ];
}

function simulationRows(panel: CachePanelView): TableCell[][] {
  return (panel.simulation?.rows ?? []).map((row) => [row.label, row.breakpoints, Math.round(row.expectedGain), Math.round(row.deltaGain), row.ttls]);
}

function forecastLine(panel: CachePanelView): string {
  const forecast = panel.forecast;
  const gap = forecast.gapSeconds === null ? "—" : forecast.gapSeconds.toFixed(1) + " s";
  return "odstęp żądań " + gap + ", odczyty w TTL " + String(forecast.expectedReads) + ", próbki " + String(forecast.samples) + ", " + forecast.charsPerToken.toFixed(2) + " znaku/token";
}

/**
 * Składa model widoku panelu pamięci podręcznej z sekcji stanu, znaczników ostatniego
 * żądania, unieważnienia oraz symulacji polityk.
 *
 * @param panel Model panelu pamięci podręcznej będący źródłem danych.
 * @param now Bieżący znacznik czasu używany do wyznaczenia czasów względnych.
 * @returns Model widoku panelu pamięci podręcznej.
 */
function cachePanelModel(panel: CachePanelView, now: number): ViewModel {
  const children: ViewNode[] = [
    { ...keyValue(statusEntries(panel.status, now)), title: "Stan" },
    {
      ...table(
        [
          { key: "where", label: "Miejsce" },
          { key: "ttl", label: "TTL" },
          { key: "scope", label: "Zasięg" },
          { key: "block", label: "Blok" },
          { key: "segment", label: "Segment" },
        ],
        markerRows(panel),
      ),
      title: "Znaczniki ostatniego żądania",
    },
    { ...keyValue(invalidationEntries(panel)), title: "Unieważnienie" },
    {
      ...table(SIMULATION_COLUMNS, simulationRows(panel)),
      title: "Symulacja polityk (" + forecastLine(panel) + ")",
    },
  ];
  return viewModel({ kind: "panel", id: CACHE_PANEL_ID, title: panel.title, severity: panel.severity, props: { body: panel.status.statusLine }, children }, { source: "cache" });
}

function cellText(cell: TableCell): string {
  if (cell === null) return "";
  return typeof cell === "object" ? cell.text : String(cell);
}

/** Sekcja panelu pamięci podręcznej: stan, znaczniki, unieważnienia albo symulacja. */
type CacheSection = "status" | "markers" | "invalidation" | "simulation";

const SECTIONS: readonly CacheSection[] = ["status", "markers", "invalidation", "simulation"];

function sectionLines(panel: CachePanelView, section: CacheSection, now: number): string[] {
  if (section === "status") return [panel.status.statusLine, ...statusEntries(panel.status, now).map((entry) => entry.key + ": " + entry.value)];
  if (section === "markers")
    return [
      "Znaczniki ostatniego żądania (" + String(panel.markers.length) + "):",
      ...markerRows(panel).map((row) => "  " + row.map(cellText).filter((cell) => cell !== "").join(" · ")),
      "Segmenty: " + panel.bars.map((bar) => bar.segment + " " + String(bar.tokens) + " tok. (" + percent(bar.share) + ", znaczniki " + String(bar.breakpoints) + ")").join(" · "),
    ];
  if (section === "invalidation")
    return ["Unieważnienie: " + (panel.invalidation === undefined ? NO_PREVIOUS_REQUEST : invalidationEntries(panel).map((entry) => entry.key + ": " + entry.value).join(", "))];
  return [
    "Symulacja polityk (" + forecastLine(panel) + "):",
    "  " + SIMULATION_COLUMNS.map((column) => column.label).join(" | "),
    ...simulationRows(panel).map((row) => "  " + row.map(cellText).join(" | ")),
    ...(panel.simulation?.baseline.reasons ?? []).map((reason) => "  plan bazowy allocatora: " + reason),
  ];
}

/**
 * Składa tekstową postać panelu pamięci podręcznej dla sesji terminalowej.
 *
 * @param panel Model panelu pamięci podręcznej będący źródłem danych.
 * @param now Bieżący znacznik czasu używany do wyznaczenia czasów względnych.
 * @param sections Sekcje włączane do tekstu; po pominięciu tekst obejmuje cały panel.
 * @returns Tekstowa postać panelu złożona z wierszy wskazanych sekcji.
 */
function cachePanelText(panel: CachePanelView, now: number, sections: readonly CacheSection[] = SECTIONS): string {
  return sections.flatMap((section) => sectionLines(panel, section, now)).join("\n");
}

/**
 * Składa wiersz protokołu usługi przekazywany po turze, łączący wiersz statusu, liczby z
 * dziennika oraz model widoku panelu pamięci podręcznej.
 *
 * @param inspection Wynik inspekcji pamięci podręcznej będący źródłem stanu i modelu panelu.
 * @param uuid Identyfikator wiersza protokołu.
 * @param sessionId Identyfikator sesji, której dotyczy wiersz.
 * @param now Bieżący znacznik czasu używany do wyznaczenia czasów względnych.
 * @returns Wiersz protokołu usługi opisujący stan pamięci podręcznej.
 */
function cacheStatusRow(inspection: CacheInspection, uuid: string, sessionId: string, now: number): CacheStatusRow {
  const status = inspection.status;
  return { type: "system", subtype: "cache_status", status_line: status.statusLine, cache: status, view: cachePanelModel(inspection.panel(), now), uuid, session_id: sessionId };
}

export { CACHE_PANEL_ID, cachePanelModel, cachePanelText, cacheStatusRow };
export type { CacheSection, CacheStatusRow };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
