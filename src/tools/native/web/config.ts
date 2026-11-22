// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/config (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje ustawienia Operatora programu web (zmienne środowiskowe
//   z przedrostkiem `DANACO_TOOLS_WEB_`) wraz z wartościami domyślnymi, odczytuje je ze
//   środowiska oraz składa z nich konfigurację pobierania używaną przez transport HTTP i
//   pamięć podręczną.
// Zależności: typ `EnvSource` z sektora współdzielonego narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../core/index.ts";

/** Przedrostek zmiennych programu. */
const PREFIX = "DANACO_TOOLS_WEB_";

/** Domyślna nazwa klienta w nagłówku User-Agent; bez adresów e-mail i danych konta. */
const DEFAULT_USER_AGENT = "Danaco Code CLI";

/** Domyślny adres dostawcy wyszukiwania (HTML DuckDuckGo bez klucza API). */
const DEFAULT_SEARCH_URL = "https://html.duckduckgo.com/html/";

/** Wartości domyślne ustawień; typ wartości wyznacza sposób odczytu zmiennej. */
const WEB_DEFAULTS = {
  FETCH_MAX_BYTES: 2097152,
  FETCH_TIMEOUT_S: 30,
  FETCH_CACHE_TTL_S: 900,
  FETCH_REVALIDATE: true,
  FETCH_RETRIES: 1,
  FETCH_COMPRESSION: true,
  FETCH_USER_AGENT: DEFAULT_USER_AGENT,
  FETCH_MAX_REDIRECTS: 5,
  FETCH_CACHE_MAX_BYTES: 64 * 1024 * 1024,
  FETCH_CACHE_PRUNE_SHARE: 0.8,
  TLS_CA_FILE: "",
  FETCH_MAIN_ONLY: true,
  FETCH_LINKS: "inline",
  FETCH_IMAGES: "alt",
  FETCH_BATCH_MAX: 10,
  FETCH_BATCH_WORKERS: 4,
  FETCH_SHARE_MIN_CHARS: 200,
  QUERY_LIMIT: 5,
  PROGRESS_MIN_BYTES: 262144,
  LOCAL_ALLOWED: false,
  HOSTS_DENIED: "",
  BLOCKED_HOSTS: "",
  ALLOWED_HOSTS: "",
  SEARCH_ENABLED: true,
  SEARCH_URL: DEFAULT_SEARCH_URL,
  SEARCH_DEFAULT_LIMIT: 8,
  SEARCH_MAX_LIMIT: 10,
  SEARCH_MAX_QUERY: 500,
  SEARCH_MAX_SNIPPET: 160,
  SEARCH_QUERIES_MAX: 5,
  SEARCH_FETCH_TOP_MAX: 5,
  SEARCH_CACHE_TTL_S: 900,
  URL_MAX_LENGTH: 8192,
  HEADER_VALUE_MAX: 1024,
  RETRY_BASE_S: 0.5,
  RETRY_MAX_PAUSE_S: 2,
  RETRY_AFTER_MAX_S: 5,
  TABLE_CELL_MAX: 200,
  TABLE_HEADING_MAX: 80,
  TABLE_COLSPAN_MAX: 100,
  HTML_MAX_DEPTH: 120,
  HTML_MAX_NODES: 150000,
  HTML_CLOSE_LOOKBACK: 30,
  MAIN_BOILER_SHARE: 0.5,
  MAIN_DOMINANT_SHARE: 0.7,
  MAIN_LINK_WEIGHT: 2,
  CHARSET_SNIFF_BYTES: 4096,
  CLASSIFY_SNIFF_BYTES: 2048,
  OUTLINE_FIRST_MIN_CHARS: 40,
  SECTION_HINT_HEADINGS: 8,
  SECTION_HINT_CHARS: 40,
  MATCH_MAX_CHARS: 50000,
  FIND_MAX_LENGTH: 300,
  JSON_PRETTY_MAX: 1500,
  MAIN_MIN_CHARS: 80,
  ARTICLE_MIN_CHARS: 200,
  META_ALTERNATES_MAX: 10,
  META_ALTERNATES_SHOWN: 5,
  OUTLINE_HEADINGS_MAX: 30,
  OUTLINE_START_CHARS: 240,
  ETAG_LENGTH: 12,
};

/** Wartości wszystkich ustawień programu odczytane ze środowiska. */
type WebSettings = { -readonly [K in keyof typeof WEB_DEFAULTS]: (typeof WEB_DEFAULTS)[K] };

