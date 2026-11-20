// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: przesył plików między hostem Code CLI a maszynami wirtualnymi.
// Odpowiedzialność: moduł planuje i przeprowadza wysyłkę katalogu z pominięciem plików chronionych,
// niepasujących do wzorców oraz niezmienionych, klasyfikuje pliki pobrane względem katalogu docelowego
// i poprzedniego pobrania, zapisuje je z zabezpieczeniem konfliktów migawką oraz składa podsumowania.
// Zależności: moduł korzysta z funkcji systemu plików środowiska wykonawczego, z funkcji formatDuration
// i typu ToolResult rdzenia narzędzi, z usługi bezpieczeństwa, z odczytu pól wejścia i rozsyłania wywołań,
// z operacji na plikach, z funkcji formatowania wyniku oraz z operacji na stanie maszyn.

import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { formatDuration } from "../core/index.ts";
import type { ToolResult } from "../core/index.ts";
import { ALARM_MARK, openSafety } from "../safety/index.ts";
import { dispatch, flagOf, invalid, listOf, profileOf, requestValue, serverPath, textOf } from "./call.ts";
import type { Call } from "./call.ts";
import { describeFile, fileExists, gitignorePatterns, moveFile, placeFile, selectFiles, walkFiles } from "./files.ts";
import type { FileEntry } from "./files.ts";
import { failure, isRecord, parseJson, shortHash, sizeText } from "./output.ts";
import { AREA, findMachine, updateCallMachine } from "./state.ts";

/**
 * Sumuje rozmiary wskazanych plików.
 *
 * @param entries Opisy plików.
 * @returns Łączny rozmiar plików w bajtach.
 */
function totalBytes(entries: readonly FileEntry[]): number {
  return entries.reduce((sum, entry) => sum + entry.bytes, 0);
}

interface UploadPlan {
  selected: FileEntry[];
  changed: FileEntry[];
  hidden: number;
  filtered: boolean;
}

/** Wybiera pliki do wysłania: bez chronionych, po wzorcach i `.gitignore`, a przyrostowo tylko o zmienionym znaczniku. */
function planUpload(call: Call, source: string): UploadPlan {
  const exclude = [...listOf(call.input, "exclude"), ...(flagOf(call.input, "gitignore") ? gitignorePatterns(source) : [])];
  const selection = { include: listOf(call.input, "include"), exclude };
  const skipped = { hidden: 0, rejected: 0 };
  const accept = (path: string): boolean => {
    if (call.context.guard.isProtected(join(source, path))) skipped.hidden += 1;
    else if (selectFiles([path], selection).length === 0) skipped.rejected += 1;
    else return true;
    return false;
  };
  const chosen = walkFiles(source, call.settings.numbers.UPLOAD_MAX_FILES, accept);
  const selected = chosen.map((path) => describeFile(source, path));
  const sent = flagOf(call.input, "replace") ? {} : (findMachine(call.context, call.pool, call.vmSession, profileOf(call))?.uploaded ?? {});
  const changed = selected.filter((entry) => sent[entry.path] !== entry.mark);
  return { selected, changed, hidden: skipped.hidden, filtered: skipped.hidden + skipped.rejected > 0 };
}

/** Katalog przekazywany backendowi: źródło w całości albo katalog sesji z samymi plikami do wysłania. */
function stageUpload(call: Call, source: string, plan: UploadPlan): { directory: string; staged: boolean } {
  if (!plan.filtered && plan.changed.length === plan.selected.length) return { directory: source, staged: false };
  const directory = join(call.context.session.area(AREA), "staging", call.context.call.id);
  for (const entry of plan.changed) placeFile(join(source, entry.path), join(directory, entry.path));
  return { directory, staged: true };
}

/** Katalog serwera do wysłania; brak katalogu albo ścieżka chroniona są błędem. */
function uploadSource(call: Call, sourceValue: string, field = "source_dir"): string {
  const source = serverPath(call.context, "read", sourceValue, field);
  if (!statSync(source, { throwIfNoEntry: false })?.isDirectory()) throw invalid("Katalog do wysłania nie istnieje albo nie jest katalogiem: " + source + ".");
  return source;
}

