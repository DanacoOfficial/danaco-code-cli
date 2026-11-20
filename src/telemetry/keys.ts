// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: telemetry/keys (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł rozstrzyga pełną konfigurację telemetrii na podstawie zmiennych
//   środowiskowych z grupy o przedrostku DANACO_TELEMETRY_ oraz zmiennej nadrzędnej
//   DANACO_CODE_CLI_TELEMETRY. Telemetria jest domyślnie wyłączona, a wartości enumeracyjne są
//   walidowane; wartość niepoprawna jest zastępowana wartością domyślną, co zapewnia przewidywalny
//   wynik niezależnie od środowiska uruchomienia.
// Zależności: funkcje odczytu zmiennych środowiskowych z modułu konfiguracji oraz zbiór i typ
//   poziomów dziennika z warstwy SDK.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { envBoolean, envList, envNumber, envOptional, envString } from "../config/env.ts";
import type { EnvSource } from "../config/env.ts";
import { LOG_LEVELS } from "../sdk/log.ts";
import type { LogLevel } from "../sdk/log.ts";

/** Dopuszczalny format zapisu rekordów dziennika: struktura JSON albo tekst czytelny dla człowieka. */
type LogFormat = "json" | "text";

/** Nazwa rozpoznawanego eksportera telemetrii. */
type ExporterName = "jsonl" | "console" | "noop";

/**
 * Pełna, rozstrzygnięta konfiguracja telemetrii.
 *
 * Pole `enabled` informuje, czy telemetria jest aktywna. Pola `logLevel` i `logFormat` określają
 * próg wagi oraz format dziennika. Pole `exporters` zawiera listę wybranych eksporterów, a
 * `exportDir` katalog zapisu eksportu plikowego. Pola `tracesEnabled`, `metricsEnabled` oraz
 * `logsEnabled` włączają poszczególne sygnały. Pole `sampleRatio` ustala współczynnik próbkowania
 * spanów, a `metricsFlushMs` okres cyklicznego zrzutu metryk. Pola `serviceName` i `serviceVersion`
 * identyfikują usługę w zasobie telemetrii, a `resourceAttrs` zawiera dodatkowe atrybuty zasobu.
 * Pole `maskSecrets` włącza maskowanie wartości atrybutów o nazwach sekretnych. Pola `maxQueue`
 * oraz `schemaVersion` określają pojemność kolejki spanów i wersję schematu kodowania.
 */
interface TelemetryConfig {
  readonly enabled: boolean;
  readonly logLevel: LogLevel;
  readonly logFormat: LogFormat;
  readonly exporters: readonly ExporterName[];
  readonly exportDir: string;
  readonly tracesEnabled: boolean;
  readonly metricsEnabled: boolean;
  readonly logsEnabled: boolean;
  readonly sampleRatio: number;
  readonly metricsFlushMs: number;
  readonly serviceName: string;
  readonly serviceVersion: string;
  readonly resourceAttrs: Readonly<Record<string, string>>;
  readonly maskSecrets: boolean;
  readonly maxQueue: number;
  readonly schemaVersion: number;
}

/** Nazwa zmiennej nadrzędnej włączającej telemetrię, nadpisującej odczyt szczegółowej zmiennej ENABLED. */
const HEAD_VARIABLE = "DANACO_CODE_CLI_TELEMETRY";

/** Przedrostek wspólny dla szczegółowych zmiennych konfiguracji telemetrii. */
const PREFIX = "DANACO_TELEMETRY_";

/** Zbiór rozpoznawanych nazw eksporterów; nazwa spoza zbioru jest pomijana podczas rozstrzygania. */
const KNOWN_EXPORTERS: ReadonlySet<ExporterName> = new Set(["jsonl", "console", "noop"]);

/** Zbiór rozpoznawanych formatów dziennika wykorzystywany przy walidacji wartości wejściowej. */
const KNOWN_FORMATS: ReadonlySet<LogFormat> = new Set(["json", "text"]);

/** Wartości domyślne stosowane, gdy odpowiadająca zmienna środowiskowa jest nieobecna lub niepoprawna. */
const DEFAULTS = {
  logLevel: "warn" as LogLevel,
  logFormat: "json" as LogFormat,
  sampleRatio: 1,
  metricsFlushMs: 60000,
  serviceName: "danaco-code",
  maxQueue: 2048,
  schemaVersion: 1,
} as const;

/**
 * Rozstrzyga poziom dziennika na podstawie zmiennej LOG_LEVEL.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Rozpoznany poziom dziennika albo wartość domyślna, gdy zmienna jest nieobecna lub nieznana.
 */
function resolveLogLevel(env: EnvSource): LogLevel {
  const value = envOptional(env, `${PREFIX}LOG_LEVEL`)?.toLowerCase().trim();
  return value !== undefined && Object.hasOwn(LOG_LEVELS, value) ? (value as LogLevel) : DEFAULTS.logLevel;
}

/**
 * Rozstrzyga format dziennika na podstawie zmiennej LOG_FORMAT.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Rozpoznany format dziennika albo wartość domyślna, gdy zmienna jest nieobecna lub nieznana.
 */