/** Nazwy zastępcze Operatora: krótsza zmienna ma pierwszeństwo przed nazwą zgodną z MCP. */
const ALIASES: Partial<Record<keyof WebSettings, string>> = { FETCH_MAX_BYTES: "MAX_RESPONSE_BYTES", FETCH_TIMEOUT_S: "TIMEOUT_S" };

function readValue(raw: string | undefined, fallback: string | number | boolean): string | number | boolean {
  if (raw === undefined || raw.trim() === "") return fallback;
  const text = raw.trim();
  if (typeof fallback === "boolean") return /^(1|true|yes|on|tak)$/i.test(text) ? true : /^(0|false|no|off|nie)$/i.test(text) ? false : fallback;
  if (typeof fallback === "number") {
    const value = Number(text);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  }
  return text;
}

/** Czyta ustawienia programu; wartość pusta albo błędna daje wartość domyślną. */
function readWebSettings(env: EnvSource): WebSettings {
  const settings: Record<string, string | number | boolean> = {};
  for (const [name, fallback] of Object.entries(WEB_DEFAULTS)) {
    const alias = ALIASES[name as keyof WebSettings];
    const raw = (alias === undefined ? undefined : env[PREFIX + alias]) ?? env[PREFIX + name];
    settings[name] = readValue(raw, fallback);
  }
  return settings as WebSettings;
}

/**
 * Konfiguracja pobierania używana przez transport HTTP i pamięć podręczną. Pusty `cacheDir`
 * wyłącza pamięć podręczną; listy hostów są znormalizowane (małe litery, bez pustych wpisów).
 */
interface FetchConfig {
  maxBytes: number;
  timeoutS: number;
  cacheTtlS: number;
  allowLocal: boolean;
  hostsDenied: string[];
  hostsAllowed: string[];
  revalidate: boolean;
  retries: number;
  compression: boolean;
  userAgent: string;
  maxRedirects: number;
  cacheDir: string;
  cacheMaxBytes: number;
  cachePruneShare: number;
  urlMaxLength: number;
  headerValueMax: number;
  retryBaseS: number;
  retryMaxPauseS: number;
  retryAfterMaxS: number;
  tlsCaFile: string;
}

/** Rozbija listę hostów rozdzieloną przecinkami albo białymi znakami na wpisy małymi literami. */
function parseHosts(raw: string | string[]): string[] {
  const items = typeof raw === "string" ? raw.split(/[,\s]+/) : raw;
  return items.map((item) => String(item).trim().toLowerCase()).filter((item) => item.length > 0);
}

/**
 * Składa pełną konfigurację pobierania z ustawień narzędzi sieciowych.
 *
 * @param settings Ustawienia narzędzi sieciowych.
 * @param cacheDir Katalog pamięci podręcznej pobranych stron.
 * @param overrides Wartości zastępujące te, które wynikają z ustawień.
 * @returns Konfiguracja pobierania.
 */
function fetchConfig(settings: WebSettings, cacheDir: string, overrides: Partial<FetchConfig> = {}): FetchConfig {
  return {
    maxBytes: settings.FETCH_MAX_BYTES,
    timeoutS: settings.FETCH_TIMEOUT_S,
    cacheTtlS: settings.FETCH_CACHE_TTL_S,
    allowLocal: settings.LOCAL_ALLOWED,
    hostsDenied: [...parseHosts(settings.HOSTS_DENIED), ...parseHosts(settings.BLOCKED_HOSTS)],
    hostsAllowed: parseHosts(settings.ALLOWED_HOSTS),
    revalidate: settings.FETCH_REVALIDATE,
    retries: settings.FETCH_RETRIES,
    compression: settings.FETCH_COMPRESSION,
    userAgent: settings.FETCH_USER_AGENT,
    maxRedirects: settings.FETCH_MAX_REDIRECTS,
    cacheDir,
    cacheMaxBytes: settings.FETCH_CACHE_MAX_BYTES,
    cachePruneShare: settings.FETCH_CACHE_PRUNE_SHARE,
    urlMaxLength: settings.URL_MAX_LENGTH,
    headerValueMax: settings.HEADER_VALUE_MAX,
    retryBaseS: settings.RETRY_BASE_S,
    retryMaxPauseS: settings.RETRY_MAX_PAUSE_S,
    retryAfterMaxS: settings.RETRY_AFTER_MAX_S,
    tlsCaFile: settings.TLS_CA_FILE,
    ...overrides,
  };
}

export { PREFIX, WEB_DEFAULTS, DEFAULT_USER_AGENT, DEFAULT_SEARCH_URL, readWebSettings, parseHosts, fetchConfig };
export type { WebSettings, FetchConfig };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
