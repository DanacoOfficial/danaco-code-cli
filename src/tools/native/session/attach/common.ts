// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../../core/index.ts";
import type { EnvSource, ToolContext } from "../../core/index.ts";

/** Obszar w katalogu sesji; limity ustawia wyłącznie Operator. */
const TOOL = "SessionAttach";
const AREA = "session/attach";
const ENV_PREFIX = "DANACO_TOOLS_SESSION_ATTACH_";
const MEBIBYTE = 1024 * 1024;

interface AttachLimits {
  maxBytes: number;
  maxFiles: number;
  maxTotalBytes: number;
  maxBatch: number;
}

function settingNumber(env: EnvSource, name: string, fallback: number): number {
  const raw = (env[ENV_PREFIX + name] ?? "").trim();
  if (raw === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 ? value : fallback;
}

function readLimits(env: EnvSource): AttachLimits {
  return {
    maxBytes: settingNumber(env, "MAX_BYTES", 64 * MEBIBYTE),
    maxFiles: settingNumber(env, "MAX_FILES", 200),
    maxTotalBytes: settingNumber(env, "MAX_TOTAL_BYTES", 1024 * MEBIBYTE),
    maxBatch: settingNumber(env, "MAX_BATCH", 50),
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return String(bytes) + " B";
  if (bytes < MEBIBYTE) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 * MEBIBYTE) return (bytes / MEBIBYTE).toFixed(1) + " MB";
  return (bytes / (1024 * MEBIBYTE)).toFixed(2) + " GB";
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Pobiera opcjonalny interfejs innego programu; brak podłączenia daje `null`. */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return null;
    throw failure;
  }
}

/** Nazwa pliku bezpieczna do zapisu: bez katalogów, znaków sterujących i kropki wiodącej. */
function safeName(raw: string): string {
  const last = raw.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = [...last].filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join("").trim().replace(/^\.+/, "");
  return cleaned === "" ? "plik" : cleaned.slice(0, 200);
}

export { TOOL, AREA, ENV_PREFIX, MEBIBYTE, readLimits, formatBytes, strings, optionalService, safeName };
export type { AttachLimits };
