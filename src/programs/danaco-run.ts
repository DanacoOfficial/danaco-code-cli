// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: uruchamianie programów Danaco z plikami z maszyny użytkownika.
// Odpowiedzialność: moduł opakowuje wywołanie narzędzia ProgramsRun serwera programów Danaco tak, aby
// pliki i katalogi wejściowe wskazane na maszynie użytkownika trafiały do programu, a pliki wynikowe
// wracały do katalogu wyników na maszynie użytkownika. Serwer przyjmuje ścieżki wyłącznie na swoim
// dysku, więc moduł otwiera transfer, wysyła pliki wejściowe, wywołuje serwer z odpowiadającymi im
// ścieżkami serwera, pobiera zawartość katalogu wynikowego, zamienia w odpowiedzi ścieżki serwera na
// ścieżki lokalne i zamyka transfer. Brak obsługi przekazywania plików po stronie serwera kończy
// wywołanie z plikami komunikatem o stanie „do dokończenia”, a wywołanie bez plików wejściowych jest
// wykonywane bez przekazywania wyników.
// Zależności: moduł korzysta z klienta przekazywania plików, z typów narzędzia i z funkcji widoku oraz ze
// standardowych funkcji systemu plików i ścieżek.

import { mkdirSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ToolContext, ToolResult } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import { TransferError } from "./danaco-transfer.ts";
import type { TransferClient, TransferSession } from "./danaco-transfer.ts";

/** Ta funkcja wywołuje narzędzie ProgramsRun na serwerze z podanymi argumentami. */
type ServerCall = (args: Record<string, unknown>, signal: AbortSignal) => Promise<ToolResult>;

/** Nazwa katalogu wyników używana, gdy zmienna konfiguracji i wywołanie nie wskazują innej. */
const DEFAULT_RESULTS_DIRECTORY = "program-results";

/** Ten opis zawiera pozycję wejściową: nazwę na serwerze, ścieżkę lokalną i rodzaj pozycji. */
interface InputEntry {
  name: string;
  absolute: string;
  directory: boolean;
}

/** Ten opis zawiera zbiorcze wyniki wysyłania plików wejściowych. */
interface UploadSummary {
  files: number;
  bytes: number;
  skipped: number;
}

/** Ten opis zawiera zbiorcze wyniki pobierania plików wynikowych. */
interface DownloadSummary {
  files: string[];
  bytes: number;
  problems: string[];
}

function failure(text: string): ToolResult {
  return { view: viewModel(markdown(text)), text, isError: true };
}

function expandHome(path: string): string {
  return path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
}

function localName(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${stamp}-${Math.random().toString(16).slice(2, 8)}`;
}

function replaceDeep(value: unknown, from: string, to: string): unknown {
  if (typeof value === "string") return value.split(from).join(to);
  if (Array.isArray(value)) return value.map((item) => replaceDeep(item, from, to));
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceDeep(item, from, to)]));
  return value;
}

function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(0)} kB`;
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

/** Odczytuje listę ścieżek wejściowych z pola files; wartość niepoprawna zwraca opis błędu. */
function inputPaths(value: unknown): { paths: string[] } | { error: string } {
  if (value === undefined) return { paths: [] };
  if (!Array.isArray(value) || value.length > 100 || !value.every((item) => typeof item === "string" && item.trim() !== "")) {
    return { error: "Pole files musi być listą najwyżej 100 niepustych ścieżek." };
  }
  return { paths: value as string[] };
}

async function describeInputs(paths: string[], cwd: string): Promise<{ entries: InputEntry[] } | { error: string }> {
  const entries: InputEntry[] = [];
  const missing: string[] = [];
  for (const path of paths) {
    const absolute = resolve(cwd, expandHome(path));
    try {
      entries.push({ name: absolute.split(sep).filter((part) => part !== "").pop() ?? "", absolute, directory: (await stat(absolute)).isDirectory() });
    } catch {
      missing.push(path);
    }
  }
  if (missing.length > 0) return { error: `Nie ma plików wejściowych: ${missing.join(", ")}.` };
  const names = entries.map((entry) => entry.name);
  const repeated = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
  if (repeated.length > 0) return { error: `Pliki wejściowe trafiają do jednego katalogu, więc ich nazwy muszą być różne; powtórzone: ${repeated.join(", ")}.` };
  return { entries };
}

async function uploadEntry(client: TransferClient, session: TransferSession, entry: InputEntry, summary: UploadSummary, signal: AbortSignal): Promise<void> {
  if (!entry.directory) {
    const file = Bun.file(entry.absolute);
    await client.upload(session.id, entry.name, file, signal);
    summary.files += 1;
    summary.bytes += file.size;
    return;
  }
  const walk = async (directory: string, prefix: string): Promise<void> => {
    const children = await readdir(directory, { withFileTypes: true });
    if (children.length === 0) await client.createDirectory(session.id, prefix, signal);
    for (const child of children) {
      const absolute = join(directory, child.name);
      const path = `${prefix}/${child.name}`;
      if (child.isDirectory()) await walk(absolute, path);
      else if (child.isFile()) {
        const file = Bun.file(absolute);
        await client.upload(session.id, path, file, signal);
        summary.files += 1;
        summary.bytes += file.size;
      } else summary.skipped += 1;
    }
  };
  await walk(entry.absolute, entry.name);
}

function safeDestination(localDir: string, path: string): string | undefined {
  const segments = path.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || segment.includes("\\") || segment.includes("\0"))) return undefined;
  const destination = resolve(localDir, ...segments);
  const inside = relative(localDir, destination);
  return inside === "" || inside.startsWith("..") || isAbsolute(inside) ? undefined : destination;
}

