// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/studio-files.ts
// Responsibility:   Moduł studio-files.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/studio-files — przesyłanie plików oraz arkusze podglądu sandboxa projektowego.
 *
 * Odpowiedzialność: moduł przesyła projekt do katalogu pracy sandboxa, pobiera wyniki pakowane w sandboxie przez
 * katalog wymiany oraz składa arkusz podglądu bieżącej pracy albo wskazanego pliku, zapisując obraz po stronie hosta.
 *
 * Zależności: moduł korzysta z funkcji losowych oraz operacji systemu plików i ścieżek, z modułu archiwów, z
 * rozpoznania obrazu, z typu operacji żądania, ze stałej rozmiaru, z podstawy operacji sandboxa oraz z obsługi sesji
 * sandboxa.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ArchiveError, copyLimited, packToFile, unpackFile } from "../archive.ts";
import type { ArchiveLimits, PackResult } from "../archive.ts";
import { isPng } from "../png.ts";
import type { OperationOf } from "../requests.ts";
import { MEGABYTE } from "./settings.ts";
import { checked, ensureDirectory, readExchange, remainingMs, runtime, StudioError } from "./studio-host.ts";
import type { StudioRun } from "./studio-host.ts";
import { brokerProfile } from "./studio-session.ts";
import type { Session } from "./studio-session.ts";

const SHEET_ID = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/;
/** Prawa archiwum przekazywanego do sandboxa projektowego: odczyt dla grupy konta procesów kontenera. */
const EXCHANGE_MODE = 0o640;

/**
 * Rozpoznaje odpowiedź sandboxa projektowego z ostatniego wiersza wyjścia jako rekord pól.
 *
 * @param text Wyjście polecenia sandboxa.
 * @param what Opis operacji używany w komunikacie błędu.
 * @returns Rekord pól odpowiedzi.
 * @throws StudioError, gdy odpowiedź jest nieczytelna.
 */
function parseResponse(text: string, what: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text.trim().split("\n").pop() ?? "");
    if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    throw new StudioError(what + ": sandbox zwrócił nieczytelną odpowiedź");
  }
  throw new StudioError(what + ": sandbox zwrócił nieczytelną odpowiedź");
}

/**
 * Wyznacza katalog wymiany sesji po stronie hosta.
 *
 * @param session Sesja sandboxa projektowego.
 * @returns Ścieżka katalogu wymiany.
 */
function exchangeDirectory(session: Session): string {
  return join(session.dir, "wymiana");
}

/**
 * Składa ścieżkę pliku wymiany po stronie kontenera.
 *
 * @param run Kontekst wykonania operacji.
 * @param name Nazwa pliku wymiany.
 * @returns Ścieżka pliku wymiany w kontenerze.
 */
function inContainer(run: StudioRun, name: string): string {
  return run.settings.EXCHANGE_DIR + "/" + name;
}

/**
 * Usuwa plik wymiany po stronie kontenera; niepowodzenie pozostaje ostrzeżeniem, ponieważ plik nie wpływa na wynik.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @param name Nazwa pliku wymiany.
 */
async function dropExchange(run: StudioRun, session: Session, name: string): Promise<void> {
  const outcome = await runtime(run, ["exec", session.record.kontener, "rm", "-f", "--", inContainer(run, name)]);
  if (outcome.exitCode !== 0) run.warnings.push("plik wymiany " + name + " nie został usunięty z sandboxa");
}

/**
 * Wyznacza ścieżkę pliku przesyłu w prywatnym katalogu stanu sandboxa projektowego; wywołujący usuwa plik po użyciu.
 *
 * @param run Kontekst wykonania operacji.
 * @param suffix Przyrostek nazwy pliku.
 * @returns Ścieżka pliku przesyłu.
 */
function transferFile(run: StudioRun, suffix: string): string {
  return join(ensureDirectory(join(run.root, "transfer")), randomUUID() + suffix);
}

/**
 * Pobiera pliki z katalogu pracy spakowane w sandboxie bez dowiązań i pamięci podręcznej, kopiując je porcjami do
 * prywatnego pliku hosta w zadanym limicie; archiwum w katalogu wymiany jest usuwane.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @param paths Ścieżki wyników do spakowania.
 * @param maxMb Maksymalny rozmiar archiwum w megabajtach.
 * @returns Ścieżka pliku archiwum po stronie hosta wraz z odpowiedzią sandboxa.
 * @throws StudioError, gdy plik wymiany zostanie odrzucony albo jest niedostępny.
 */
