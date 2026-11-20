// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { existsSync, readdirSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { ToolError, rejectWaitingCommand } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { ALARM_MARK, inspectCommand, openSafety } from "../safety/index.ts";
import type { Observation } from "../safety/index.ts";
import type { CatalogAccess } from "./access.ts";
import { outsideAssignment } from "./assignment.ts";
import { cardEtag, compactCard, missingCards, readMarks, writeMarks } from "./cards.ts";

const DIRECTORY_CHANGE = /(?:^|[;&|(\n])\s*(?:cd|pushd)\s+(?!["']?\$\{?OUTPUT_DIR\b)/;
const INSIDE_OUTPUT = /^["']?\$\{?OUTPUT_DIR\}?(?:\/|["']?$)/;

/** Wąski interfejs programu `terminal`: strażnica wiersza poleceń zwraca powód odrzucenia albo null. */
interface CommandReview {
  review(command: string, context: ToolContext): string | null;
}

function expandHome(path: string, context: ToolContext): string {
  return path === "~" || path.startsWith("~/") ? join(context.env["HOME"] ?? "/", path.slice(1)) : path;
}

function absolutePath(path: string, context: ToolContext): string {
  return resolve(context.cwd, expandHome(path.trim(), context));
}

/** Odrzuca polecenia czekające; strażnica programu `terminal` działa, gdy integrator ją podłączył. */
function reviewCommand(command: string, context: ToolContext): void {
  rejectWaitingCommand(command, "bash", { env: context.env });
  let review: CommandReview;
  try {
    review = context.service<CommandReview>("terminal");
  } catch (error) {
    if (error instanceof ToolError && error.code === "service_missing") return;
    throw error;
  }
  const reason = review.review(command, context);
  if (reason !== null && reason !== "") throw new ToolError("command_rejected", reason);
}

function checkAssignment(access: CatalogAccess, command: string): void {
  const catalog = access.catalog;
  const categories = new Map([...catalog.fullEntries.values()].map((entry) => [entry.name, entry.category]));
  const outside = outsideAssignment(catalog.assignment, command, categories, catalog.aliases);
  if (outside.length > 0) throw new ToolError("outside_assignment", "Polecenie używa programów spoza przydziału profilu: " + outside.join(", ") + ".", "Wybierz program z ProgramsCatalog albo SearchPrograms.");
}

/** Ścieżki bezwzględne plików wejściowych po kontroli nazw, istnienia i strażnicy ścieżek. */
function inputFiles(context: ToolContext, files: readonly string[]): string[] {
  const paths = files.map((path) => absolutePath(path, context));
  const names = paths.map((path) => basename(path));
  const repeated = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))].sort();
  if (repeated.length > 0) throw new ToolError("invalid_argument", "Pliki wejściowe trafiają do jednego katalogu $INPUT_DIR, więc ich nazwy muszą być różne; powtórzone: " + repeated.join(", ") + ".");
  const missing = paths.filter((path) => !existsSync(path));
  if (missing.length > 0) throw new ToolError("not_found", "Nie ma plików wejściowych: " + missing.join(", ") + ".");
  return paths.map((path) => context.guard.check("read", path, context.cwd));
}

function progressPattern(source: string | undefined): RegExp | null {
  if (source === undefined || source === "") return null;
  try {
    return new RegExp(source);
  } catch (error) {
    throw new ToolError("invalid_argument", "Niepoprawne progress_regex: " + (error instanceof Error ? error.message : String(error)) + ".");
  }
}

/** Katalog wyników po kontroli strażnicy; katalog z zawartością wymaga `replace=true`. */
function resultsDirectory(context: ToolContext, requested: string | undefined, name: string, replace: boolean): string {
  const target = requested === undefined || requested.trim() === "" ? join(context.cwd, "nexus-results", name) : absolutePath(requested, context);
  const directory = context.guard.check("write", target, context.cwd);
  let existing: string[] = [];
  try {
    existing = readdirSync(directory);
  } catch {
    return directory;
  }
  if (existing.length > 0 && !replace) {
    throw new ToolError("results_exist", "Katalog wyników " + directory + " zawiera " + String(existing.length) + " poz.", "Podaj replace=true (poprzednia zawartość trafi do kosza sesji) albo inny results_dir.");
  }
  return directory;
}

/** Kontrola kart: przy blokadzie wynik zawiera karty skrócone brakujących programów i zapisuje je jako odczytane. */
function cardGate(access: CatalogAccess, context: ToolContext, command: string): { blocked: ToolResult | null; note: string } {
  if (access.settings.cardGate === "off") return { blocked: null, note: "" };
  const missing = missingCards(access.catalog, command, readMarks(context));
  if (missing.length === 0) return { blocked: null, note: "" };
  if (access.settings.cardGate === "warn") return { blocked: null, note: "karty nieodczytane: " + missing.join(", ") };
  const read = new Map<string, string>();
  const cards = missing.map((name) => {
    const entry = access.catalog.entries.get(name);
    if (entry === undefined) return name;
    const etag = cardEtag(entry, access.catalog.skills.get(access.catalog.entrySkill(name) ?? "") ?? null);
    read.set(name, etag);
    return compactCard(entry, etag);
  });
  writeMarks(context, read);
  const head = "ERR card_required: polecenie nie zostało uruchomione; karty programów (" + missing.join(", ") + ") są poniżej i zostały zapisane jako odczytane. Sprawdź polecenie i powtórz wywołanie.";
  return { blocked: { text: head + "\n" + cards.join("\n\n"), isError: true, data: { type: "blocked", cards: missing } }, note: "" };
}

function isOutside(target: string): boolean {
  if (INSIDE_OUTPUT.test(target)) return false;
  const bare = target.replace(/^["']|["']$/g, "");
  return isAbsolute(bare) || bare.startsWith("~") || bare.startsWith("$") || bare.split("/").includes("..");
}

/** Cele poleceń zmieniających albo usuwających pliki, które leżą poza katalogiem wyników zadania. */
function outsideTargets(command: string): { targets: string[]; lines: string[] } {
  const inspection = inspectCommand(command, "bash");
  const moved = DIRECTORY_CHANGE.test(command);
  const targets = new Set<string>();
  const lines: string[] = [];
  for (const hit of inspection.hits) {
    const outside = moved ? (hit.targets.length > 0 ? hit.targets : [hit.fragment.trim()]) : hit.targets.filter(isOutside);
    if (outside.length === 0) continue;
    for (const target of outside) targets.add(target);
    lines.push("  - " + hit.description + (hit.mass ? " [masowe]" : "") + ": " + hit.fragment.trim().slice(0, 160));
  }
  return { targets: [...targets], lines };
}

/** Alarm przed uruchomieniem: polecenie ingeruje w pliki poza `$OUTPUT_DIR`, a agent nie wymienił ich w `intended`. */
function commandAlarm(command: string, intended: readonly string[]): { text: string; confirmed: string[] } {
  const { targets, lines } = outsideTargets(command);
  const unconfirmed = targets.filter((target) => !intended.includes(target));
  if (unconfirmed.length === 0) return { text: "", confirmed: targets };
  const text = [
    ALARM_MARK + ": POLECENIE ZMIENIA ALBO USUWA PLIKI POZA KATALOGIEM WYNIKÓW — NIE URUCHOMIONO !!!",
    ...lines,
    "Cele poza $OUTPUT_DIR: " + unconfirmed.join(", "),
    "Jeżeli te zmiany są zamierzone, powtórz wywołanie z intended=" + JSON.stringify(targets),
    "!!!",
  ].join("\n");
  return { text, confirmed: [] };
}

/** Migawka potwierdzonych celów spoza katalogu wyników, aby zmianę dało się cofnąć narzędziem Undo. */
function observeTargets(context: ToolContext, targets: readonly string[], command: string): Observation | null {
  const paths = targets
    .map((target) => expandHome(target.replace(/^["']|["']$/g, ""), context))
    .filter((target) => isAbsolute(target) && !/[*?[$]/.test(target) && existsSync(target))
    .map((target) => context.guard.check("write", target, context.cwd));
  return paths.length === 0 ? null : openSafety(context).changes.observe(paths, { tool: context.call.tool, summary: command.slice(0, 160) });
}

export { reviewCommand, checkAssignment, inputFiles, progressPattern, resultsDirectory, cardGate, commandAlarm, observeTargets };
export type { CommandReview };
