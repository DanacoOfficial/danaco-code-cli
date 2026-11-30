// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: common (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł gromadzi wspólne funkcje narzędzi mediów: rozwiązywanie interfejsów
//   podłączanych przez integratora, wybór backendów przetwarzania, walidację i rozpoznanie pliku
//   wejściowego, zapis i odczyt plików obszaru roboczego sesji oraz formatowanie czasu i liczb.
// Zależności: typy i klasa błędu z sektora rdzenia, magazyn zasobów, rejestr backendów, moduł
//   ustawień, rozpoznawanie typu pliku oraz moduły standardowe `node:fs` i `node:path`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Opis zweryfikowanego pliku wejściowego. Pole `path` zawiera bezwzględną ścieżkę pliku, pole
 * `bytes` jego rozmiar w bajtach, a pole `type` typ rozpoznany na podstawie treści pliku.
 */
interface InputFile {
  path: string;
  bytes: number;
  type: FileType;
}

/**
 * Zwraca interfejs podłączony przez integratora pod podaną nazwą albo wartość `null`, gdy nie
 * został podłączony.
 *
 * @param context Kontekst narzędzia udostępniający rejestr interfejsów.
 * @param name Nazwa poszukiwanego interfejsu.
 * @returns Podłączony interfejs albo wartość `null` przy jego braku.
 * @throws ToolError, gdy rejestr zgłasza błąd inny niż brak interfejsu.
 */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch (error) {
    if (error instanceof ToolError && error.code === "service_missing") return null;
    throw error;
  }
}

/**
 * Zwraca zestaw backendów przetwarzania mediów: podłączony przez integratora albo wspólny dla
 * całego procesu, utworzony na podstawie konfiguracji.
 *
 * @param context Kontekst narzędzia udostępniający rejestr interfejsów.
 * @param settings Konfiguracja narzędzi mediów stosowana przy tworzeniu backendów wspólnych.
 * @returns Zestaw backendów przetwarzania mediów.
 */
function backendsOf(context: ToolContext, settings: MediaSettings): MediaBackends {
  return optionalService<MediaBackends>(context, SERVICES.backends) ?? sharedBackends(settings);
}

/**
 * Odczytuje konfigurację narzędzi mediów ze zmiennych środowiskowych kontekstu narzędzia.
 *
 * @param context Kontekst narzędzia udostępniający zmienne środowiskowe.
 * @returns Znormalizowana konfiguracja narzędzi mediów.
 */
function settingsOf(context: ToolContext): MediaSettings {
  return readMediaSettings(context.env);
}

/**
 * Odczytuje początkowy fragment pliku o zadanej długości, wykorzystywany do rozpoznania typu
 * pliku na podstawie treści.
 *
 * @param path Bezwzględna ścieżka pliku.
 * @param length Żądana liczba bajtów początkowych.
 * @returns Bufor odczytanych bajtów, nie dłuższy niż liczba bajtów dostępnych w pliku.
 */