async function fetchArchive(run: StudioRun, session: Session, paths: readonly string[], maxMb: number): Promise<{ file: string; response: Record<string, unknown> }> {
  const name = randomUUID() + ".tar.gz";
  const outcome = await checked(run, ["exec", session.record.kontener, run.settings.PROGRAM_PATH, "pobierz", inContainer(run, name), ...paths], "pakowanie wyników w sandboxie", {
    timeoutS: run.local.call.settings.numbers.TRANSFER_TIMEOUT_S,
  });
  const response = parseResponse(outcome.stdout, "pakowanie wyników");
  const file = transferFile(run, ".tar.gz");
  try {
    copyLimited(join(exchangeDirectory(session), name), file, maxMb * MEGABYTE);
    return { file, response };
  } catch (error) {
    if (error instanceof ArchiveError) throw new StudioError("plik wymiany odrzucony: " + error.message);
    throw new StudioError("plik wymiany niedostępny: " + (error instanceof Error ? error.message : String(error)));
  } finally {
    await dropExchange(run, session, name);
  }
}

/**
 * Rozpakowuje archiwum z pliku przesyłu do katalogu docelowego; plik jest usuwany również po odrzuceniu archiwum.
 *
 * @param file Ścieżka pliku archiwum.
 * @param target Katalog docelowy rozpakowania.
 * @param limits Ograniczenia rozpakowania archiwum.
 * @param overwrite Znacznik zastąpienia istniejących plików.
 * @param what Opis operacji używany w komunikacie błędu.
 * @returns Liczba rozpakowanych plików oraz ich łączny rozmiar.
 * @throws StudioError, gdy archiwum zostanie odrzucone przez kontrolę ograniczeń.
 */
async function unpackInto(file: string, target: string, limits: ArchiveLimits, overwrite: boolean, what: string): Promise<{ files: number; size: number }> {
  try {
    mkdirSync(target, { recursive: true });
    return await unpackFile(file, target, limits, overwrite);
  } catch (error) {
    if (error instanceof ArchiveError) throw new StudioError(what + " odrzucone: " + error.message);
    throw error;
  } finally {
    rmSync(file, { force: true });
  }
}

/**
 * Przesyła projekt do katalogu pracy sandboxa: pakuje źródło do katalogu wymiany i poleca sandboxowi rozpakowanie.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @returns Pola odpowiedzi operacji przesłania projektu.
 * @throws StudioError, gdy archiwum zostanie odrzucone albo przesłanie nie powiedzie się.
 */
async function uploadFiles(run: StudioRun, session: Session): Promise<Record<string, unknown>> {
  const operation = run.local.call.request.operation as OperationOf<"upload">;
  const name = randomUUID() + ".tar.gz";
  let packed: PackResult;
  try {
    packed = await packToFile(operation.sourceDir, join(exchangeDirectory(session), name), { maxBytes: run.settings.UPLOAD_MAX_MB * MEGABYTE, maxFiles: run.local.call.settings.numbers.UPLOAD_MAX_FILES }, true, EXCHANGE_MODE);
  } catch (error) {
    if (error instanceof ArchiveError) throw new StudioError("archiwum odrzucone: " + error.message);
    throw error;
  }
  run.local.call.progress("kopiowanie " + packed.files + " plików do " + run.settings.WORK_DIR);
  await checked(run, ["exec", session.record.kontener, run.settings.PROGRAM_PATH, "przeslij", inContainer(run, name), operation.replace ? "1" : "0"], "przesłanie plików", {
    timeoutS: run.local.call.settings.numbers.TRANSFER_TIMEOUT_S,
  });
  return {
    plikow: packed.files,
    bajtow: packed.size,
    katalog_pracy: run.settings.WORK_DIR,
    zastapiono: operation.replace,
    ...(packed.skipped.length === 0 ? {} : { pominiete: packed.skipped.slice(0, run.settings.SKIPPED_MAX) }),
  };
}

/**
 * Pobiera wyniki z katalogu pracy sandboxa i rozpakowuje je do katalogu docelowego.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @returns Pola odpowiedzi operacji pobrania wyników.
 * @throws StudioError, gdy liczba ścieżek jest niepoprawna albo pobranie nie powiedzie się.
 */
