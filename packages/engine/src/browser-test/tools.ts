// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/browser-test/tools.ts
// Responsibility:   Narzędzia testów przeglądarki: instalacja przypiętego @playwright/mcp z nadpisaniem playwright i playwright-core w katalogu danych, katalog podręczny poza projektem, prywatne katalogi uruchomień 0700 z porządkowaniem starych, kontrola praw katalogów wykonywanych oraz wybór przeglądarki.
// Dependencies:     biblioteka standardowa (node:fs, node:path, node:crypto, node:child_process, node:url).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Nazwa pakietu katalogu narzędzi; tylko katalog z takim `package.json` jest traktowany jako własny. */
const TOOLS_PACKAGE_NAME = "danaco-test-tools";
/** Przypięta wersja serwera przeglądarki. */
const PLAYWRIGHT_MCP_VERSION = "0.0.79";
/** Przypięta wersja playwright i playwright-core (nadpisanie zależności serwera). */
const PLAYWRIGHT_PIN = "1.62.1";
/** Pakiety opcjonalne zastępowane pustymi pakietami, gdy nie są zainstalowane. */
const ABSENT_OPTIONAL_PACKAGES = ["fsevents", "bufferutil", "utf-8-validate", "kerberos"] as const;
/** Minimalny bezruch katalogu uruchomienia, po którym można go posprzątać, gdy proces już nie żyje. */
const LAUNCH_IDLE_MS = 15 * 60 * 1000;
/** Wiek katalogu uruchomienia, po którym jest sprzątany niezależnie od procesu. */
const LAUNCH_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const BROWSER_DIR_PATTERN = /^(chromium|chromium_headless_shell|firefox|webkit|ffmpeg|msedge|chrome)[-_]/;

/** Środowisko katalogów: korzeń danych narzędzia, zaufany katalog domowy i sprawdzenie położenia w projekcie. */
interface ToolsEnvironment {
  readonly dataRoot: string;
  readonly home: string;
  readonly platform?: NodeJS.Platform;
  /** Prawda, gdy ścieżka leży w projekcie, katalogu sesji albo repozytorium; ścieżki projektu nie mogą być katalogiem narzędzi. */
  readonly insideProject?: (path: string) => boolean;
  /** Identyfikator użytkownika procesu; `null` na platformach bez uid. */
  readonly uid?: number | null;
  readonly now?: () => number;
  readonly pid?: number;
  readonly isAlive?: (pid: number) => boolean;
}

/** Odmowa uruchomienia z powodu położenia albo praw katalogu. */
class ToolsRefusal extends Error {}

function platformOf(env: ToolsEnvironment): NodeJS.Platform {
  return env.platform ?? process.platform;
}

function uidOf(env: ToolsEnvironment): number | null {
  if (env.uid !== undefined) return env.uid;
  return typeof process.getuid === "function" ? process.getuid() : null;
}

/** Katalog z zainstalowanymi narzędziami przeglądarki. */
function toolsDir(env: ToolsEnvironment): string {
  return join(env.dataRoot, "tools");
}

/** Katalog własnych kopii przeglądarek. */
function browsersDir(env: ToolsEnvironment): string {
  return join(toolsDir(env), "browsers");
}

/** Problem z prawami katalogu (obcy właściciel, zapis dla grupy lub innych) albo `null`; na Windows brak kontroli. */
function dirNotPrivateProblem(dir: string, env: ToolsEnvironment): string | null {
  if (platformOf(env) === "win32") return null;
  let info;
  try {
    info = statSync(dir);
  } catch {
    return null;
  }
  if (!info.isDirectory()) return dir + " is not a directory";
  const uid = uidOf(env);
  if (uid !== null && info.uid !== uid && info.uid !== 0) return dir + " is owned by another user (uid " + info.uid + ")";
  if ((info.mode & 0o022) !== 0) return dir + " is writable by group or other users (mode " + (info.mode & 0o777).toString(8) + ")";
  return null;
}

/** Problem z prawami pliku wykonywanego (zapis dla grupy lub innych, obcy właściciel) albo `null`. */
function filePrivateProblem(path: string, env: ToolsEnvironment): string | null {
  if (platformOf(env) === "win32") return null;
  try {
    const info = statSync(path);
    if (info.isDirectory()) return dirNotPrivateProblem(path, env);
    if ((info.mode & 0o022) !== 0) return path + " is writable by group or other users (mode " + (info.mode & 0o777).toString(8) + ")";
    const uid = uidOf(env);
    if (uid !== null && info.uid !== uid && info.uid !== 0) return path + " is owned by another user (uid " + info.uid + ")";
    return null;
  } catch {
    return null;
  }
}

