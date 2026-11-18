// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu web. Odpowiada za grupę zmiennych DANACO_TOOLS_WEB_* z wartościami
// domyślnymi pierwowzoru oraz za złożenie ich w konfigurację pobierania i wyszukiwania.

import { join } from "node:path";
import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { cacheDir } from "../core/cache.ts";

// --- Grupa zmiennych podsystemu ---
/** Domyślna nazwa klienta w nagłówku User-Agent; bez adresów e-mail i danych konta. */
const DEFAULT_USER_AGENT = "Danaco Code CLI";

/** Domyślny adres dostawcy wyszukiwania (HTML DuckDuckGo bez klucza API). */
const DEFAULT_SEARCH_URL = "https://html.duckduckgo.com/html/";

/**
 * Wszystkie zmienne podsystemu web. Każda liczba z pierwowzoru jest tu zmienną z tą samą wartością
 * domyślną; logika narzędzi nie zawiera stałych liczbowych.
 */
const TOOLS_WEB = defineGroup("TOOLS_WEB", {
  FETCH_MAX_BYTES: { kind: "number", fallback: 2097152 },
  FETCH_TIMEOUT_S: { kind: "number", fallback: 30 },
  FETCH_CACHE_TTL_S: { kind: "number", fallback: 900 },
  FETCH_REVALIDATE: { kind: "boolean", fallback: true },
  FETCH_RETRIES: { kind: "number", fallback: 1 },
  FETCH_COMPRESSION: { kind: "boolean", fallback: true },
  FETCH_USER_AGENT: { kind: "string", fallback: DEFAULT_USER_AGENT },
  FETCH_MAX_REDIRECTS: { kind: "number", fallback: 5 },
  FETCH_CACHE_MAX_BYTES: { kind: "number", fallback: 64 * 1024 * 1024 },
  FETCH_CACHE_PRUNE_SHARE: { kind: "number", fallback: 0.8 },
  FETCH_CACHE_DIR: { kind: "optional" },
  OVERFLOW_DIR: { kind: "optional" },
  TLS_CA_FILE: { kind: "optional" },
  FETCH_MAIN_ONLY: { kind: "boolean", fallback: true },
  FETCH_LINKS: { kind: "string", fallback: "inline" },
  FETCH_IMAGES: { kind: "string", fallback: "alt" },
  FETCH_OUTLINE_THRESHOLD: { kind: "number", fallback: 0 },
  FETCH_PAGE_BYTES: { kind: "number", fallback: 9500 },
  FETCH_PAGE_MAX_BYTES: { kind: "number", fallback: 9700 },
  FETCH_PAGE_MARGIN: { kind: "number", fallback: 300 },
  FETCH_PAGE_MIN_BYTES: { kind: "number", fallback: 200 },
  RESULT_MAX_CHARS: { kind: "number", fallback: 10000 },
  FETCH_BATCH: { kind: "boolean", fallback: false },
  FETCH_BATCH_MAX: { kind: "number", fallback: 8 },
  FETCH_BATCH_WORKERS: { kind: "number", fallback: 4 },
  PROGRESS_MIN_BYTES: { kind: "number", fallback: 262144 },
  LOCAL_ALLOWED: { kind: "boolean", fallback: false },
  HOSTS_DENIED: { kind: "string", fallback: "" },
  SEARCH_ENABLED: { kind: "boolean", fallback: true },
  SEARCH_URL: { kind: "string", fallback: DEFAULT_SEARCH_URL },
  SEARCH_DEFAULT_LIMIT: { kind: "number", fallback: 8 },
  SEARCH_MAX_LIMIT: { kind: "number", fallback: 10 },
  SEARCH_MAX_QUERY: { kind: "number", fallback: 500 },
  SEARCH_MAX_SNIPPET: { kind: "number", fallback: 400 },
  SEARCH_FIRST_HITS: { kind: "number", fallback: 3 },
  URL_MAX_LENGTH: { kind: "number", fallback: 8192 },
  HEADER_VALUE_MAX: { kind: "number", fallback: 1024 },
  RETRY_BASE_S: { kind: "number", fallback: 0.5 },
  RETRY_MAX_PAUSE_S: { kind: "number", fallback: 2 },
  RETRY_AFTER_MAX_S: { kind: "number", fallback: 5 },
  READ_CHUNK_BYTES: { kind: "number", fallback: 65536 },
  TABLE_CELL_MAX: { kind: "number", fallback: 200 },
  TABLE_HEADING_MAX: { kind: "number", fallback: 80 },
  TABLE_COLSPAN_MAX: { kind: "number", fallback: 100 },
  HTML_MAX_DEPTH: { kind: "number", fallback: 120 },
  HTML_MAX_NODES: { kind: "number", fallback: 150000 },
  HTML_CLOSE_LOOKBACK: { kind: "number", fallback: 30 },
  MAIN_BOILER_SHARE: { kind: "number", fallback: 0.5 },
  MAIN_DOMINANT_SHARE: { kind: "number", fallback: 0.7 },
  MAIN_LINK_WEIGHT: { kind: "number", fallback: 2 },
  CHARSET_SNIFF_BYTES: { kind: "number", fallback: 4096 },
  CLASSIFY_SNIFF_BYTES: { kind: "number", fallback: 2048 },
  OUTLINE_FIRST_MIN_CHARS: { kind: "number", fallback: 40 },
  SECTION_HINT_HEADINGS: { kind: "number", fallback: 8 },
  SECTION_HINT_CHARS: { kind: "number", fallback: 40 },
  MATCH_MAX_CHARS: { kind: "number", fallback: 50000 },
  FIND_MAX_LENGTH: { kind: "number", fallback: 300 },
  JSON_PRETTY_MAX: { kind: "number", fallback: 1500 },
  MAIN_MIN_CHARS: { kind: "number", fallback: 80 },
  ARTICLE_MIN_CHARS: { kind: "number", fallback: 200 },
  META_ALTERNATES_MAX: { kind: "number", fallback: 10 },
  META_ALTERNATES_SHOWN: { kind: "number", fallback: 5 },
  OUTLINE_HEADINGS_MAX: { kind: "number", fallback: 40 },
  OUTLINE_START_CHARS: { kind: "number", fallback: 300 },
  ETAG_LENGTH: { kind: "number", fallback: 12 },
  PREVIEW_ENABLED: { kind: "boolean", fallback: true },
  PREVIEW_MAX_BYTES: { kind: "number", fallback: 8 * 1024 * 1024 },
  PREVIEW_KEEP: { kind: "number", fallback: 20 },
});

