// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/studio-host.ts
// Responsibility:   Moduł studio-host.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/studio-host — podstawa operacji sandboxa projektowego po stronie hosta.
 *
 * Odpowiedzialność: moduł udostępnia błędy operacji, kontekst wykonania z terminem, uruchamianie poleceń
 * środowiska kontenerów z limitem czasu i kontrolą powodzenia, rozstrzyganie konta procesów kontenera, atomowy
 * zapis i bezpieczny odczyt plików wymiany, zarządzanie katalogami stanu i koszem oraz składanie wiązań montowania.
 *
 * Zależności: moduł korzysta z funkcji losowych oraz operacji systemu plików i ścieżek, z typu wyniku procesu, z
 * funkcji skrótu kontenerów, z opisu wyniku procesu, z funkcji konfiguracji lokalnej, z typu kontekstu puli oraz
 * z konfiguracji sandboxa projektowego.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { SpawnOutcome } from "../../core/index.ts";
import { shortHash } from "./containers.ts";
import { outcomeText } from "./runtime.ts";
import { settingsOf, signalOf } from "./settings.ts";
import type { LocalContext } from "./stack.ts";
import type { StudioSettings } from "./studio-settings.ts";
import { words } from "./studio-settings.ts";

/** Błąd operacji sandboxa projektowego opisany na potrzeby wywołującego; wykonanie zamienia go na wynik z kodem błędu. */
class StudioError extends Error {}

/** Przekroczenie limitu czasu operacji sandboxa projektowego; wynik otrzymuje znacznik przekroczenia czasu oraz kod przekroczenia czasu. */
class StudioTimeout extends Error {}

/**
 * Kontekst pojedynczego wykonania operacji sandboxa projektowego. Pola niosą kontekst puli, ustawienia, katalog
 * stanu, klucz stanu, termin całej operacji, listę ostrzeżeń oraz rozstrzygnięte argumenty konta procesów kontenera.
 */
interface StudioRun {
  local: LocalContext;
  settings: StudioSettings;
  root: string;
  stateKey: string;
  deadline: number;
  warnings: string[];
  user: string[] | null;
}

/**
 * Opcje uruchomienia polecenia środowiska kontenerów. Pola pozwalają przekazać dane wejściowe, limit czasu oraz
 * funkcję odbierającą kolejne wiersze wyjścia.
 */
interface RunOptions {
  stdin?: string;
  timeoutS?: number;
  onLine?: (stream: "stdout" | "stderr", line: string) => void;
}

/**
 * Tworzy kontekst wykonania operacji sandboxa projektowego z katalogiem stanu oraz terminem operacji.
 *
 * @param local Kontekst puli lokalnej.
 * @param settings Ustawienia sandboxa projektowego.
 * @returns Kontekst wykonania operacji.
 */
function openRun(local: LocalContext, settings: StudioSettings): StudioRun {
  const root = join(local.stateDir, "design-studio");
  const deadline = local.call.context.clock.monotonicNow() + local.call.request.timeoutS * 1000;
  return { local, settings, root, stateKey: shortHash(root, 12), deadline, warnings: [], user: null };
}

/**
 * Wyznacza czas pozostały do terminu operacji wyrażony w milisekundach.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Czas pozostały do terminu operacji w milisekundach.
 */
function remainingMs(run: StudioRun): number {
  return run.deadline - run.local.call.context.clock.monotonicNow();
}

/**
 * Wyprowadza końcowy fragment komunikatu procesu na potrzeby opisu błędu.
 *
 * @param run Kontekst wykonania operacji.
 * @param outcome Wynik procesu.
 * @returns Końcowy fragment komunikatu procesu.
 */
function processText(run: StudioRun, outcome: SpawnOutcome): string {
  return outcomeText(outcome, settingsOf(run.local));
}

/**
 * Uruchamia polecenie środowiska kontenerów z limitem czasu będącym mniejszą z granicy polecenia oraz czasu
 * pozostałego operacji.
 *
 * @param run Kontekst wykonania operacji.
 * @param args Argumenty polecenia.
 * @param options Opcje uruchomienia; domyślnie brak.
 * @returns Wynik uruchomienia polecenia.
 * @throws StudioTimeout, gdy czas pozostały operacji zostanie wyczerpany.
 */
async function runtime(run: StudioRun, args: readonly string[], options: RunOptions = {}): Promise<SpawnOutcome> {
  const left = remainingMs(run);
  if (left <= 0) throw new StudioTimeout("przekroczony limit czasu operacji (" + run.local.call.request.timeoutS + " s)");
  const limit = Math.min(left, (options.timeoutS ?? run.settings.RUNTIME_TIMEOUT_S) * 1000);
  const outcome = await run.local.runtime.run(args, {
    timeoutMs: limit,
    signal: signalOf(run.local),
    ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
    ...(options.onLine === undefined ? {} : { onLine: options.onLine }),
  });
  if (outcome.timedOut && limit >= left) throw new StudioTimeout("przekroczony limit czasu operacji (" + run.local.call.request.timeoutS + " s): " + args[0]);
  return outcome;
}

