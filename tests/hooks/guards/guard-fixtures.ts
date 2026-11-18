// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wspólne otoczenie testów guardów części drugiej: komunikaty wbudowane, stałe środowisko i mock
// systemu plików odpowiadający temu, na którym wygenerowano oczekiwania z oryginałów serwera.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import type { GuardSystem } from "../../../src/hooks/danaco/guards/secrets-guard.ts";

/** Katalog plików oczekiwań wygenerowanych z oryginalnych guardów. */
const FIXTURES = join(import.meta.dir, "fixtures");

/** Komunikaty wbudowane (te same, z których powstały oczekiwania). */
const messages = danacoMessages();

/** Stałe środowisko testów. */
const ENV: Record<string, string | undefined> = { HOME: "/root", TMPDIR: "/tmp/guard-tests", USER: "tester" };

/** Syntetyczne repozytorium z jednym plikiem śledzonym przez gita. */
const REPO = "/srv/repo-testowe";

/** Pliki zwykłe mocka z trybami. */
const FILES: Readonly<Record<string, number>> = {
  "/etc/danaco/rules/server.md": 0o100644,
  [REPO + "/produkcja.env"]: 0o100600,
  [REPO + "/lokalny.env"]: 0o100600,
  "/etc/danaco/zasady-jawne.md": 0o100644,
};
/** Katalogi mocka. */
const DIRS: ReadonlySet<string> = new Set(["/etc", "/home", "/root", "/tmp", "/srv", REPO]);
/** Ścieżki istniejące w mocku. */
const EXISTS: ReadonlySet<string> = new Set([...Object.keys(FILES), ...DIRS, "/srv/env-testowe/pyvenv.cfg"]);
/** Pliki śledzone przez gita w mocku. */
const TRACKED: ReadonlySet<string> = new Set([REPO + "/produkcja.env"]);

/** Błąd systemowy z kodem, jak błąd odczytu pliku w Node. */
function systemError(code: string, path: string): Error {
  return Object.assign(new Error(code + ": " + path), { code });
}

/** Zwraca mock systemu plików z podanymi treściami plików i plikami nieczytelnymi. */
function mockSystem(texts: Readonly<Record<string, string>> = {}, unreadable: readonly string[] = []): GuardSystem {
  return {
    isFile: (path) => path in FILES,
    isDir: (path) => DIRS.has(path),
    exists: (path) => EXISTS.has(path),
    mode: (path) => FILES[path],
    gitTracked: (directory, name) => TRACKED.has(directory + "/" + name),
    readText: (path) => {
      if (unreadable.includes(path)) throw systemError("EACCES", path);
      const text = texts[path];
      if (text === undefined) throw systemError("ENOENT", path);
      return text;
    },
  };
}

/** Wczytuje plik oczekiwań. */
function loadFixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURES, name + ".json"), "utf8")) as T;
}

/** Skraca polecenie do nazwy testu. */
function label(value: unknown): string {
  const text = JSON.stringify(value);
  return text.length > 90 ? text.slice(0, 87) + "..." : text;
}

export { ENV, REPO, messages, mockSystem, loadFixture, label };
