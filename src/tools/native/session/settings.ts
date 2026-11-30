// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ustawienia Operatora programu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł odczytuje i waliduje konfigurację programu sesji przekazaną
//   w zmiennych środowiskowych o przedrostku określonym stałą PREFIX; dla każdej pozycji
//   konfiguracji ustala wartość obowiązującą, zastępując wartością domyślną każdy wpis
//   niepoprawny, oraz buduje wykaz pozycji konfiguracji z oznaczeniem źródła. Odczyt jest
//   bezstanowy i nie wywołuje efektów ubocznych.
// Zależności: typ EnvSource z rdzenia sektora narzędzi natywnych, stanowiący źródło
//   odczytu zmiennych środowiskowych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../core/index.ts";

/** Przedrostek zmiennych Operatora programu `session`. */
const PREFIX = "DANACO_TOOLS_SESSION_";

const NUMBERS = {
  ACTIVITY_LINES_DEFAULT: 3,
  ACTIVITY_LINES_MAX: 50,
  ATTENTION_SHOWN: 3,
  ATTENTION_WINDOW_S: 1800,
  ITEMS_SHOWN: 8,
  ITEM_TEXT_MAX: 500,
  ITEM_REF_MAX: 200,
  ITEMS_PER_CALL: 50,
  TITLE_MAX: 120,
  SUMMARY_MAX: 600,
  REPORT_MAX_LINES: 40,
  RECENT_SHOWN: 5,
  ACTIVITY_LIMIT_DEFAULT: 50,
  ACTIVITY_LIMIT_MAX: 500,
  STATS_TOOLS_SHOWN: 5,
  ETAG_LEN: 12,
} as const;

const SWITCHES = { STATUS_ENABLED: true, REPORT_ENABLED: true } as const;

const TEXTS = { REPORT_EXPORT_FORMAT: "md", EXPORT_DIR: "", SESSIONS_DIR: "" } as const;

/**
 * Komplet wartości obowiązujących konfiguracji programu sesji: progi liczbowe, przełączniki
 * włączenia narzędzi oraz wartości tekstowe, rozstrzygnięte wobec wartości domyślnych.
 */
type SessionSettings = { -readonly [K in keyof typeof NUMBERS]: number } & { -readonly [K in keyof typeof SWITCHES]: boolean } & {
  -readonly [K in keyof typeof TEXTS]: string;
};

/** Pozycja wykazu konfiguracji: nazwa zmiennej, wartość obowiązująca i jej źródło. */
interface ConfigRow {
  name: string;
  value: string;
  source: "env" | "default";
}

/** Dopuszczalne postacie pliku raportu udostępniane przez polecenie eksportu. */
const EXPORT_FORMATS = ["md", "html", "json"] as const;
/** Pojedyncza dopuszczalna postać pliku raportu z listy EXPORT_FORMATS. */
type ExportFormat = (typeof EXPORT_FORMATS)[number];

function numberOf(raw: string | undefined, fallback: number): number {
  const parsed = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function switchOf(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") return fallback;
  return !["0", "false", "no", "off"].includes(raw.trim().toLowerCase());
}

/** Format eksportu Operatora; zmienna rdzenia `DANACO_TOOLS_CORE_REPORT_EXPORT_FORMAT` jest wartością zapasową zgodną z MCP. */
function exportFormat(env: EnvSource): string {
  const raw = (env[PREFIX + "REPORT_EXPORT_FORMAT"] ?? env["DANACO_TOOLS_CORE_REPORT_EXPORT_FORMAT"] ?? "").trim().toLowerCase();
  return (EXPORT_FORMATS as readonly string[]).includes(raw) ? raw : TEXTS.REPORT_EXPORT_FORMAT;
}

/** Czyta ustawienia Operatora programu `session`; wartość niepoprawna ustępuje domyślnej. */
function sessionSettings(env: EnvSource): SessionSettings {
  const numbers = Object.fromEntries(Object.entries(NUMBERS).map(([key, fallback]) => [key, numberOf(env[PREFIX + key], fallback)]));
  const switches = Object.fromEntries(Object.entries(SWITCHES).map(([key, fallback]) => [key, switchOf(env[PREFIX + key], fallback)]));
  const texts = { REPORT_EXPORT_FORMAT: exportFormat(env), EXPORT_DIR: (env[PREFIX + "EXPORT_DIR"] ?? "").trim(), SESSIONS_DIR: (env[PREFIX + "SESSIONS_DIR"] ?? "").trim() };
  return { ...numbers, ...switches, ...texts } as SessionSettings;
}

/** Wykaz zmiennych programu z wartością obowiązującą i jej źródłem. */
function configRows(env: EnvSource): ConfigRow[] {
  const defaults: [string, string][] = [
    ...Object.entries(SWITCHES).map(([key, value]): [string, string] => [key, value ? "1" : "0"]),
    ...Object.entries(NUMBERS).map(([key, value]): [string, string] => [key, String(value)]),
    ...Object.entries(TEXTS).map(([key, value]): [string, string] => [key, value]),
  ];
  return defaults.map(([key, fallback]) => {
    const raw = env[PREFIX + key];
    const present = raw !== undefined && raw.trim() !== "";
    return { name: PREFIX + key, value: present ? raw.trim() : fallback, source: present ? "env" : "default" };
  });
}

export { PREFIX, EXPORT_FORMATS, sessionSettings, configRows };
export type { SessionSettings, ConfigRow, ExportFormat };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
