// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/metrics (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł udostępnia mierniki w konwencji OpenTelemetry, obejmujące licznik,
//   licznik dwukierunkowy, histogram oraz miernik chwilowy, z agregacją prowadzoną osobno dla
//   każdego zbioru etykiet i zrzutem zagregowanych punktów. Nazwy metryk stosują konwencję
//   kropkową odpowiadającą miarom sesji.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Niemodyfikowalny zbiór etykiet metryki odwzorowujący nazwę etykiety na jej wartość tekstową. */
type Labels = Readonly<Record<string, string>>;

/**
 * Punkt metryki sumarycznej. Pole `kind` identyfikuje rodzaj punktu, `name` nazwę metryki, `labels`
 * zbiór etykiet, `value` zagregowaną wartość, a `monotonic` informuje, czy suma jest monotoniczna.
 */
interface SumPoint {
  readonly kind: "sum";
  readonly name: string;
  readonly labels: Labels;
  readonly value: number;
  readonly monotonic: boolean;
}

/**
 * Punkt metryki chwilowej. Pole `kind` identyfikuje rodzaj punktu, `name` nazwę metryki, `labels`
 * zbiór etykiet, a `value` ostatnią zarejestrowaną wartość.
 */
interface GaugePoint {
  readonly kind: "gauge";
  readonly name: string;
  readonly labels: Labels;
  readonly value: number;
}

/**
 * Punkt metryki histogramu. Pole `kind` identyfikuje rodzaj punktu, `name` nazwę metryki, `labels`
 * zbiór etykiet, a pola `count`, `sum`, `min` oraz `max` opisują liczbę próbek, ich sumę oraz
 * wartość najmniejszą i największą.
 */
interface HistogramPoint {
  readonly kind: "histogram";
  readonly name: string;
  readonly labels: Labels;
  readonly count: number;
  readonly sum: number;
  readonly min: number;
  readonly max: number;
}

/** Punkt dowolnej metryki: sumaryczny, chwilowy albo histogramu. */
type MetricPoint = SumPoint | GaugePoint | HistogramPoint;

/**
 * Licznik agregujący wartości. Metoda `add` dodaje wartość do serii wskazanej zbiorem etykiet.
 */
interface Counter {
  add(value: number, labels?: Labels): void;
}

/**
 * Miernik chwilowy. Metoda `set` ustala bieżącą wartość serii wskazanej zbiorem etykiet.
 */
interface Gauge {
  set(value: number, labels?: Labels): void;
}

/**
 * Histogram. Metoda `record` rejestruje pojedynczą próbkę w serii wskazanej zbiorem etykiet.
 */
interface Histogram {
  record(value: number, labels?: Labels): void;
}

/**
 * Wewnętrzny stan serii metryki gromadzący wartości agregowane dla jednego zbioru etykiet. Pola
 * obejmują rodzaj serii, nazwę, etykiety, cechę monotoniczności oraz akumulatory wartości, liczby
 * próbek, sumy oraz wartości skrajnych.
 */
interface Series {
  kind: "sum" | "gauge" | "histogram";
  name: string;
  labels: Labels;
  monotonic: boolean;
  value: number;
  count: number;
  sum: number;
  min: number;
  max: number;
}

/** Nazwy metryk w konwencji kropkowej, zgodne z miarami sesji. */
const METRIC_NAMES = {
  costUsage: "cost.usage",
  tokenInput: "token.usage.input",
  tokenOutput: "token.usage.output",
  tokenCacheRead: "token.usage.cache_read",
  tokenCacheCreation: "token.usage.cache_creation",
  toolQueuedMs: "tool.queued.duration",
  toolRunMs: "tool.run.duration",
  toolTotalMs: "tool.total.duration",
  toolError: "tool.error.count",
  httpClientDuration: "http.client.duration",
  httpClientRequests: "http.client.request.count",
  httpClientTokens: "http.client.token.usage",
  slowOperation: "operation.slow.duration",
} as const;

/** Wspólny, pusty zbiór etykiet wykorzystywany jako wartość domyślna przy braku etykiet. */
const EMPTY_LABELS: Labels = {};

/**
 * Wyznacza stabilny klucz tekstowy identyfikujący zbiór etykiet, niezależny od kolejności nazw.
 *
 * @param labels Zbiór etykiet do zakodowania.
 * @returns Napis klucza łączący pary nazwa-wartość w porządku rosnącym nazw; pusty napis dla
 *   zbioru bez etykiet.
 */