async function downloadFiles(run: StudioRun, session: Session): Promise<Record<string, unknown>> {
  const operation = run.local.call.request.operation as OperationOf<"download">;
  if (operation.paths.length === 0 || operation.paths.length > run.settings.PATHS_MAX) throw new StudioError("podaj od 1 do " + run.settings.PATHS_MAX + " ścieżek wyników względem " + run.settings.WORK_DIR);
  const { file, response } = await fetchArchive(run, session, operation.paths, run.settings.RESULTS_MAX_MB);
  const unpacked = await unpackInto(file, operation.targetDir, { maxBytes: run.settings.RESULTS_MAX_MB * MEGABYTE, maxFiles: run.settings.RESULTS_MAX_FILES }, true, "wyniki");
  const skipped = Array.isArray(response["pominiete"]) ? response["pominiete"].map(String) : [];
  const cache = typeof response["pamiec_podreczna"] === "number" ? response["pamiec_podreczna"] : 0;
  return { plikow: unpacked.files, bajtow: unpacked.size, pominiete: skipped.slice(0, run.settings.SKIPPED_MAX), ...(cache > 0 ? { pominieta_pamiec_podreczna: cache } : {}) };
}

/**
 * Zapisuje dane do pliku po stronie hosta, tworząc brakujące katalogi nadrzędne.
 *
 * @param path Ścieżka docelowa pliku.
 * @param data Dane do zapisania.
 * Efekty uboczne: tworzy katalogi nadrzędne oraz zapisuje plik.
 */
function writeHostFile(path: string, data: Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

/**
 * Sprawdza, czy wskazana ścieżka wskazuje katalog.
 *
 * @param path Ścieżka do sprawdzenia.
 * @returns Wartość prawda, gdy ścieżka wskazuje katalog.
 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Składa arkusz podglądu bieżącej pracy albo wskazanego pliku; przy żądaniu obrazu zapisuje obraz po stronie hosta
 * pod nazwą pochodną identyfikatora arkusza, gdy cel wskazuje katalog.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @returns Pola opisu arkusza podglądu wraz ze ścieżką zapisanego obrazu, gdy obraz zażądano.
 * @throws StudioError, gdy sandbox zwróci niepoprawny opis albo obraz arkusza nie jest poprawnym obrazem.
 */
async function buildSheet(run: StudioRun, session: Session): Promise<Record<string, unknown>> {
  const operation = run.local.call.request.operation as OperationOf<"sheet">;
  const settings = run.settings;
  const image = operation.targetFile !== "";
  const name = image ? randomUUID() + ".png" : "";
  const settleMax = Math.max(0, Math.min(settings.SHEET_SETTLE_MAX_S, remainingMs(run) / 1000 - settings.SHEET_TOOL_TIMEOUT_S));
  const order = {
    wyjscie: image ? inContainer(run, name) : "",
    plik: operation.file,
    tylko_stan: !image,
    profil: brokerProfile(session.record.profil),
    stabilizacja_s: settings.SHEET_SETTLE_S,
    stabilizacja_maks_s: settleMax,
  };
  const outcome = await checked(run, ["exec", session.record.kontener, settings.PROGRAM_PATH, "arkusz", JSON.stringify(order)], "arkusz podglądu", { timeoutS: Math.max(1, remainingMs(run) / 1000) });
  const description = parseResponse(outcome.stdout, "arkusz podglądu");
  if (!SHEET_ID.test(String(description["arkusz_id"]))) throw new StudioError("sandbox zwrócił niepoprawny opis arkusza");
  const result: Record<string, unknown> = {
    arkusz_id: description["arkusz_id"],
    czas: description["czas"],
    profil: brokerProfile(session.record.profil),
    zrodlo: String(description["zrodlo"] ?? "").slice(0, 300),
    ...Object.fromEntries(["czas_generowania_s", "opoznienie_od_zapisu_s"].filter((key) => typeof description[key] === "number").map((key) => [key, description[key]])),
    ocena: typeof description["ocena"] === "object" && description["ocena"] !== null ? description["ocena"] : {},
    uzupelnienie: typeof description["uzupelnienie"] === "object" && description["uzupelnienie"] !== null ? description["uzupelnienie"] : {},
    pliki_dodatkowe: typeof description["pliki_dodatkowe"] === "object" && description["pliki_dodatkowe"] !== null ? description["pliki_dodatkowe"] : {},
  };
  if (!image) return result;
  let png: Uint8Array;
  try {
    png = readExchange(join(exchangeDirectory(session), name), settings.SHEET_MAX_MB * MEGABYTE);
  } finally {
    await dropExchange(run, session, name);
  }
  if (!isPng(png)) throw new StudioError("sandbox zwrócił obraz arkusza, który nie jest poprawnym PNG");
  const target = isDirectory(operation.targetFile) ? join(operation.targetFile, "studio-arkusz-" + String(description["arkusz_id"]) + ".png") : operation.targetFile;
  writeHostFile(target, png);
  return { ...result, plik: target };
}

export { parseResponse, fetchArchive, unpackInto, uploadFiles, downloadFiles, writeHostFile, buildSheet };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