/**
 * Katalog podręczny narzędzia poza projektem. Ścieżka z `XDG_CACHE_HOME`, `LOCALAPPDATA` (Windows) albo `~/.cache`;
 * leżąca w projekcie zastępowana jest katalogiem w zaufanym katalogu domowym.
 *
 * @throws ToolsRefusal, gdy zmienna HOME wskazuje do projektu, a wynikowy katalog też leży w projekcie.
 */
function cacheDir(processEnv: Readonly<Record<string, string | undefined>>, env: ToolsEnvironment): string {
  const inside = env.insideProject ?? (() => false);
  let cache = processEnv["XDG_CACHE_HOME"] || (platformOf(env) === "win32" ? processEnv["LOCALAPPDATA"] : undefined) || join(processEnv["HOME"] ?? env.home, ".cache");
  if (inside(cache)) cache = join(env.home, ".cache");
  const dir = join(cache, "danaco-test");
  const tampered = (processEnv["HOME"] ?? env.home) !== env.home;
  if (tampered && inside(dir)) throw new ToolsRefusal("refusing to run: HOME points into the project, and sign-in scripts run from its cache there");
  return dir;
}

function defaultAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Prywatny katalog jednego uruchomienia (`<pid>-<16 znaków hex>`, 0700, z podkatalogiem `out`) i jego sprzątanie. */
interface LaunchDir {
  readonly dir: string;
  /** Odświeża czas modyfikacji, żeby katalog działającego procesu nie był uznany za porzucony. */
  touch(): void;
  /** Usuwa katalog uruchomienia. */
  dispose(): void;
}

/**
 * Tworzy katalog uruchomienia i sprząta stare: katalog bezczynny ponad 15 minut jest usuwany, gdy jego proces nie żyje,
 * a katalog starszy niż 7 dni zawsze. Nazwy niepasujące do wzorca nie są ruszane.
 */