/**
 * Uruchamia polecenie środowiska kontenerów z kontrolą powodzenia; niepowodzenie przerywa operację z podanym opisem.
 *
 * @param run Kontekst wykonania operacji.
 * @param args Argumenty polecenia.
 * @param what Opis polecenia używany w komunikacie błędu.
 * @param options Opcje uruchomienia; domyślnie brak.
 * @returns Wynik polecenia przy powodzeniu.
 * @throws StudioError, gdy polecenie przekroczy czas albo zakończy się niepowodzeniem.
 */
async function checked(run: StudioRun, args: readonly string[], what: string, options: RunOptions = {}): Promise<SpawnOutcome> {
  const outcome = await runtime(run, args, options);
  if (outcome.timedOut) throw new StudioError(what + ": przekroczony czas polecenia " + run.local.runtime.kind);
  if (outcome.exitCode !== 0) throw new StudioError(what + ": " + processText(run, outcome));
  return outcome;
}

/**
 * Rozstrzyga argumenty konta procesów kontenera: z ustawienia konta albo z identyfikatorów konta bieżącego;
 * środowisko bez uprawnień administratora otrzymuje odwzorowanie przestrzeni nazw kont, a środowisko w trybie bez
 * uprawnień administratora pracuje jako konto administratora kontenera odpowiadające kontu i grupie plików na hoście.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Argumenty konta procesów kontenera.
 */
async function userArguments(run: StudioRun): Promise<string[]> {
  if (run.user !== null) return run.user;
  const uid = process.getuid?.() ?? 0;
  const gid = process.getgid?.() ?? 0;
  let user = run.settings.USER.trim() === "" ? uid + ":" + gid : run.settings.USER.trim();
  const extra: string[] = [];
  if (run.local.runtime.kind === "podman" && uid !== 0 && words(run.settings.PODMAN_USERNS).length > 0) extra.push("--userns=" + run.settings.PODMAN_USERNS.trim());
  if (run.local.runtime.kind === "docker" && run.settings.USER.trim() === "") {
    const info = await runtime(run, ["info", "--format", "{{json .SecurityOptions}}"]);
    if (info.exitCode === 0 && info.stdout.includes("rootless")) user = "0:0";
  }
  run.user = ["--user", user, ...extra];
  return run.user;
}

/**
 * Odczytuje i rozpoznaje zawartość pliku w formacie JSON.
 *
 * @param path Ścieżka pliku.
 * @returns Rozpoznana wartość albo wartość pusta, gdy plik jest nieczytelny albo niepoprawny.
 */
function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return undefined;
  }
}

/**
 * Zapisuje plik atomowo przez plik tymczasowy oraz zmianę nazwy.
 *
 * @param path Ścieżka docelowa pliku.
 * @param text Treść pliku.
 * @param mode Prawa pliku; domyślnie prawa ograniczone do konta i grupy pliku.
 * Efekty uboczne: tworzy plik tymczasowy oraz zapisuje plik docelowy.
 */
function writeText(path: string, text: string, mode = 0o600): void {
  const temporary = path + ".tmp-" + randomUUID();
  const descriptor = openSync(temporary, "wx", mode);
  try {
    writeSync(descriptor, text);
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, path);
}

/**
 * Zapisuje wartość jako dokument JSON do pliku w sposób atomowy.
 *
 * @param path Ścieżka docelowa pliku.
 * @param value Wartość serializowana do dokumentu JSON.
 * @param mode Prawa pliku; domyślnie prawa ograniczone do konta i grupy pliku.
 */
function writeJson(path: string, value: unknown, mode = 0o600): void {
  writeText(path, JSON.stringify(value, null, 1), mode);
}

/**
 * Odczytuje plik zapisany przez kontener w sposób bezpieczny: bez podążania za dowiązaniem, bez blokady na potoku,
 * wyłącznie zwykły plik i najwyżej zadaną liczbę bajtów, również gdy kontener dopisuje do pliku w trakcie odczytu.
 *
 * @param path Ścieżka pliku wymiany.
 * @param maxBytes Maksymalna liczba odczytywanych bajtów.
 * @returns Odczytana zawartość pliku.
 * @throws StudioError, gdy plik jest niedostępny, nie jest zwykłym plikiem, przekracza limit albo zmienia rozmiar w trakcie odczytu.
 */
