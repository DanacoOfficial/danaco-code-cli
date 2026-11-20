// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: precheck (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł gromadzi kontrole wykonywane przed uruchomieniem polecenia programu:
//   odrzucenie poleceń oczekujących, kontrolę przydziału profilu, przygotowanie plików
//   wejściowych i katalogu wyników, kompilację wzorca postępu, kontrolę kart programów, alarm
//   wobec celów poza katalogiem wyników oraz migawkę celów potwierdzonych na potrzeby cofnięcia.
// Zależności: typy i błędy narzędzia z sektora współdzielonego, kontrola bezpieczeństwa poleceń,
//   przydział programów oraz operacje na kartach, a także standardowe funkcje systemu plików.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Wąski interfejs usługowy strażnicy wiersza poleceń udostępnianej przez grupę terminala.
 * Pozwala sprawdzić polecenie przed uruchomieniem i uzyskać powód odrzucenia.
 */
interface CommandReview {
  /**
   * Sprawdza polecenie i zwraca powód odrzucenia albo wartość pustą, gdy polecenie jest
   * dopuszczalne.
   *
   * @param command Treść polecenia powłoki.
   * @param context Kontekst narzędzia udostępniający środowisko wywołania.
   * @returns Powód odrzucenia albo wartość pusta, gdy polecenie jest dopuszczalne.
   */
  review(command: string, context: ToolContext): string | null;
}

function expandHome(path: string, context: ToolContext): string {
  return path === "~" || path.startsWith("~/") ? join(context.env["HOME"] ?? "/", path.slice(1)) : path;
}

function absolutePath(path: string, context: ToolContext): string {
  return resolve(context.cwd, expandHome(path.trim(), context));
}

/**
 * Odrzuca polecenia oczekujące oraz, gdy strażnica wiersza poleceń jest podłączona, polecenia
 * uznane przez nią za niedopuszczalne. Brak usługi strażnicy nie jest traktowany jako błąd.
 *
 * @param command Treść polecenia powłoki.
 * @param context Kontekst narzędzia udostępniający środowisko oraz usługi.
 * @throws Błąd narzędzia, gdy polecenie oczekuje albo gdy strażnica zwraca powód odrzucenia.
 */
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

/**
 * Sprawdza, czy polecenie używa wyłącznie programów objętych przydziałem profilu. Wystąpienie
 * programu spoza przydziału kończy kontrolę błędem.
 *
 * @param access Dostęp do katalogu dla bieżącego wywołania.
 * @param command Treść polecenia powłoki.
 * @throws Błąd narzędzia, gdy polecenie używa programów spoza przydziału profilu.
 */
function checkAssignment(access: CatalogAccess, command: string): void {
  const catalog = access.catalog;
  const categories = new Map([...catalog.fullEntries.values()].map((entry) => [entry.name, entry.category]));
  const outside = outsideAssignment(catalog.assignment, command, categories, catalog.aliases);
  if (outside.length > 0) throw new ToolError("outside_assignment", "Polecenie używa programów spoza przydziału profilu: " + outside.join(", ") + ".", "Wybierz program z ProgramsCatalog albo SearchPrograms.");
}

/**
 * Ustala ścieżki bezwzględne plików wejściowych po kontroli unikalności nazw, istnienia plików
 * oraz dopuszczenia przez strażnicę ścieżek. Pliki wejściowe trafiają do jednego katalogu, dlatego
 * ich nazwy muszą być różne.
 *
 * @param context Kontekst narzędzia udostępniający katalog roboczy oraz strażnicę ścieżek.
 * @param files Wykaz ścieżek plików wejściowych wskazanych w wywołaniu.
 * @returns Ścieżki bezwzględne plików wejściowych dopuszczonych przez strażnicę.
 * @throws Błąd narzędzia, gdy nazwy plików się powtarzają albo gdy pliku wejściowego brak.
 */
function inputFiles(context: ToolContext, files: readonly string[]): string[] {
  const paths = files.map((path) => absolutePath(path, context));
  const names = paths.map((path) => basename(path));
  const repeated = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))].sort();
  if (repeated.length > 0) throw new ToolError("invalid_argument", "Pliki wejściowe trafiają do jednego katalogu $INPUT_DIR, więc ich nazwy muszą być różne; powtórzone: " + repeated.join(", ") + ".");
  const missing = paths.filter((path) => !existsSync(path));
  if (missing.length > 0) throw new ToolError("not_found", "Nie ma plików wejściowych: " + missing.join(", ") + ".");
  return paths.map((path) => context.guard.check("read", path, context.cwd));
}

/**
 * Kompiluje wzorzec wiersza postępu z łańcucha źródłowego. Brak łańcucha albo łańcuch pusty daje
 * wartość pustą oznaczającą brak wzorca.
 *
 * @param source Łańcuch źródłowy wyrażenia regularnego albo wartość nieokreślona.
 * @returns Skompilowane wyrażenie regularne albo wartość pusta, gdy wzorca nie podano.
 * @throws Błąd narzędzia, gdy łańcuch źródłowy nie jest poprawnym wyrażeniem regularnym.
 */