function resolveLogFormat(env: EnvSource): LogFormat {
  const value = envOptional(env, `${PREFIX}LOG_FORMAT`)?.toLowerCase().trim();
  return value !== undefined && KNOWN_FORMATS.has(value as LogFormat) ? (value as LogFormat) : DEFAULTS.logFormat;
}

/**
 * Rozstrzyga listę aktywnych eksporterów na podstawie zmiennej EXPORTERS.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Lista rozpoznanych nazw eksporterów bez powtórzeń; nazwy nieznane są pomijane.
 */
function resolveExporters(env: EnvSource): ExporterName[] {
  const seen = new Set<ExporterName>();
  for (const raw of envList(env, `${PREFIX}EXPORTERS`, [])) {
    const name = raw.toLowerCase();
    if (KNOWN_EXPORTERS.has(name as ExporterName)) seen.add(name as ExporterName);
  }
  return [...seen];
}

/**
 * Rozstrzyga dodatkowe atrybuty zasobu podane jako pary `klucz=wartość` w zmiennej RESOURCE_ATTRS.
 * Pary pozbawione znaku równości lub pustego klucza są pomijane.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Mapa atrybutów zasobu odwzorowująca klucz na wartość tekstową.
 */
function resolveResourceAttrs(env: EnvSource): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const raw of envList(env, `${PREFIX}RESOURCE_ATTRS`, [])) {
    const index = raw.indexOf("=");
    if (index <= 0) continue;
    const key = raw.slice(0, index).trim();
    if (key.length > 0) attrs[key] = raw.slice(index + 1).trim();
  }
  return attrs;
}

/**
 * Ogranicza współczynnik próbkowania do przedziału domkniętego od zera do jedności.
 *
 * @param value Wartość wejściowa współczynnika próbkowania.
 * @returns Wartość z przedziału od zera do jedności; dla wartości nieskończonej wartość domyślna.
 */
function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return DEFAULTS.sampleRatio;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Zwraca wartość nieujemną albo wartość zastępczą dla danych niepoprawnych.
 *
 * @param value Wartość wejściowa podlegająca kontroli.
 * @param fallback Wartość zwracana, gdy wejście jest ujemne lub nieskończone.
 * @returns Wartość wejściowa, gdy jest skończona i nieujemna, w przeciwnym razie wartość zastępcza.
 */
function nonNegative(value: number, fallback: number): number {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Rozstrzyga, czy telemetria jest włączona. Obecność zmiennej nadrzędnej ma pierwszeństwo przed
 * szczegółową zmienną ENABLED.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Wartość prawdziwa, gdy telemetria jest włączona, w przeciwnym razie fałsz.
 */
function resolveEnabled(env: EnvSource): boolean {
  const head = envOptional(env, HEAD_VARIABLE);
  if (head !== undefined) return envBoolean(env, HEAD_VARIABLE, false);
  return envBoolean(env, `${PREFIX}ENABLED`, false);
}

/**
 * Rozstrzyga pełną konfigurację telemetrii na podstawie źródła zmiennych środowiskowych.
 *
 * @param env Źródło zmiennych środowiskowych; domyślnie zmienne procesu.
 * @returns Niemodyfikowalna konfiguracja telemetrii z wartościami zwalidowanymi i domyślnymi.
 */
function resolveTelemetryConfig(env: EnvSource = process.env): TelemetryConfig {
  return {
    enabled: resolveEnabled(env),
    logLevel: resolveLogLevel(env),
    logFormat: resolveLogFormat(env),
    exporters: resolveExporters(env),
    exportDir: envString(env, `${PREFIX}EXPORT_DIR`, ""),
    tracesEnabled: envBoolean(env, `${PREFIX}TRACES_ENABLED`, false),
    metricsEnabled: envBoolean(env, `${PREFIX}METRICS_ENABLED`, false),
    logsEnabled: envBoolean(env, `${PREFIX}LOGS_ENABLED`, false),
    sampleRatio: clampRatio(envNumber(env, `${PREFIX}SAMPLE_RATIO`, DEFAULTS.sampleRatio)),
    metricsFlushMs: nonNegative(envNumber(env, `${PREFIX}METRICS_FLUSH_MS`, DEFAULTS.metricsFlushMs), DEFAULTS.metricsFlushMs),
    serviceName: envString(env, `${PREFIX}SERVICE_NAME`, DEFAULTS.serviceName),
    serviceVersion: envString(env, `${PREFIX}SERVICE_VERSION`, ""),
    resourceAttrs: resolveResourceAttrs(env),
    maskSecrets: envBoolean(env, `${PREFIX}MASK_SECRETS`, true),
    maxQueue: Math.trunc(nonNegative(envNumber(env, `${PREFIX}MAX_QUEUE`, DEFAULTS.maxQueue), DEFAULTS.maxQueue)),
    schemaVersion: Math.trunc(nonNegative(envNumber(env, `${PREFIX}SCHEMA_VERSION`, DEFAULTS.schemaVersion), DEFAULTS.schemaVersion)),
  };
}

export { resolveTelemetryConfig, KNOWN_EXPORTERS, HEAD_VARIABLE, PREFIX, DEFAULTS };
export type { TelemetryConfig, LogFormat, ExporterName };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