/** Wysyła katalog serwera do katalogu pracy maszyny; kolejne wysłania w sesji maszyny obejmują tylko pliki zmienione. */
async function uploadDirectory(call: Call, sourceValue: string): Promise<ToolResult> {
  const source = uploadSource(call, sourceValue);
  const plan = planUpload(call, source);
  const skipped = plan.selected.length - plan.changed.length;
  if (plan.changed.length === 0) return { text: "bez zmian: 0 z " + plan.selected.length + " plików do wysłania", data: { files: 0, unchanged: skipped } };
  const stage = stageUpload(call, source, plan);
  const result = await dispatch(call, { op: "upload", sourceDir: stage.directory, replace: flagOf(call.input, "replace") }, call.settings.numbers.TRANSFER_TIMEOUT_S);
  if (stage.staged) rmSync(stage.directory, { recursive: true, force: true });
  if (result.code !== 0) return failure(result);
  updateCallMachine(call, (machine) => {
    if (flagOf(call.input, "replace")) machine.uploaded = {};
    for (const entry of plan.changed) machine.uploaded[entry.path] = entry.mark;
  });
  const listing = call.context.session.write(AREA + "/uploads/" + call.context.call.id + ".txt", plan.changed.map((entry) => entry.path + "\t" + entry.bytes).join("\n") + "\n");
  const notes = [skipped > 0 ? "bez zmian " + skipped : "", plan.hidden > 0 ? "chronione pominięte " + plan.hidden : ""].filter((note) => note !== "");
  const text = "wysłano " + plan.changed.length + " plików (" + sizeText(totalBytes(plan.changed)) + ") w " + formatDuration(result.durationMs) + (notes.length > 0 ? "; " + notes.join(", ") : "") + "; wykaz: " + listing;
  return { text, data: { files: plan.changed.length, bytes: totalBytes(plan.changed), unchanged: skipped, listing } };
}

/**
 * Obsługuje operację wysyłki narzędzia na podstawie pola wejścia `source_dir`.
 *
 * @param call Wywołanie narzędzia.
 * @returns Wynik narzędzia opisujący przebieg wysyłki.
 */
async function toolUpload(call: Call): Promise<ToolResult> {
  return uploadDirectory(call, textOf(call.input, "source_dir"));
}

interface Incoming {
  entry: FileEntry;
  target: string;
  state: "new" | "same" | "conflict" | "protected" | "old";
}

/** Klasyfikuje pobrane pliki względem katalogu docelowego i poprzedniego pobrania. */
function classifyIncoming(call: Call, staging: string, target: string, newerOnly: boolean): Incoming[] {
  const fetched = findMachine(call.context, call.pool, call.vmSession, profileOf(call))?.fetched ?? {};
  return walkFiles(staging, call.settings.numbers.UPLOAD_MAX_FILES).map((path) => {
    const entry = describeFile(staging, path);
    const destination = join(target, path);
    if (call.context.guard.isProtected(destination)) return { entry, target: destination, state: "protected" };
    if (newerOnly && fetched[path] === entry.mark) return { entry, target: destination, state: "old" };
    if (!fileExists(destination)) return { entry, target: destination, state: "new" };
    const same = shortHash(readFileSync(destination)) === entry.mark.split(":")[1];
    return { entry, target: destination, state: same ? "same" : "conflict" };
  });
}

/** Zapisuje pobrane pliki: nowe przeniesieniem, nadpisywane transakcją z migawką, którą cofa `Undo`. */
function storeIncoming(call: Call, staging: string, items: readonly Incoming[]): string {
  for (const item of items) if (item.state === "new") moveFile(join(staging, item.entry.path), item.target);
  const conflicts = items.filter((item) => item.state === "conflict");
  if (conflicts.length === 0) return "";
  const transaction = openSafety(call.context).changes.begin({ summary: "pobranie z maszyny " + call.pool + "/" + call.vmSession, tool: call.tool });
  for (const item of conflicts) transaction.write(item.target, readFileSync(join(staging, item.entry.path)));
  return transaction.commit()?.id ?? "";
}

function conflictAlarm(target: string, conflicts: readonly Incoming[]): ToolResult {
  const lines = [
    ALARM_MARK + ": pobranie nadpisałoby " + conflicts.length + " plików o innej treści w " + target + "; zapis wstrzymany, nic nie zmieniono.",
    ...conflicts.map((item) => "- " + item.entry.path + " (" + sizeText(item.entry.bytes) + ")"),
    "Kontynuacja: to samo wywołanie z replace=true (poprzednia treść trafi do migawki sesji; cofnięcie narzędziem Undo).",
  ];
  return { text: lines.join("\n"), isError: true, data: { conflicts: conflicts.map((item) => item.target) } };
}