function progressPattern(source: string | undefined): RegExp | null {
  if (source === undefined || source === "") return null;
  try {
    return new RegExp(source);
  } catch (error) {
    throw new ToolError("invalid_argument", "Niepoprawne progress_regex: " + (error instanceof Error ? error.message : String(error)) + ".");
  }
}

/**
 * Ustala katalog wyników uruchomienia po kontroli strażnicy ścieżek. Katalog zawierający pliki
 * wymaga jawnego zezwolenia na zastąpienie jego zawartości.
 *
 * @param context Kontekst narzędzia udostępniający katalog roboczy oraz strażnicę ścieżek.
 * @param requested Żądana ścieżka katalogu wyników albo wartość nieokreślona.
 * @param name Nazwa uruchomienia używana w ścieżce domyślnej.
 * @param replace Zezwolenie na katalog zawierający pliki.
 * @param base Katalog domyślny wyników (`DANACO_PROGRAMS_RESULTS_DIR`), bezwzględny albo względny wobec katalogu roboczego.
 * @returns Ścieżka bezwzględna katalogu wyników dopuszczonego przez strażnicę.
 * @throws Błąd narzędzia, gdy katalog zawiera pliki, a zastąpienia nie dopuszczono.
 */
function resultsDirectory(context: ToolContext, requested: string | undefined, name: string, replace: boolean, base: string): string {
  const target = requested === undefined || requested.trim() === "" ? join(resolve(context.cwd, base), name) : absolutePath(requested, context);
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

/**
 * Przeprowadza kontrolę kart programów występujących w poleceniu. Zależnie od ustawienia kontroli
 * zwraca brak zastrzeżeń, uwagę ostrzegawczą albo wynik blokujący uruchomienie; w tym ostatnim
 * przypadku wynik zawiera karty skrócone brakujących programów, które zapisuje jako odczytane.
 *
 * @param access Dostęp do katalogu dla bieżącego wywołania.
 * @param context Kontekst narzędzia udostępniający obszar sesji.
 * @param command Treść polecenia powłoki.
 * @returns Obiekt z ewentualnym wynikiem blokującym oraz uwagą dołączaną do wyniku uruchomienia.
 * @sideeffect W trybie blokującym zapisuje w stanie sesji odczyt dostarczonych kart skróconych.
 */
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

/**
 * Wyznacza cele poleceń zmieniających albo usuwających pliki, które leżą poza katalogiem wyników
 * zadania, wraz z opisami odpowiednich fragmentów polecenia. Zmiana katalogu roboczego poszerza
 * zakres celów uznawanych za leżące poza katalogiem wyników.
 *
 * @param command Treść polecenia powłoki poddawana analizie.
 * @returns Obiekt z wykazem celów poza katalogiem wyników oraz wierszami opisu fragmentów.
 */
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

/**
 * Buduje alarm przed uruchomieniem, gdy polecenie ingeruje w pliki poza katalogiem wyników, a cele
 * te nie zostały wcześniej potwierdzone jako zamierzone. Gdy wszystkie cele są potwierdzone, alarm
 * jest pusty.
 *
 * @param command Treść polecenia powłoki poddawana analizie.
 * @param intended Cele potwierdzone jako zamierzone.
 * @returns Obiekt z tekstem alarmu (pustym, gdy alarm nie występuje) oraz wykazem potwierdzonych
 *   celów.
 */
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

/**
 * Tworzy migawkę potwierdzonych celów spoza katalogu wyników, aby zmianę dokonaną przez polecenie
 * dało się następnie cofnąć. Uwzględniane są wyłącznie ścieżki bezwzględne istniejących plików bez
 * znaków wieloznacznych, dopuszczone przez strażnicę.
 *
 * @param context Kontekst narzędzia udostępniający katalog roboczy, strażnicę oraz kontrolę
 *   bezpieczeństwa.
 * @param targets Cele potwierdzone jako zamierzone.
 * @param command Treść polecenia opisująca pochodzenie zmiany.
 * @returns Obserwacja umożliwiająca cofnięcie zmiany albo wartość pusta, gdy brak celów do
 *   objęcia migawką.
 * @sideeffect Zakłada migawkę wskazanych plików w rejestrze zmian odwracalnych.
 */
function observeTargets(context: ToolContext, targets: readonly string[], command: string): Observation | null {
  const paths = targets
    .map((target) => expandHome(target.replace(/^["']|["']$/g, ""), context))
    .filter((target) => isAbsolute(target) && !/[*?[$]/.test(target) && existsSync(target))
    .map((target) => context.guard.check("write", target, context.cwd));
  return paths.length === 0 ? null : openSafety(context).changes.observe(paths, { tool: context.call.tool, summary: command.slice(0, 160) });
}

export { reviewCommand, checkAssignment, inputFiles, progressPattern, resultsDirectory, cardGate, commandAlarm, observeTargets };
export type { CommandReview };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