function makeLaunchDir(env: ToolsEnvironment): LaunchDir {
  const root = join(env.dataRoot, "launch");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const now = env.now ?? Date.now;
  const alive = env.isAlive ?? defaultAlive;
  let entries: string[] = [];
  try {
    entries = readdirSync(root);
  } catch {
    entries = [];
  }
  for (const entry of entries) {
    const match = /^(\d+)-[0-9a-f]{16}$/.exec(entry);
    if (match === null) continue;
    let idle: number;
    try {
      idle = now() - lstatSync(join(root, entry)).mtimeMs;
    } catch {
      continue;
    }
    if (idle < LAUNCH_IDLE_MS) continue;
    if (!alive(Number(match[1])) || idle > LAUNCH_MAX_AGE_MS) rmSync(join(root, entry), { recursive: true, force: true });
  }
  const dir = join(root, String(env.pid ?? process.pid) + "-" + randomBytes(8).toString("hex"));
  mkdirSync(dir, { mode: 0o700 });
  mkdirSync(join(dir, "out"), { mode: 0o700 });
  return {
    dir,
    touch: () => {
      const stamp = new Date(now());
      try {
        utimesSync(dir, stamp, stamp);
      } catch {
        // katalog mógł zniknąć
      }
    },
    dispose: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** Własny katalog przeglądarek, gdy zawiera zainstalowaną przeglądarkę; wtedy trzeba ustawić PLAYWRIGHT_BROWSERS_PATH. */
function ownBrowsersPath(env: ToolsEnvironment): string | null {
  try {
    return readdirSync(browsersDir(env)).some((name) => BROWSER_DIR_PATTERN.test(name)) ? browsersDir(env) : null;
  } catch {
    return null;
  }
}

/**
 * Odbiera grupie i innym prawo zapisu w katalogu narzędzi (korzeń, `node_modules`, `browsers`, manifest i blokada),
 * bez przechodzenia dowiązań. Działa tylko w katalogu z pakietem o nazwie narzędzi.
 *
 * @returns Liczba zmienionych wpisów.
 */
function tightenToolsDir(root: string): number {
  let changed = 0;
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    return 0;
  }
  try {
    if ((JSON.parse(readFileSync(join(real, "package.json"), "utf8")) as { name?: string }).name !== TOOLS_PACKAGE_NAME) return 0;
  } catch {
    return 0;
  }
  const tighten = (path: string, mode: number): void => {
    if ((mode & 0o022) === 0) return;
    try {
      chmodSync(path, mode & 0o7755 & ~0o022);
      changed += 1;
    } catch {
      // brak uprawnień do zmiany
    }
  };
  const walk = (path: string): void => {
    let info;
    try {
      info = lstatSync(path);
    } catch {
      return;
    }
    if (info.isSymbolicLink()) return;
    tighten(path, info.mode);
    if (!info.isDirectory()) return;
    let names: string[];
    try {
      names = readdirSync(path);
    } catch {
      return;
    }
    for (const name of names) walk(join(path, name));
  };
  try {
    tighten(real, lstatSync(real).mode);
  } catch {
    // korzeń zniknął
  }
  for (const sub of ["node_modules", "browsers", "package.json", "package-lock.json"]) walk(join(real, sub));
  return changed;
}

/** Wybór przeglądarki: plik wykonywalny z DANACO_TEST_BROWSER_EXECUTABLE (poza projektem), nazwa z DANACO_TEST_BROWSER albo konfiguracji, w ostatniej kolejności zainstalowana. */
interface BrowserSelection {
  readonly exe: string | null;
  readonly chromePath: string | null;
  readonly browser: string | null;
  /** Prawda, gdy przeglądarka pochodzi z rejestru Playwright (nie jest to systemowy chrome ani msedge). */
  readonly usesRegistry: boolean;
  readonly installedKind: string | null;
}

function browserSelection(
  processEnv: Readonly<Record<string, string | undefined>>,
  config: { readonly browser?: string } | undefined,
  options: { insideProject?: (path: string) => boolean; installed?: { path: string; kind: string } | null } = {},
): BrowserSelection {
  const raw = processEnv["DANACO_TEST_BROWSER_EXECUTABLE"]?.trim();
  const exe = raw && !(options.insideProject?.(raw) ?? false) ? raw : null;
  const named = processEnv["DANACO_TEST_BROWSER"] || config?.browser || null;
  const installed = exe !== null || named !== null ? null : (options.installed ?? null);
  const chromePath = installed ? installed.path : null;
  const browser = named ?? (exe !== null || chromePath !== null ? null : "chromium");
  const usesRegistry = exe === null && browser !== null && !/^(chrome|msedge)(-|$)/.test(browser);
  return { exe, chromePath, browser, usesRegistry, installedKind: installed ? installed.kind : null };
}

/** Komunikat, gdy wybrana przeglądarka nie może być ograniczona do dozwolonych adresów; `null`, gdy wybór jest dopuszczalny. */
function browserProblem(selection: BrowserSelection): string | null {
  const { browser } = selection;
  if (browser === null || /^(chromium|chrome|msedge)(-|$)/.test(browser)) return null;
  const asked = browser === "firefox" || browser === "webkit" ? '"' + browser + '"' : "a value the test tool does not support";
  return "the test browser can only be chrome, msedge or chromium: no other browser can be held to the allowed addresses. DANACO_TEST_BROWSER asks for " + asked + ": unset it, then restart once";
}

/** Czy katalog jest pusty, nie istnieje albo należy do narzędzia (pakiet o nazwie narzędzi). */
function toolsDirIsOursOrEmpty(dir: string): boolean {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
  if (names.length === 0) return true;
  try {
    return (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: string }).name === TOOLS_PACKAGE_NAME;
  } catch {
    return false;
  }
}

/** Zapisuje puste pakiety zastępcze dla opcjonalnych zależności, których nie zainstalowano; ich wczytanie kończy się MODULE_NOT_FOUND. */
function writeStandInPackages(nodeModules: string): void {
  for (const name of ABSENT_OPTIONAL_PACKAGES) {
    const dir = join(nodeModules, name);
    if (existsSync(join(dir, "package.json"))) continue;
    mkdirSync(dir, { recursive: true, mode: 0o755 });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version: "0.0.0", private: true, main: "index.js", description: "Stand-in written by the test tooling: this optional package is not installed here." }, null, 2) + "\n", { mode: 0o644 });
    writeFileSync(join(dir, "index.js"), "throw Object.assign(new Error(\"Cannot find module '" + name + "' (not installed: a stand-in written by the test tooling)\"), { code: 'MODULE_NOT_FOUND' });\n", { mode: 0o644 });
  }
}

