// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: settings (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł odczytuje i normalizuje konfigurację narzędzi mediów ze zmiennych
//   środowiskowych o wspólnym przedrostku, stosując wartości domyślne oraz granice zakresu; definiuje
//   także nazwę obszaru roboczego oraz nazwy interfejsów podłączanych przez integratora.
// Zależności: typ `EnvSource` z sektora rdzenia oraz funkcja `join` z modułu `node:path`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { join } from "node:path";
import { mediaDataDirectory } from "../../../components/paths.ts";
import type { EnvSource } from "../core/index.ts";

/** Nazwa obszaru roboczego sesji, w którym narzędzia mediów przechowują pliki i wyniki. */
const AREA = "media";
/** Stała określa wspólny przedrostek nazw zmiennych środowiskowych konfigurujących narzędzia mediów. */
const PREFIX = "DANACO_TOOLS_MEDIA_";

/** Stała zawiera nazwy interfejsów podłączanych przez integratora (`context.service`). */
const SERVICES = {
  backends: "media_backends",
  model: "media_model",
  client: "media_voice_client",
  agent: "media_voice_agent",
} as const;

/**
 * Interfejs opisuje znormalizowaną konfigurację narzędzi mediów. Poszczególne pola określają katalog i sposób
 * weryfikacji zasobów, liczbę wątków, parametry rozpoznawania tekstu, limity rozmiaru i czasu
 * przetwarzania plików, parametry przetwarzania dźwięku i obrazu wideo oraz parametry syntezy
 * i interakcji głosowej.
 */
interface MediaSettings {
  assetsDir: string;
  /** `full` sprawdza rozmiar i skrót SHA-256 zasobu, `size` wyłącznie rozmiar. */
  assetsVerify: "full" | "size";
  threads: number;
  ocrLanguages: string[];
  ocrMaxPages: number;
  /** Największa liczba pikseli obrazu przekazywanego do rozpoznawania; większy obraz jest pomniejszany. */
  ocrMaxPixels: number;
  /** Pole określa limit czasu rozpoznawania jednej strony albo obrazu w milisekundach. */
  ocrPageTimeoutMs: number;
  pdfDpi: number;
  maxFileBytes: number;
  audioMaxSeconds: number;
  audioChunkSeconds: number;
  videoMaxFrames: number;
  voice: string;
  voiceMaxChars: number;
  talkSilenceMs: number;
  talkIdleMs: number;
  talkMaxUtteranceMs: number;
  partialMs: number;
  cache: boolean;
}

/**
 * Odczytuje wartość całkowitą ze zmiennej środowiskowej i ogranicza ją do zadanego zakresu.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param name Nazwa zmiennej bez wspólnego przedrostka.
 * @param fallback Wartość domyślna stosowana, gdy zmienna jest pusta albo nie jest liczbą całkowitą.
 * @param minimum Dolna granica dopuszczalnego zakresu.
 * @param maximum Górna granica dopuszczalnego zakresu.
 * @returns Wartość całkowita ograniczona do przedziału między dolną a górną granicą.
 */
function integer(env: EnvSource, name: string, fallback: number, minimum: number, maximum: number): number {
  const raw = (env[PREFIX + name] ?? "").trim();
  const value = Number(raw);
  if (raw === "" || !Number.isInteger(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, value));
}

/**
 * Odczytuje listę słów ze zmiennej środowiskowej rozdzielonej przecinkami, zachowując wyłącznie
 * wpisy zgodne z dozwolonym wzorcem znaków.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param name Nazwa zmiennej bez wspólnego przedrostka.
 * @param fallback Lista domyślna stosowana, gdy zmienna nie zawiera żadnego poprawnego wpisu.
 * @returns Lista poprawnych słów albo lista domyślna.
 */
function words(env: EnvSource, name: string, fallback: string[]): string[] {
  const found = (env[PREFIX + name] ?? "").split(",").map((word) => word.trim()).filter((word) => /^[a-z_]{2,12}$/.test(word));
  return found.length > 0 ? found : fallback;
}

/**
 * Buduje kompletną konfigurację narzędzi mediów na podstawie zmiennych środowiskowych, stosując
 * wartości domyślne oraz granice zakresu dla brakujących albo niepoprawnych wartości.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Znormalizowana konfiguracja narzędzi mediów.
 */
function readMediaSettings(env: EnvSource): MediaSettings {
  const assets = (env[PREFIX + "ASSETS_DIR"] ?? "").trim();
  return {
    assetsDir: assets !== "" ? assets : mediaDataDirectory(join(import.meta.dir, "assets", "store")),
    assetsVerify: (env[PREFIX + "ASSETS_VERIFY"] ?? "").trim() === "size" ? "size" : "full",
    threads: integer(env, "THREADS", 4, 1, 64),
    ocrLanguages: words(env, "OCR_LANGUAGES", ["pol", "eng", "deu", "fra", "ukr", "rus"]),
    ocrMaxPages: integer(env, "OCR_MAX_PAGES", 50, 1, 5000),
    ocrMaxPixels: integer(env, "OCR_MAX_MEGAPIXELS", 12, 1, 100) * 1_000_000,
    ocrPageTimeoutMs: integer(env, "OCR_PAGE_TIMEOUT_S", 120, 1, 3600) * 1000,
    pdfDpi: integer(env, "PDF_DPI", 200, 72, 600),
    maxFileBytes: integer(env, "MAX_FILE_MB", 2048, 1, 65_536) * 1024 * 1024,
    audioMaxSeconds: integer(env, "AUDIO_MAX_S", 14_400, 1, 86_400),
    audioChunkSeconds: integer(env, "AUDIO_CHUNK_S", 28, 5, 120),
    videoMaxFrames: integer(env, "VIDEO_MAX_FRAMES", 60, 1, 2000),
    voice: (env[PREFIX + "VOICE"] ?? "").trim() || "gosia",
    voiceMaxChars: integer(env, "VOICE_MAX_CHARS", 20_000, 1, 1_000_000),
    talkSilenceMs: integer(env, "TALK_SILENCE_MS", 800, 100, 10_000),
    talkIdleMs: integer(env, "TALK_IDLE_S", 300, 1, 86_400) * 1000,
    talkMaxUtteranceMs: integer(env, "TALK_MAX_UTTERANCE_S", 60, 1, 600) * 1000,
    partialMs: integer(env, "PARTIAL_MS", 2000, 200, 60_000),
    cache: (env[PREFIX + "CACHE"] ?? "").trim() !== "0",
  };
}

export { AREA, PREFIX, SERVICES, readMediaSettings };
export type { MediaSettings };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
