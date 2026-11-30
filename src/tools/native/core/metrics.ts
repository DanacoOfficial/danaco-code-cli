// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: metrics (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi pomiary pojedynczych wywołań narzędzi natywnych, utrwala je w
//   dzienniku pomiarów sesji w formacie JSON Lines oraz prowadzi zagregowane sumy w pamięci na
//   potrzeby raportu kosztów sesji i pomiaru wydajności. Dostarcza także parser odczytujący
//   zapisane pomiary z treści dziennika.
// Zależności: magazyn plików sesji `SessionStore` udostępniający operacje dopisania i odczytu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { SessionStore } from "./session.ts";

/** Nazwa pliku dziennika pomiarów w obszarze sesji narzędzi natywnych. */
const METRICS_FILE = "metrics.jsonl";

/** Pomiar jednego wywołania: czasy w ms, rozmiar pełnego wyniku i części doręczonej do kontekstu. */
interface CallMetric {
  id: string;
  tool: string;
  command: string | null;
  state: string;
  at: number;
  queuedMs: number;
  runMs: number;
  totalMs: number;
  chars: number;
  delivered: number;
  omitted: number;
}

/** Zagregowane sumy dla zbioru wywołań: liczba wywołań, liczba błędów oraz łączne czasy i rozmiary. */
interface ToolTotals {
  calls: number;
  errors: number;
  totalMs: number;
  chars: number;
  delivered: number;
}

/** Podsumowanie pomiarów sesji: sumy ogólne, liczba wywołań odrzuconych oraz sumy w rozbiciu na narzędzia. */
interface MetricsSummary extends ToolTotals {
  rejected: number;
  byTool: Record<string, ToolTotals>;
}

function emptyTotals(): ToolTotals {
  return { calls: 0, errors: 0, totalMs: 0, chars: 0, delivered: 0 };
}

function addTo(totals: ToolTotals, metric: CallMetric): void {
  totals.calls += 1;
  if (metric.state !== "done") totals.errors += 1;
  totals.totalMs += metric.totalMs;
  totals.chars += metric.chars;
  totals.delivered += metric.delivered;
}

/** Pomiary wywołań w `$DANACO_SESSION/native/metrics.jsonl` oraz sumy w pamięci dla SessionCost i benchmarku. */
class MetricsLog {
  readonly #store: SessionStore;
  readonly #summary: MetricsSummary = { ...emptyTotals(), rejected: 0, byTool: {} };

  constructor(store: SessionStore) {
    this.#store = store;
  }

  /** Zwraca bezwzględną ścieżkę pliku dziennika pomiarów w obszarze sesji. */
  get path(): string {
    return this.#store.path(METRICS_FILE);
  }

  /**
   * Dolicza pomiar do sum w pamięci oraz dopisuje go do dziennika pomiarów sesji.
   *
   * @param metric Pomiar pojedynczego wywołania narzędzia.
   * @remarks Niepowodzenie dopisania do dziennika jest pochłaniane, aby pomiar nie przerywał obsługi wywołania.
   */
  record(metric: CallMetric): void {
    addTo(this.#summary, metric);
    addTo((this.#summary.byTool[metric.tool] ??= emptyTotals()), metric);
    try {
      this.#store.append(METRICS_FILE, JSON.stringify(metric) + "\n");
    } catch {
      return;
    }
  }

  /** Zwiększa licznik wywołań odrzuconych przed wykonaniem. */
  rejected(): void {
    this.#summary.rejected += 1;
  }

  /** Zwraca niezależną kopię bieżącego podsumowania pomiarów sesji. */
  summary(): MetricsSummary {
    return structuredClone(this.#summary);
  }
}

/** Czyta pomiary z pliku sesji; wiersze nieczytelne są pomijane. */
function parseMetrics(text: string): CallMetric[] {
  return text.split("\n").flatMap((line) => {
    try {
      return line.trim() === "" ? [] : [JSON.parse(line) as CallMetric];
    } catch {
      return [];
    }
  });
}

export { METRICS_FILE, MetricsLog, parseMetrics };
export type { CallMetric, ToolTotals, MetricsSummary };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