/** Miejsca wykonywane przez narzędzie: korzeń, serwer, pakiety i własne przeglądarki. */
function executedPlaces(env: ToolsEnvironment): string[] {
  const dir = toolsDir(env);
  const modules = join(dir, "node_modules");
  const places = [
    dir,
    modules,
    join(modules, "@playwright", "mcp"),
    join(modules, "@playwright", "mcp", "cli.js"),
    join(modules, "playwright-core"),
    join(modules, "playwright-core", "lib"),
    join(modules, "playwright"),
    join(modules, "playwright", "lib"),
    join(dir, "package.json"),
    join(dir, "package-lock.json"),
    browsersDir(env),
    ...ABSENT_OPTIONAL_PACKAGES.map((name) => join(modules, name)),
  ];
  try {
    for (const entry of readdirSync(browsersDir(env))) places.push(join(browsersDir(env), entry));
  } catch {
    // brak własnych przeglądarek
  }
  return places.filter((place) => existsSync(place));
}

/** Pierwszy problem z prawami wśród miejsc wykonywanych albo `null`; uruchamianie z miejsca zapisywalnego dla innych jest odrzucane. */
function toolsProblem(env: ToolsEnvironment): string | null {
  for (const place of executedPlaces(env)) {
    const why = filePrivateProblem(place, env);
    if (why !== null) return why + " — chmod go-w it, or reinstall the tools";
  }
  return null;
}

/** Ścieżka do `cli.js` serwera przeglądarki albo `null`, gdy go nie zainstalowano. */
function mcpCliPath(env: ToolsEnvironment): string | null {
  const path = join(toolsDir(env), "node_modules", "@playwright", "mcp", "cli.js");
  return existsSync(path) ? path : null;
}

/** Ścieżka dołączonego pliku blokady z sumami kontrolnymi. */
function toolsLockPath(): string {
  return fileURLToPath(new URL("./tools-lock.json", import.meta.url));
}

/** Manifest katalogu narzędzi: przypięty serwer przeglądarki i nadpisania playwright. */
function toolsManifest(): Record<string, unknown> {
  return {
    name: TOOLS_PACKAGE_NAME,
    private: true,
    description: "Browser tooling for the test runner. Safe to delete.",
    dependencies: { "@playwright/mcp": PLAYWRIGHT_MCP_VERSION },
    overrides: { playwright: PLAYWRIGHT_PIN, "playwright-core": PLAYWRIGHT_PIN },
  };
}

/** Adres rejestru dopuszczony do instalacji bez sum kontrolnych: https, bez danych logowania i znaków specjalnych powłoki. */
function registryProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "the registry address is not a valid URL";
  }
  if (url.protocol !== "https:") return "the registry must use https";
  if (url.username !== "" || url.password !== "") return "the registry address must not carry credentials";
  if (/[&|<>^%!"`\s]/.test(value)) return "the registry address holds characters a shell would interpret";
  return null;
}

/** Wynik jednego wywołania npm. */
interface NpmResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: string;
}

/** Port uruchamiania npm; testy podstawiają własny. */
type NpmRunner = (args: readonly string[], cwd: string) => NpmResult;

function defaultNpm(args: readonly string[], cwd: string): NpmResult {
  const result = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", [...args], { cwd, encoding: "utf8", shell: process.platform === "win32" });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", ...(result.error ? { error: result.error.message } : {}) };
}

/** Opcje instalacji narzędzi. `noLock` instaluje to, co serwuje rejestr, i wymaga jawnego rejestru. */
interface InstallOptions {
  readonly noLock?: boolean;
  readonly registry?: string;
  readonly npm?: NpmRunner;
  /** Plik blokady; domyślnie dołączony `tools-lock.json`. */
  readonly lockPath?: string;
}

/** Wynik instalacji. */
interface InstallResult {
  readonly ok: boolean;
  readonly mode: "pinned" | "no checksums" | "none";
  readonly dir: string;
  readonly log: string;
  readonly remedy?: string;
}

