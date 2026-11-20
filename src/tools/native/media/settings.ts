// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { join } from "node:path";
import type { EnvSource } from "../core/index.ts";

const AREA = "media";
const PREFIX = "DANACO_TOOLS_MEDIA_";

/** Nazwy interfejsów podłączanych przez integratora (`context.service`). */
const SERVICES = {
  backends: "media_backends",
  model: "media_model",
  client: "media_voice_client",
  agent: "media_voice_agent",
} as const;

interface MediaSettings {
  assetsDir: string;
  /** `full` sprawdza rozmiar i skrót SHA-256 zasobu, `size` wyłącznie rozmiar. */
  assetsVerify: "full" | "size";
  threads: number;
  ocrLanguages: string[];
  ocrMaxPages: number;
  /** Największa liczba pikseli obrazu przekazywanego do rozpoznawania; większy obraz jest pomniejszany. */
  ocrMaxPixels: number;
  /** Limit czasu rozpoznawania jednej strony albo obrazu w milisekundach. */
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

function integer(env: EnvSource, name: string, fallback: number, minimum: number, maximum: number): number {
  const raw = (env[PREFIX + name] ?? "").trim();
  const value = Number(raw);
  if (raw === "" || !Number.isInteger(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, value));
}

function words(env: EnvSource, name: string, fallback: string[]): string[] {
  const found = (env[PREFIX + name] ?? "").split(",").map((word) => word.trim()).filter((word) => /^[a-z_]{2,12}$/.test(word));
  return found.length > 0 ? found : fallback;
}

function readMediaSettings(env: EnvSource): MediaSettings {
  const assets = (env[PREFIX + "ASSETS_DIR"] ?? "").trim();
  return {
    assetsDir: assets !== "" ? assets : join(import.meta.dir, "assets", "store"),
    assetsVerify: (env[PREFIX + "ASSETS_VERIFY"] ?? "").trim() === "size" ? "size" : "full",
    threads: integer(env, "THREADS", 4, 1, 64),
    ocrLanguages: words(env, "OCR_LANGUAGES", ["pol", "eng"]),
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