function countOf(items: readonly Incoming[], state: Incoming["state"]): number {
  return items.filter((item) => item.state === state).length;
}

/**
 * Składa podsumowanie pobrania wraz z wykazem zapisanych plików.
 *
 * @param target Katalog docelowy pobrania.
 * @param items Sklasyfikowane pliki pobrania.
 * @param operation Identyfikator transakcji nadpisania albo pusty napis, gdy nie było konfliktów.
 * @param skippedByMachine Opis plików pominiętych przez maszynę albo pusty napis.
 * @returns Wiersz nagłówkowy ze statystykami oraz wiersze zapisanych plików.
 */
function getSummary(target: string, items: readonly Incoming[], operation: string, skippedByMachine: string): string {
  const written = items.filter((item) => item.state === "new" || item.state === "conflict");
  const notes = [
    countOf(items, "conflict") > 0 ? "nadpisano " + countOf(items, "conflict") + " (" + operation + ")" : "",
    countOf(items, "same") > 0 ? "identyczne " + countOf(items, "same") : "",
    countOf(items, "old") > 0 ? "bez zmian od poprzedniego pobrania " + countOf(items, "old") : "",
    countOf(items, "protected") > 0 ? "chronione pominięte " + countOf(items, "protected") : "",
    skippedByMachine === "" ? "" : "pominięte przez maszynę: " + skippedByMachine,
  ].filter((note) => note !== "");
  const head = "pobrano " + written.length + " plików (" + sizeText(totalBytes(written.map((item) => item.entry))) + ") do " + target + (notes.length > 0 ? "; " + notes.join(", ") : "");
  return [head, ...written.map((item) => item.entry.path + " " + sizeText(item.entry.bytes) + " " + (item.entry.mark.split(":")[1] ?? ""))].join("\n");
}

/** Pobiera pliki maszyny przez katalog sesji; istniejący plik o innej treści wymaga `replace=true`. */
async function fetchPaths(call: Call, paths: readonly string[], targetValue: string, options: { replace: boolean; newerOnly: boolean }): Promise<ToolResult> {
  if (paths.length === 0) throw invalid("Pole paths musi zawierać co najmniej jedną ścieżkę.");
  const target = serverPath(call.context, "write", targetValue, "target_dir");
  const staging = join(call.context.session.area(AREA), "incoming", call.context.call.id);
  const remote = paths.map((path) => requestValue(path, "paths"));
  const result = await dispatch(call, { op: "download", paths: remote, targetDir: staging }, call.settings.numbers.TRANSFER_TIMEOUT_S);
  try {
    if (result.code !== 0) return failure(result);
    mkdirSync(staging, { recursive: true });
    const items = classifyIncoming(call, staging, target, options.newerOnly);
    const conflicts = items.filter((item) => item.state === "conflict");
    if (conflicts.length > 0 && !options.replace) return conflictAlarm(target, conflicts);
    const operationId = storeIncoming(call, staging, items);
    updateCallMachine(call, (machine) => {
      for (const item of items) if (item.state !== "protected") machine.fetched[item.entry.path] = item.entry.mark;
    });
    const response = parseJson(result.stdout);
    const skipped = isRecord(response) && Array.isArray(response["pominiete"]) ? response["pominiete"].map(String).join(", ") : "";
    return { text: getSummary(target, items, operationId, skipped), data: { target, files: items.filter((item) => item.state !== "protected").map((item) => item.entry.path), operation: operationId } };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Obsługuje operację pobrania narzędzia na podstawie pól wejścia `paths`, `target_dir`, `replace` i `newer_only`.
 *
 * @param call Wywołanie narzędzia.
 * @returns Wynik narzędzia opisujący przebieg pobrania.
 */
async function toolGet(call: Call): Promise<ToolResult> {
  return fetchPaths(call, listOf(call.input, "paths"), textOf(call.input, "target_dir"), { replace: flagOf(call.input, "replace"), newerOnly: flagOf(call.input, "newer_only") });
}

export { planUpload, uploadSource, uploadDirectory, toolUpload, classifyIncoming, storeIncoming, getSummary, fetchPaths, toolGet };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
