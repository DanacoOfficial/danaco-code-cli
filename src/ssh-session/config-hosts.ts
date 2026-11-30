// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/config-hosts (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł odczytuje wykaz hostów z konfiguracji SSH użytkownika (~/.ssh/config wraz z
//   dołączanymi plikami) i rozstrzyga, czy nazwa występuje w konfiguracji użytkownika albo systemu.
//   Moduł nie łączy się z żadnym hostem i nie modyfikuje plików konfiguracji.
// Zależności: moduły node:fs i node:path.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Interfejs opisuje wpis hosta z konfiguracji SSH: nazwę wpisu oraz wartości HostName, User i Port, jeśli są ustawione. */
interface ConfiguredHost {
  readonly alias: string;
  readonly hostName: string | undefined;
  readonly user: string | undefined;
  readonly port: number | undefined;
}

/** Interfejs opisuje odczytaną konfigurację: wpisy z nazwami konkretnymi oraz listy wzorców nazw z poszczególnych dyrektyw Host, także z symbolami wieloznacznymi. */
interface ConfigScan {
  readonly hosts: readonly ConfiguredHost[];
  readonly blocks: readonly (readonly string[])[];
}

/** Typ opisuje funkcję odczytu pliku tekstowego; zwraca `undefined`, gdy plik nie istnieje albo nie da się go odczytać. */
type TextReader = (path: string) => string | undefined;

const MAX_INCLUDE_DEPTH = 8;

/**
 * Odczytuje plik tekstowy z dysku.
 *
 * @param path Ścieżka pliku.
 * @returns Treść pliku albo `undefined`, gdy plik nie istnieje albo nie da się go odczytać.
 */
function readTextFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Rozbija wiersz konfiguracji na słowo kluczowe i argumenty, z obsługą cudzysłowów i separatora `=`.
 *
 * @param line Wiersz pliku konfiguracji bez komentarza.
 * @returns Słowo kluczowe zapisane małymi literami i lista argumentów albo `undefined` dla wiersza pustego.
 */
function tokenize(line: string): { keyword: string; args: string[] } | undefined {
  const match = /^\s*([A-Za-z]+)\s*(?:=\s*|\s+)(.*)$/.exec(line);
  if (match === null) return undefined;
  const args: string[] = [];
  let current = "";
  let quoted = false;
  let started = false;
  for (const char of match[2] ?? "") {
    if (char === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && /\s/.test(char)) {
      if (started) args.push(current);
      current = "";
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) args.push(current);
  return { keyword: (match[1] ?? "").toLowerCase(), args };
}

/**
 * Zamienia wzorzec nazwy z symbolami `*` i `?` na wyrażenie regularne.
 *
 * @param pattern Wzorzec nazwy hosta albo pliku.
 * @returns Wyrażenie regularne dopasowujące całą nazwę bez rozróżniania wielkości liter.
 */
function patternToRegExp(pattern: string): RegExp {
  const body = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".");
  return new RegExp(`^${body}$`, "i");
}

/**
 * Sprawdza, czy nazwa pasuje do listy wzorców w sensie dyrektywy Host: wzorzec z wykrzyknikiem wyklucza nazwę.
 *
 * @param patterns Wzorce z jednej dyrektywy Host.
 * @param name Sprawdzana nazwa hosta.
 * @returns Wartość prawda, gdy nazwa pasuje do co najmniej jednego wzorca pozytywnego i do żadnego negatywnego.
 */
function matchesHostPatterns(patterns: readonly string[], name: string): boolean {
  let positive = false;
  for (const pattern of patterns) {
    if (pattern.startsWith("!")) {
      if (patternToRegExp(pattern.slice(1)).test(name)) return false;
    } else if (patternToRegExp(pattern).test(name)) positive = true;
  }
  return positive;
}

/**
 * Wyznacza pliki wskazane dyrektywą Include, z obsługą symbolu `*` w ostatnim składniku ścieżki.
 *
 * @param spec Argument dyrektywy Include.
 * @param base Katalog, względem którego rozwiązuje się ścieżki względne.
 * @returns Lista istniejących plików w kolejności alfabetycznej.
 */
function expandInclude(spec: string, base: string): string[] {
  const home = process.env["HOME"] ?? "";
  const expanded = spec.startsWith("~/") ? join(home, spec.slice(2)) : spec;
  const full = resolve(base, expanded);
  const directory = dirname(full);
  const leaf = full.slice(directory.length + 1);
  if (!/[*?]/.test(leaf)) return [full];
  try {
    const matcher = patternToRegExp(leaf);
    return readdirSync(directory)
      .filter((name) => matcher.test(name))
      .sort()
      .map((name) => join(directory, name))
      .filter((path) => statSync(path).isFile());
  } catch {
    return [];
  }
}

