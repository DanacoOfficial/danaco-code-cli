// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Dziennik rozmowy w katalogu sesji. Plik dziennika jest wiązany dowiązaniem twardym, aby katalog
// sesji zawsze pokazywał bieżący stan i przetrwał czyszczenie katalogu źródłowego; gdy dowiązanie
// jest niemożliwe (inny system plików, brak uprawnień), dopisywany jest przyrost albo kopiowana
// jest całość.

import {
  closeSync,
  copyFileSync,
  chmodSync,
  linkSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
  fstatSync,
  lstatSync,
} from "node:fs";
import { join, normalize, relative } from "node:path";
import { cleanText, isDirectory, log, makedirs, msg, pythonGlob, readJson, share } from "./context.ts";
import type { SessionContext } from "./context.ts";

const CHUNK = 1048576;

/**
 * Nazwa sesji nadana w kliencie: plik custom-title.json obok dziennika albo wpis w plikach JSON
 * podkatalogu `sessions` konfiguracji konta.
 */
function sessionName(ctx: SessionContext, sid: string, source: string): unknown {
  if (source) {
    const title = readJson(join(source.endsWith(".jsonl") ? source.slice(0, -6) : source, "custom-title.json"));
    if (title["customTitle"]) return cleanText(title["customTitle"]);
  }
  const configuration = ctx.deps.configurationDirectory;
  if (configuration)
    for (const path of pythonGlob(join(configuration, "sessions") + "/*.json")) {
      const data = readJson(path);
      if (data["sessionId"] === sid && data["name"]) return cleanText(data["name"]);
    }
  return "";
}

/**
 * Ostatni wpis `custom-title` dziennika; plik jest czytany od końca porcjami, bo dziennik bywa duży.
 */
function transcriptTitle(source: string): string {
  let descriptor: number;
  try {
    descriptor = openSync(source, "r");
  } catch {
    return "";
  }
  try {
    let start = fstatSync(descriptor).size;
    let rest: Buffer = Buffer.alloc(0);
    while (start > 0) {
      const upper = start;
      start = Math.max(0, start - CHUNK);
      const chunk = Buffer.alloc(upper - start);
      readSync(descriptor, chunk, 0, chunk.length, start);
      const lines = splitBytes(Buffer.concat([chunk, rest]));
      rest = start > 0 ? lines.shift() ?? Buffer.alloc(0) : Buffer.alloc(0);
      for (const line of lines.reverse()) {
        if (!line.includes('"type":"custom-title"')) continue;
        let data: unknown;
        try {
          data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
        } catch {
          continue;
        }
        if (typeof data !== "object" || data === null || Array.isArray(data)) throw new TypeError("transcript entry is not an object");
        const title = (data as Record<string, unknown>)["customTitle"];
        return cleanText(title ? pythonStr(title) : "") as string;
      }
    }
  } catch (error) {
    if (error instanceof TypeError) throw error;
    return "";
  } finally {
    closeSync(descriptor);
  }
  return "";
}

function pythonStr(value: unknown): string {
  if (value === true) return "True";
  if (value === false) return "False";
  return typeof value === "string" ? value : JSON.stringify(value);
}

function splitBytes(data: Buffer): Buffer[] {
  const lines: Buffer[] = [];
  let start = 0;
  for (let index = data.indexOf(10); index !== -1; index = data.indexOf(10, start)) {
    lines.push(data.subarray(start, index));
    start = index + 1;
  }
  lines.push(data.subarray(start));
  return lines;
}

function size(path: string): number {
  return statSync(path).size;
}

function sameFile(a: string, b: string): boolean {
  const left = statSync(a);
  const right = statSync(b);
  return left.dev === right.dev && left.ino === right.ino;
}

function attachIncrementally(source: string, target: string): void {
  const sourceSize = size(source);
  const targetSize = exists(target) && !lstatSync(target).isSymbolicLink() ? size(target) : -1;
  if (targetSize === sourceSize) return;
  if (targetSize >= 0 && targetSize < sourceSize) {
    const input = openSync(source, "r");
    const output = openSync(target, "r+");
    try {
      const tail = Math.max(0, targetSize - 1024);
      const a = Buffer.alloc(targetSize - tail);
      const b = Buffer.alloc(targetSize - tail);
      readSync(input, a, 0, a.length, tail);
      readSync(output, b, 0, b.length, tail);
      if (a.equals(b)) {
        const remainder = Buffer.alloc(sourceSize - targetSize);
        readSync(input, remainder, 0, remainder.length, targetSize);
        writeSync(output, remainder, 0, remainder.length, targetSize);
        return;
      }
    } finally {
      closeSync(input);
      closeSync(output);
    }
  }
  const temporary = `${target}.${process.pid}.tmp`;
  copyFileSync(source, temporary);
  chmodSync(temporary, 0o660);
  renameSync(temporary, target);
}

/**
 * Sprawia, że cel jest tym samym plikiem co źródło; dłuższa wersja w katalogu sesji nie jest cofana.
 */
function link(ctx: SessionContext, source: string, target: string): void {
  try {
    if (!statSync(source).isFile()) return;
  } catch {
    return;
  }
  try {
    if (exists(target) && sameFile(source, target)) return;
  } catch {
    // Błąd porównania plików oznacza, że dowiązanie trzeba założyć od nowa.
  }
  if (exists(target) && size(target) > size(source)) {
    log(ctx, msg(ctx, "session_hook.log_skip_longer", { target, source }));
    return;
  }
  const temporary = `${target}.${process.pid}.ln`;
  try {
    linkSync(source, temporary);
    renameSync(temporary, target);
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {
      // Plik tymczasowy mógł nie powstać.
    }
    const code = (error as { code?: string }).code;
    if (code !== "EXDEV" && code !== "EPERM" && code !== "EACCES") throw error;
    attachIncrementally(source, target);
  }
  share(ctx, source);
}

function exists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

function walk(directory: string): [string, string[]][] {
  const result: [string, string[]][] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return result;
  }
  const files = entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name);
  result.push([directory, files]);
  for (const entry of entries) if (entry.isDirectory()) result.push(...walk(join(directory, entry.name)));
  return result;
}

/** Wiąże dziennik i jego pliki dodatkowe (podagenci, wyniki narzędzi) z katalogiem sesji. */
function synchronize(ctx: SessionContext, directory: string, source: string): void {
  if (!source) return;
  link(ctx, source, join(directory, "transkrypt.jsonl"));
  const extras = source.endsWith(".jsonl") ? source.slice(0, -6) : "";
  if (!extras || !isDirectory(extras)) return;
  for (const [folder, files] of walk(extras)) {
    const target = normalize(join(directory, "transcript-files", relative(extras, folder) || "."));
    if (!isDirectory(target)) {
      makedirs(target, 0o2770);
      share(ctx, target);
    }
    for (const file of files) if (!file.endsWith(".tmp")) link(ctx, join(folder, file), join(target, file));
  }
}

export { sessionName, synchronize, transcriptTitle };
