// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { mkdirSync, readFileSync, statSync, writeFileSync, existsSync, openSync, readSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { fileDigest } from "./assets.ts";
import { sharedBackends } from "./backends/index.ts";
import type { MediaBackends } from "./backends/types.ts";
import { AREA, SERVICES, readMediaSettings } from "./settings.ts";
import type { MediaSettings } from "./settings.ts";
import { sniff } from "./sniff.ts";
import type { FileType } from "./sniff.ts";

interface InputFile {
  path: string;
  bytes: number;
  type: FileType;
}

/** Interfejs podłączony przez integratora albo `null`, gdy go nie ma. */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch (error) {
    if (error instanceof ToolError && error.code === "service_missing") return null;
    throw error;
  }
}

/** Moduły przetwarzania: podstawione przez integratora albo wspólne dla procesu. */
function backendsOf(context: ToolContext, settings: MediaSettings): MediaBackends {
  return optionalService<MediaBackends>(context, SERVICES.backends) ?? sharedBackends(settings);
}

function settingsOf(context: ToolContext): MediaSettings {
  return readMediaSettings(context.env);
}

function headBytes(path: string, length: number): Uint8Array {
  const buffer = new Uint8Array(length);
  const descriptor = openSync(path, "r");
  try {
    return buffer.subarray(0, readSync(descriptor, buffer, 0, length, 0));
  } finally {
    closeSync(descriptor);
  }
}

/** Sprawdza ścieżkę w strażnicy, istnienie pliku i limit rozmiaru; rozpoznaje typ po treści. */
function inputFile(context: ToolContext, value: unknown, settings: MediaSettings): InputFile {
  const path = context.guard.check("read", value, context.cwd);
  const stat = existsSync(path) ? statSync(path) : null;
  if (stat === null || !stat.isFile()) throw new ToolError("not_found", "Plik " + path + " nie istnieje albo nie jest zwykłym plikiem.");
  if (stat.size === 0) throw new ToolError("empty_file", "Plik " + path + " jest pusty.");
  if (stat.size > settings.maxFileBytes) throw new ToolError("too_large", "Plik " + path + " ma " + stat.size + " B; limit to " + settings.maxFileBytes + " B.", "Limit ustawia Operator zmienną DANACO_TOOLS_MEDIA_MAX_FILE_MB.");
  return { path, bytes: stat.size, type: sniff(headBytes(path, 4096)) };
}

/** Zapisuje plik binarny w obszarze programu w katalogu sesji; zwraca ścieżkę bezwzględną. */
function writeArea(context: ToolContext, relative: string, bytes: Uint8Array): string {
  const target = context.session.path(AREA, relative);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  writeFileSync(target, bytes, { mode: 0o600 });
  return target;
}

function writeAreaText(context: ToolContext, relative: string, text: string): string {
  return context.session.write(join(AREA, relative), text);
}

function readAreaText(context: ToolContext, relative: string): string | null {
  const target = context.session.path(AREA, relative);
  return existsSync(target) ? readFileSync(target, "utf8") : null;
}

function formatSeconds(value: number): string {
  const total = Math.max(0, Math.floor(value));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  return hours > 0 ? hours + ":" + String(minutes).padStart(2, "0") + ":" + rest : minutes + ":" + rest;
}

function decimal(value: number, digits = 1): string {
  return value.toFixed(digits).replace(".", ",");
}

export { backendsOf, decimal, fileDigest, formatSeconds, inputFile, optionalService, readAreaText, settingsOf, writeArea, writeAreaText };
export type { InputFile };