function readExchange(path: string, maxBytes: number): Uint8Array {
  let descriptor: number;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    throw new StudioError("plik wymiany niedostępny: " + (error instanceof Error ? error.message : String(error)));
  }
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) throw new StudioError("plik wymiany nie jest zwykłym plikiem");
    if (stat.size > maxBytes) throw new StudioError("plik wymiany przekracza limit " + Math.floor(maxBytes / 1048576) + " MB");
    const buffer = new Uint8Array(stat.size + 1);
    let filled = 0;
    while (filled < buffer.byteLength) {
      const read = readSync(descriptor, buffer, filled, buffer.byteLength - filled, null);
      if (read === 0) break;
      filled += read;
    }
    if (filled > stat.size) throw new StudioError("plik wymiany zmienił rozmiar w trakcie odczytu");
    return buffer.subarray(0, filled);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Tworzy katalog wraz z katalogami nadrzędnymi i zwraca jego ścieżkę.
 *
 * @param path Ścieżka katalogu.
 * @param mode Prawa katalogu; domyślnie prawa ograniczone do konta i grupy pliku.
 * @returns Ścieżka utworzonego katalogu.
 */
function ensureDirectory(path: string, mode = 0o700): string {
  mkdirSync(path, { recursive: true, mode });
  return path;
}

/**
 * Wyznacza katalog kosza stanu sandboxa projektowego; jego zawartość usuwa kontener porządkowy, ponieważ pliki mogą
 * należeć do konta procesów kontenera.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Ścieżka katalogu kosza stanu.
 */
function trashDirectory(run: StudioRun): string {
  return ensureDirectory(join(run.root, "trash"));
}

/**
 * Przenosi katalog do kosza stanu przez zmianę nazwy oraz opróżnia kosz kontenerem porządkowym.
 *
 * @param run Kontekst wykonania operacji.
 * @param path Ścieżka katalogu do usunięcia.
 * @param image Nazwa obrazu kontenera porządkowego.
 */
async function discard(run: StudioRun, path: string, image: string): Promise<void> {
  if (existsSync(path)) renameSync(path, join(trashDirectory(run), randomUUID()));
  await purgeTrash(run, image);
}

/**
 * Opróżnia kosz stanu sandboxa projektowego kontenerem porządkowym, pomijając operację przy braku wpisów albo obrazu.
 *
 * @param run Kontekst wykonania operacji.
 * @param image Nazwa obrazu kontenera porządkowego.
 */
async function purgeTrash(run: StudioRun, image: string): Promise<void> {
  const trash = trashDirectory(run);
  const entries = readdirSync(trash);
  if (entries.length === 0) return;
  const present = await runtime(run, ["image", "inspect", "--format", "{{.Id}}", image]);
  if (present.exitCode !== 0) return;
  const target = run.settings.EXCHANGE_DIR;
  const args = ["run", "--rm", "--network", "none", ...(await userArguments(run)), "--mount", mountSpec(trash, target, false), image, "rm", "-rf", "--", ...entries.map((name) => target + "/" + name)];
  const outcome = await runtime(run, args);
  if (outcome.exitCode !== 0) run.warnings.push("porządkowanie kosza stanu studia nie powiodło się: " + processText(run, outcome));
}

/**
 * Składa zapis wiązania montowania katalogu; ścieżka zawierająca przecinek albo znak nowego wiersza jest odrzucana,
 * ponieważ rozbiłaby zapis.
 *
 * @param source Ścieżka źródłowa po stronie hosta.
 * @param target Ścieżka docelowa w kontenerze.
 * @param readOnly Znacznik montowania wyłącznie do odczytu.
 * @returns Zapis wiązania montowania.
 * @throws StudioError, gdy ścieżka zawiera przecinek albo znak nowego wiersza.
 */
function mountSpec(source: string, target: string, readOnly: boolean): string {
  if (/[,\n]/.test(source) || /[,\n]/.test(target)) throw new StudioError("ścieżka z przecinkiem albo znakiem nowego wiersza nie może być montowana: " + source);
  return "type=bind,source=" + source + ",target=" + target + (readOnly ? ",readonly" : "");
}

/**
 * Wyprowadza polecenie interpretera poleceń z ustawień sandboxa projektowego.
 *
 * @param settings Ustawienia sandboxa projektowego.
 * @returns Polecenie interpretera jako lista słów.
 */
function interpreter(settings: StudioSettings): string[] {
  return words(settings.EXEC_INTERPRETER);
}

export {
  StudioError, StudioTimeout, openRun, remainingMs, processText, runtime, checked, userArguments, readJson, writeText, writeJson,
  readExchange, ensureDirectory, discard, purgeTrash, mountSpec, interpreter,
};
export type { StudioRun, RunOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