/**
 * Odczytuje jeden plik konfiguracji razem z plikami dołączonymi dyrektywą Include.
 *
 * @param path Ścieżka pliku konfiguracji.
 * @param base Katalog, względem którego rozwiązuje się dołączane pliki względne.
 * @param read Funkcja odczytu plików.
 * @param depth Bieżąca głębokość dołączania.
 * @param state Stan odczytu uzupełniany w miejscu.
 */
function scanFile(path: string, base: string, read: TextReader, depth: number, state: { hosts: ConfiguredHost[]; blocks: string[][] }): void {
  const text = read(path);
  if (text === undefined || depth > MAX_INCLUDE_DEPTH) return;
  let current: { aliases: string[]; hostName?: string; user?: string; port?: number } | undefined;
  const flush = (): void => {
    if (current === undefined) return;
    for (const alias of current.aliases) {
      if (/[*?!]/.test(alias)) continue;
      state.hosts.push({ alias, hostName: current.hostName, user: current.user, port: current.port });
    }
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/(^|\s)#.*$/, "").trim();
    if (line === "") continue;
    const token = tokenize(line);
    if (token === undefined) continue;
    if (token.keyword === "include") {
      flush();
      current = undefined;
      for (const spec of token.args) for (const file of expandInclude(spec, base)) scanFile(file, base, read, depth + 1, state);
    } else if (token.keyword === "host") {
      flush();
      current = { aliases: token.args };
      state.blocks.push(token.args);
    } else if (token.keyword === "match") {
      flush();
      current = undefined;
    } else if (current !== undefined) {
      const value = token.args[0];
      if (token.keyword === "hostname" && value !== undefined) current.hostName = value;
      else if (token.keyword === "user" && value !== undefined) current.user = value;
      else if (token.keyword === "port" && value !== undefined && /^\d+$/.test(value)) current.port = Number(value);
    }
  }
  flush();
}

/**
 * Odczytuje konfigurację SSH z pliku i plików dołączonych.
 *
 * @param file Ścieżka pliku konfiguracji.
 * @param base Katalog bazowy ścieżek względnych w dyrektywach Include.
 * @param read Funkcja odczytu plików; domyślnie odczyt z dysku.
 * @returns Wpisy hostów z nazwami konkretnymi i wszystkie wzorce nazw.
 */
function scanSshConfig(file: string, base: string, read: TextReader = readTextFile): ConfigScan {
  const state: { hosts: ConfiguredHost[]; blocks: string[][] } = { hosts: [], blocks: [] };
  scanFile(file, base, read, 0, state);
  const seen = new Set<string>();
  const hosts = state.hosts.filter((host) => !seen.has(host.alias) && (seen.add(host.alias), true));
  return { hosts, blocks: state.blocks };
}

/**
 * Zwraca wykaz hostów z konfiguracji SSH użytkownika: wpisy z nazwami konkretnymi, bez symboli wieloznacznych.
 *
 * @param home Katalog domowy użytkownika.
 * @param read Funkcja odczytu plików; domyślnie odczyt z dysku.
 * @returns Wpisy hostów w kolejności występowania w pliku ~/.ssh/config.
 */
function listConfiguredHosts(home: string, read: TextReader = readTextFile): ConfiguredHost[] {
  const directory = join(home, ".ssh");
  return [...scanSshConfig(join(directory, "config"), directory, read).hosts];
}

/**
 * Sprawdza, czy nazwa występuje w konfiguracji SSH użytkownika albo systemu.
 *
 * @param name Nazwa hosta.
 * @param home Katalog domowy użytkownika.
 * @param read Funkcja odczytu plików; domyślnie odczyt z dysku.
 * @returns Wartość prawda, gdy któryś wzorzec dyrektywy Host w ~/.ssh/config albo /etc/ssh dopasowuje nazwę, z pominięciem wzorca `*`.
 */
function isConfiguredHost(name: string, home: string, read: TextReader = readTextFile): boolean {
  const directory = join(home, ".ssh");
  const sources: ConfigScan[] = [
    scanSshConfig(join(directory, "config"), directory, read),
    scanSshConfig("/etc/ssh/ssh_config", "/etc/ssh", read),
  ];
  return sources.some((scan) => scan.blocks.some((block) => matchesHostPatterns(block.filter((pattern) => pattern !== "*"), name)));
}

export { listConfiguredHosts, isConfiguredHost, scanSshConfig, matchesHostPatterns };
export type { ConfiguredHost, ConfigScan, TextReader };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