function labelKey(labels: Labels): string {
  const keys = Object.keys(labels).sort();
  if (keys.length === 0) return "";
  return keys.map((key) => `${key}=${labels[key] ?? ""}`).join("\u0000");
}

/**
 * Miernik gromadzący serie metryk i udostępniający instrumenty liczników, mierników chwilowych i
 * histogramów oraz zrzut i wyzerowanie zgromadzonych punktów.
 */
class Meter {
  readonly #series = new Map<string, Series>();

  /**
   * Zwraca istniejącą serię dla pary nazwa-etykiety albo tworzy nową z wyzerowanymi akumulatorami.
   *
   * @param kind Rodzaj serii: sumaryczna, chwilowa albo histogram.
   * @param name Nazwa metryki.
   * @param labels Zbiór etykiet identyfikujący serię.
   * @param monotonic Cecha monotoniczności istotna dla serii sumarycznej.
   * @returns Istniejąca albo nowo utworzona seria metryki.
   */
  #ensure(kind: Series["kind"], name: string, labels: Labels, monotonic: boolean): Series {
    const id = `${name}\u0000${labelKey(labels)}`;
    const existing = this.#series.get(id);
    if (existing !== undefined) return existing;
    const created: Series = { kind, name, labels, monotonic, value: 0, count: 0, sum: 0, min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY };
    this.#series.set(id, created);
    return created;
  }

  /**
   * Tworzy licznik monotoniczny o zadanej nazwie.
   *
   * @param name Nazwa metryki licznika.
   * @returns Instrument licznika dopisujący wartości do serii sumarycznej monotonicznej.
   */
  counter(name: string): Counter {
    return {
      add: (value, labels = EMPTY_LABELS) => {
        this.#ensure("sum", name, labels, true).value += value;
      },
    };
  }

  /**
   * Tworzy licznik dwukierunkowy o zadanej nazwie.
   *
   * @param name Nazwa metryki licznika.
   * @returns Instrument licznika dopisujący wartości do serii sumarycznej niemonotonicznej.
   */
  upDownCounter(name: string): Counter {
    return {
      add: (value, labels = EMPTY_LABELS) => {
        this.#ensure("sum", name, labels, false).value += value;
      },
    };
  }

  /**
   * Tworzy miernik chwilowy o zadanej nazwie.
   *
   * @param name Nazwa metryki chwilowej.
   * @returns Instrument ustalający bieżącą wartość serii chwilowej.
   */
  gauge(name: string): Gauge {
    return {
      set: (value, labels = EMPTY_LABELS) => {
        this.#ensure("gauge", name, labels, false).value = value;
      },
    };
  }

  /**
   * Tworzy histogram o zadanej nazwie.
   *
   * @param name Nazwa metryki histogramu.
   * @returns Instrument rejestrujący próbki w serii histogramu wraz z aktualizacją wartości skrajnych.
   */
  histogram(name: string): Histogram {
    return {
      record: (value, labels = EMPTY_LABELS) => {
        const series = this.#ensure("histogram", name, labels, false);
        series.count += 1;
        series.sum += value;
        if (value < series.min) series.min = value;
        if (value > series.max) series.max = value;
      },
    };
  }

  /**
   * Tworzy migawkę zagregowanych punktów wszystkich zgromadzonych serii.
   *
   * @returns Lista punktów metryk; dla pustego histogramu wartości skrajne są zerowane.
   */
  collect(): MetricPoint[] {
    const points: MetricPoint[] = [];
    for (const series of this.#series.values()) {
      if (series.kind === "sum") points.push({ kind: "sum", name: series.name, labels: series.labels, value: series.value, monotonic: series.monotonic });
      else if (series.kind === "gauge") points.push({ kind: "gauge", name: series.name, labels: series.labels, value: series.value });
      else {
        const empty = series.count === 0;
        points.push({ kind: "histogram", name: series.name, labels: series.labels, count: series.count, sum: series.sum, min: empty ? 0 : series.min, max: empty ? 0 : series.max });
      }
    }
    return points;
  }

  /** Usuwa wszystkie zgromadzone serie, zerując stan miernika. */
  reset(): void {
    this.#series.clear();
  }

  /** Liczba serii aktualnie gromadzonych przez miernik. */
  get size(): number {
    return this.#series.size;
  }
}

export { Meter, labelKey, METRIC_NAMES, EMPTY_LABELS };
export type { Labels, MetricPoint, SumPoint, GaugePoint, HistogramPoint, Counter, Gauge, Histogram };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