async function downloadResults(client: TransferClient, session: TransferSession, localDir: string, signal: AbortSignal): Promise<DownloadSummary> {
  const summary: DownloadSummary = { files: [], bytes: 0, problems: [] };
  let entries;
  try {
    entries = await client.listResults(session.id, signal);
  } catch (error) {
    summary.problems.push(error instanceof Error ? error.message : String(error));
    return summary;
  }
  for (const entry of entries) {
    const destination = safeDestination(localDir, entry.path);
    if (destination === undefined) {
      summary.problems.push(`pominięto plik o niedozwolonej ścieżce: ${entry.path}`);
      continue;
    }
    try {
      const response = await client.download(session.id, entry.path, signal);
      mkdirSync(dirname(destination), { recursive: true });
      summary.bytes += await Bun.write(destination, response);
      summary.files.push(destination);
    } catch (error) {
      summary.problems.push(`${entry.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return summary;
}

function localizedResult(result: ToolResult, session: TransferSession, localDir: string, downloaded: DownloadSummary): ToolResult {
  const base = replaceDeep(result.text ?? "", session.resultsDir, localDir) as string;
  const lines = [`Pliki wynikowe pobrano na tę maszynę: ${downloaded.files.length} plików, ${formatSize(downloaded.bytes)} w ${localDir}.`];
  for (const problem of downloaded.problems) lines.push(`UWAGA: ${problem}`);
  const text = `${base}\n${lines.join("\n")}`;
  return { ...result, view: viewModel(markdown(text)), text, ...(result.data !== undefined ? { data: replaceDeep(result.data, session.resultsDir, localDir) } : {}) };
}

function unavailableText(error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  if (error instanceof TransferError && error.kind === "unavailable") {
    return `Serwer programów Danaco nie udostępnia jeszcze przekazywania plików przez sieć (do dokończenia po stronie serwera): ${reason}.`;
  }
  return `Nie można otworzyć transferu plików z serwerem programów Danaco: ${reason}.`;
}

/**
 * Wykonuje wywołanie ProgramsRun z przekazaniem plików między maszyną użytkownika a serwerem. Pliki
 * wejściowe są wysyłane przed wywołaniem, a zawartość katalogu wynikowego jest pobierana po jego
 * zakończeniu, także wtedy, gdy program zakończył się błędem. Transfer jest zamykany zawsze.
 *
 * @param input Argumenty wywołania podane przez model: ścieżki i katalog wyników dotyczą maszyny użytkownika.
 * @param context Kontekst narzędzia z katalogiem roboczym, środowiskiem i sygnałem przerwania.
 * @param client Klient przekazywania plików.
 * @param call Funkcja wywołująca narzędzie ProgramsRun na serwerze.
 * @returns Wynik wywołania ze ścieżkami lokalnymi zamiast ścieżek serwera.
 */
async function runWithFiles(input: Record<string, unknown>, context: ToolContext, client: TransferClient, call: ServerCall): Promise<ToolResult> {
  const requested = inputPaths(input["files"]);
  if ("error" in requested) return failure(requested.error);
  const described = await describeInputs(requested.paths, context.cwd);
  if ("error" in described) return failure(described.error);
  const explicit = typeof input["results_dir"] === "string" && input["results_dir"] !== "" ? input["results_dir"] : undefined;
  const configured = context.env["DANACO_PROGRAMS_RESULTS_DIR"] || DEFAULT_RESULTS_DIRECTORY;
  const localDir = resolve(context.cwd, expandHome(explicit ?? join(configured, localName())));
  let session: TransferSession;
  try {
    session = await client.begin(context.signal);
  } catch (error) {
    if (described.entries.length > 0) return failure(`${unavailableText(error)} Pliki wejściowe nie zostały wysłane, a program nie został uruchomiony.`);
    const { results_dir: _ignored, ...plain } = input;
    const result = await call(plain, context.signal);
    const text = `${result.text ?? ""}\n${unavailableText(error)} Pliki wynikowe pozostały na serwerze.`;
    return { ...result, view: viewModel(markdown(text)), text };
  }
  try {
    const summary: UploadSummary = { files: 0, bytes: 0, skipped: 0 };
    for (const entry of described.entries) await uploadEntry(client, session, entry, summary, context.signal);
    const staged = described.entries.map((entry) => `${session.inputDir.replace(/\/+$/, "")}/${entry.name}`);
    const result = await call({ ...input, files: staged, results_dir: session.resultsDir }, context.signal);
    const downloaded = await downloadResults(client, session, localDir, context.signal);
    const localized = localizedResult(result, session, localDir, downloaded);
    if (summary.skipped === 0) return localized;
    const text = `${localized.text ?? ""}\nUWAGA: pominięto ${summary.skipped} pozycji, które nie są zwykłymi plikami ani katalogami.`;
    return { ...localized, view: viewModel(markdown(text)), text };
  } catch (error) {
    return failure(`Uruchomienie programu z plikami nie powiodło się: ${error instanceof Error ? error.message : String(error)}.`);
  } finally {
    await client.finish(session.id).catch(() => undefined);
  }
}

export { DEFAULT_RESULTS_DIRECTORY, runWithFiles, safeDestination };
export type { DownloadSummary, ServerCall, UploadSummary };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