function headBytes(path: string, length: number): Uint8Array {
  const buffer = new Uint8Array(length);
  const descriptor = openSync(path, "r");
  try {
    return buffer.subarray(0, readSync(descriptor, buffer, 0, length, 0));
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Weryfikuje i opisuje plik wejściowy: sprawdza ścieżkę w mechanizmie kontroli dostępu, istnienie
 * zwykłego pliku oraz limit rozmiaru, a następnie rozpoznaje typ pliku na podstawie jego treści.
 *
 * @param context Kontekst narzędzia udostępniający kontrolę dostępu oraz katalog bieżący.
 * @param value Wartość wskazująca ścieżkę pliku przekazana przez wywołującego.
 * @param settings Konfiguracja narzędzi mediów określająca limit rozmiaru pliku.
 * @returns Opis zweryfikowanego pliku wejściowego.
 * @throws ToolError, gdy plik nie istnieje, nie jest zwykłym plikiem, jest pusty albo przekracza
 *   dopuszczalny rozmiar.
 */
function inputFile(context: ToolContext, value: unknown, settings: MediaSettings): InputFile {
  const path = context.guard.check("read", value, context.cwd);
  const stat = existsSync(path) ? statSync(path) : null;
  if (stat === null || !stat.isFile()) throw new ToolError("not_found", "Plik " + path + " nie istnieje albo nie jest zwykłym plikiem.");
  if (stat.size === 0) throw new ToolError("empty_file", "Plik " + path + " jest pusty.");
  if (stat.size > settings.maxFileBytes) throw new ToolError("too_large", "Plik " + path + " ma " + stat.size + " B; limit to " + settings.maxFileBytes + " B.", "Limit ustawia Operator zmienną DANACO_TOOLS_MEDIA_MAX_FILE_MB.");
  return { path, bytes: stat.size, type: sniff(headBytes(path, 4096)) };
}

/**
 * Zapisuje plik binarny w obszarze roboczym narzędzia w katalogu sesji, tworząc w razie potrzeby
 * katalogi nadrzędne o ograniczonych prawach dostępu.
 *
 * @param context Kontekst narzędzia udostępniający ścieżki obszaru roboczego sesji.
 * @param relative Ścieżka względna pliku wewnątrz obszaru roboczego.
 * @param bytes Zawartość binarna do zapisania.
 * @returns Bezwzględna ścieżka zapisanego pliku.
 */
function writeArea(context: ToolContext, relative: string, bytes: Uint8Array): string {
  const target = context.session.path(AREA, relative);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  writeFileSync(target, bytes, { mode: 0o600 });
  return target;
}

/**
 * Zapisuje plik tekstowy w obszarze roboczym narzędzia w katalogu sesji.
 *
 * @param context Kontekst narzędzia udostępniający zapis w obszarze roboczym sesji.
 * @param relative Ścieżka względna pliku wewnątrz obszaru roboczego.
 * @param text Zawartość tekstowa do zapisania.
 * @returns Bezwzględna ścieżka zapisanego pliku.
 */
function writeAreaText(context: ToolContext, relative: string, text: string): string {
  return context.session.write(join(AREA, relative), text);
}

/**
 * Odczytuje plik tekstowy z obszaru roboczego narzędzia w katalogu sesji.
 *
 * @param context Kontekst narzędzia udostępniający ścieżki obszaru roboczego sesji.
 * @param relative Ścieżka względna pliku wewnątrz obszaru roboczego.
 * @returns Zawartość tekstowa pliku albo wartość `null`, gdy plik nie istnieje.
 */
function readAreaText(context: ToolContext, relative: string): string | null {
  const target = context.session.path(AREA, relative);
  return existsSync(target) ? readFileSync(target, "utf8") : null;
}

/**
 * Formatuje czas trwania podany w sekundach jako zapis godzinowo-minutowo-sekundowy albo
 * minutowo-sekundowy, gdy liczba godzin wynosi zero.
 *
 * @param value Czas trwania w sekundach; wartości ujemne traktowane są jak zero.
 * @returns Sformatowany zapis czasu trwania.
 */
function formatSeconds(value: number): string {
  const total = Math.max(0, Math.floor(value));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  return hours > 0 ? hours + ":" + String(minutes).padStart(2, "0") + ":" + rest : minutes + ":" + rest;
}

/**
 * Formatuje liczbę z zadaną liczbą miejsc po przecinku, stosując przecinek jako separator
 * dziesiętny.
 *
 * @param value Liczba do sformatowania.
 * @param digits Liczba miejsc po przecinku; wartość domyślna wynosi jeden.
 * @returns Tekstowy zapis liczby z przecinkiem jako separatorem dziesiętnym.
 */
function decimal(value: number, digits = 1): string {
  return value.toFixed(digits).replace(".", ",");
}

export { backendsOf, decimal, fileDigest, formatSeconds, inputFile, optionalService, readAreaText, settingsOf, writeArea, writeAreaText };
export type { InputFile };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