/**
 * Instaluje narzędzia przeglądarki w katalogu danych. Tryb przypięty kopiuje blokadę z sumami kontrolnymi i wykonuje
 * `npm ci --ignore-scripts`; tryb `noLock` wykonuje `npm install --ignore-scripts` z jawnie wskazanym rejestrem https.
 * Katalog niebędący katalogiem narzędzi jest odrzucany, a po instalacji prawa zapisu grupy i innych są odbierane.
 */
function installTools(env: ToolsEnvironment, options: InstallOptions = {}): InstallResult {
  const dir = toolsDir(env);
  const fail = (log: string, remedy: string, mode: InstallResult["mode"] = "none"): InstallResult => ({ ok: false, mode, dir, log, remedy });
  if (options.noLock === true) {
    if (options.registry === undefined) return fail("", "no registry was named for an install without checksums");
    const bad = registryProblem(options.registry);
    if (bad !== null) return fail("", bad);
  }
  if (!toolsDirIsOursOrEmpty(dir)) return fail("", dir + " already holds something that is not a tools folder (no " + TOOLS_PACKAGE_NAME + " package.json): move it away, then install again");
  for (const name of ["package-lock.json", "npm-shrinkwrap.json", ".npmrc"]) rmSync(join(dir, name), { force: true });
  const modules = join(dir, "node_modules");
  if (existsSync(modules) && executedPlaces(env).filter((place) => place === modules || place.startsWith(modules + sep)).some((place) => filePrivateProblem(place, env) !== null)) rmSync(modules, { recursive: true, force: true });
  try {
    mkdirSync(dir, { recursive: true, mode: 0o755 });
    chmodSync(dir, 0o755);
    writeFileSync(join(dir, "package.json"), JSON.stringify(toolsManifest(), null, 2) + "\n");
  } catch (error) {
    return fail(String((error as Error).message), "the install cannot write " + dir + " (" + ((error as NodeJS.ErrnoException).code ?? "error") + "): check that this folder and the ones above it are yours and writable");
  }
  if (platformOf(env) === "win32" && /[&|<>^%!"`\r\n]/.test(dir)) return fail("refusing to install into " + dir, "the path of the tools folder holds characters cmd.exe would interpret");
  const npm = options.npm ?? defaultNpm;
  const held = options.noLock === true ? ["--registry=" + options.registry, "--@playwright:registry=" + options.registry, "--workspaces=false"] : [];
  let log = "";
  const run = (args: readonly string[]): boolean => {
    const result = npm([...args, ...held], dir);
    log += (log === "" ? "" : "\n--- npm " + args[0] + " ---\n") + result.stdout + result.stderr + (result.error ?? "");
    return result.status === 0;
  };
  const mode: InstallResult["mode"] = options.noLock === true ? "no checksums" : "pinned";
  if (mode === "pinned") {
    try {
      copyFileSync(options.lockPath ?? toolsLockPath(), join(dir, "package-lock.json"));
    } catch (error) {
      return fail("the bundled tools-lock.json is missing or unreadable (" + (error as Error).message + ")", "restore the bundled lock file, then install again", mode);
    }
  }
  const ok = run(mode === "pinned" ? ["ci", "--no-audit", "--no-fund", "--ignore-scripts"] : ["install", "--no-audit", "--no-fund", "--ignore-scripts"]);
  if (!ok) return fail(log, "npm did not finish; read the log, fix the cause (registry, network, disk), then install again", mode);
  if (!existsSync(join(modules, "@playwright", "mcp", "cli.js"))) return fail(log, "the browser server was not installed", mode);
  writeStandInPackages(modules);
  tightenToolsDir(dir);
  return { ok: true, mode, dir, log };
}

export {
  ABSENT_OPTIONAL_PACKAGES,
  PLAYWRIGHT_MCP_VERSION,
  PLAYWRIGHT_PIN,
  TOOLS_PACKAGE_NAME,
  ToolsRefusal,
  browserProblem,
  browserSelection,
  browsersDir,
  cacheDir,
  dirNotPrivateProblem,
  installTools,
  makeLaunchDir,
  mcpCliPath,
  ownBrowsersPath,
  registryProblem,
  tightenToolsDir,
  toolsDir,
  toolsDirIsOursOrEmpty,
  toolsLockPath,
  toolsManifest,
  toolsProblem,
  writeStandInPackages,
};
export type { BrowserSelection, InstallOptions, InstallResult, LaunchDir, NpmResult, NpmRunner, ToolsEnvironment };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