/** Wartości wszystkich zmiennych grupy odczytane ze środowiska. */
type WebSettings = ReturnType<typeof readWebSettings>;

/** Czyta grupę `TOOLS_WEB` z przekazanego środowiska. */
function readWebSettings(env: EnvSource) {
  return readGroup(TOOLS_WEB, env);
}

// --- Konfiguracja transportu HTTP wyprowadzona z ustawień ---
/**
 * Konfiguracja pobierania używana przez transport HTTP i pamięć podręczną. Pusty `cacheDir`
 * wyłącza pamięć podręczną; `hostsDenied` to lista znormalizowana (małe litery, bez pustych);
 * `tlsCaFile` wskazuje dodatkowy certyfikat CA (pusty: tylko magazyn systemowy).
 */
interface FetchConfig {
  maxBytes: number;
  timeoutS: number;
  cacheTtlS: number;
  allowLocal: boolean;
  hostsDenied: string[];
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
  readChunkBytes: number;
  tlsCaFile: string;
}

/**
 * Rozbija listę odrzucanych hostów z napisu rozdzielonego przecinkami albo białymi znakami
 * (albo z listy) na pozycje małymi literami bez pustych wpisów.
 */
function parseDenied(raw: string | string[]): string[] {
  const items = typeof raw === "string" ? raw.split(/[,\s]+/) : raw;
  return items.map((item) => String(item).trim().toLowerCase()).filter((item) => item.length > 0);
}

/** Domyślny katalog pamięci podręcznej: podkatalog `web` katalogu cache rdzenia narzędzi. */
function defaultCacheDir(env: EnvSource): string {
  return join(cacheDir(env), "web");
}

/** Nazwa katalogu nadwyżki wyniku wspólnego dla narzędzi (jak w pierwowzorze). */
const OVERFLOW_DIR_NAME = "danaco-tools-results";

/**
 * Katalog nadwyżki wyniku: `OVERFLOW_DIR`, a bez niej `$TMPDIR/danaco-tools-results` albo
 * `$HOME/.cache/danaco-tools-results`, gdy `TMPDIR` jest pusta.
 */
function overflowDir(settings: WebSettings, env: EnvSource): string {
  return settings.OVERFLOW_DIR ?? join(env["TMPDIR"] || join(env["HOME"] ?? "", ".cache"), OVERFLOW_DIR_NAME);
}

/** Składa konfigurację transportu z ustawień grupy; nadpisania służą testom i opcjom wywołania. */
function fetchConfig(settings: WebSettings, env: EnvSource, overrides: Partial<FetchConfig> = {}): FetchConfig {
  return {
    maxBytes: settings.FETCH_MAX_BYTES,
    timeoutS: settings.FETCH_TIMEOUT_S,
    cacheTtlS: settings.FETCH_CACHE_TTL_S,
    allowLocal: settings.LOCAL_ALLOWED,
    hostsDenied: parseDenied(settings.HOSTS_DENIED),
    revalidate: settings.FETCH_REVALIDATE,
    retries: settings.FETCH_RETRIES,
    compression: settings.FETCH_COMPRESSION,
    userAgent: settings.FETCH_USER_AGENT,
    maxRedirects: settings.FETCH_MAX_REDIRECTS,
    cacheDir: settings.FETCH_CACHE_DIR ?? defaultCacheDir(env),
    cacheMaxBytes: settings.FETCH_CACHE_MAX_BYTES,
    cachePruneShare: settings.FETCH_CACHE_PRUNE_SHARE,
    urlMaxLength: settings.URL_MAX_LENGTH,
    headerValueMax: settings.HEADER_VALUE_MAX,
    retryBaseS: settings.RETRY_BASE_S,
    retryMaxPauseS: settings.RETRY_MAX_PAUSE_S,
    retryAfterMaxS: settings.RETRY_AFTER_MAX_S,
    readChunkBytes: settings.READ_CHUNK_BYTES,
    tlsCaFile: settings.TLS_CA_FILE ?? "",
    ...overrides,
  };
}

export { TOOLS_WEB, OVERFLOW_DIR_NAME, DEFAULT_USER_AGENT, DEFAULT_SEARCH_URL, readWebSettings, parseDenied, fetchConfig, overflowDir };
export type { WebSettings, FetchConfig };
