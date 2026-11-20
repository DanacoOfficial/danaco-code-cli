// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: disk-guard (sektor guardów hooków Danaco Code).
// Odpowiedzialność: moduł stanowi guard dysku systemowego, uruchamiany w hooku PreToolUse
//   (grupa GUARD). Odmawia zapisu na urządzeniu katalogu `/` poza ścieżkami dozwolonymi.
//   O położeniu ścieżki rozstrzyga tablica montowań, a nie sama ścieżka; guard pozostaje
//   nieaktywny tam, gdzie dysk danych nie jest osobnym systemem plików. Opisy celów są
//   formułowane w języku polskim, ponieważ trafiają dosłownie do komunikatu dla odbiorcy.
// Zależności: moduł konfiguracji zmiennych środowiskowych, warstwa uruchomienia hooków,
//   moduły formatowania i ścieżek zgodnych z Pythonem oraz wspólna warstwa guardów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { isServerProfile } from "../../../config/profile.ts";
import { answered, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import { pythonSplit, pythonStrip, pythonStripChars } from "../python-format.ts";
import { joinPath, normalizePath } from "../python-path.ts";
import { WARNING_PREFIX, degradedDecision, hostRoots, rulesRelativePath } from "./host-slots.ts";
import {
  commandOfTool,
  decisionOutput,
  directoryName,
  eventParts,
  lastPart,
  nodeGuardSystem,
  properCommand,
  pyFullMatch,
  pyMatch,
  pyRe,
  segments,
  stripTrailingSlashes,
  withoutHeredoc,
} from "./secrets-guard.ts";
import type { GuardContext, GuardHookDeps, GuardVerdict } from "./secrets-guard.ts";

/**
 * Grupa zmiennych WORK: `DANACO_WORK_MOUNTINFO` wskazuje plik tablicy montowań zamiast `/proc`.
 */
const WORK_MOUNTS = defineGroup("WORK", {
  MOUNTINFO: { kind: "optional" },
});
/** Domyślna tablica montowań procesu. */
const DEFAULT_MOUNTINFO = "/proc/self/mountinfo";
/** Na dysku systemowym wolno zapisywać tylko tutaj (każdym sposobem). */
const ALLOWED: readonly string[] = ["/etc", "/usr/local/sbin", "/usr/local/bin"];
/** Drobny tekst (przekierowanie, tee, narzędzie Write) wolno też zapisać w konfiguracji roota. */
const ALLOWED_TEXT: readonly string[] = [
  ...ALLOWED, "/root/.ssh", "/root/.config", "/root/.bashrc", "/root/.profile", "/var/spool/cron",
];
/** Dodatkowy punkt montowania dysku danych, rozpoznawany wyłącznie w profilu `server`. */
const SERVER_PROFILE_EXTRA_ROOT = "/danaco";

/**
 * Zwraca punkty montowania dysku danych: sloty `DANACO_HOST_*_ROOT` (w profilu `server` także
 * wartości historyczne). Pusta lista oznacza brak infrastruktury, więc guard pozostaje nieaktywny.
 */
function dataRoots(env: EnvSource): readonly string[] {
  const roots = hostRoots(env);
  return isServerProfile({ env }) ? [...roots, SERVER_PROFILE_EXTRA_ROOT] : roots;
}

/** Montowanie: punkt montowania i urządzenie `major:minor`. */
type Mount = readonly [string, string];

/** Kontekst guardu dysku: kontekst guardu i opcjonalna tablica montowań (testy). */
interface DiskContext extends GuardContext {
  mounts?: readonly Mount[];
}

/** Odczytane tablice montowań według kontekstu (odczyt raz na kontekst, jak raz na proces). */
const MOUNT_CACHE = new WeakMap<DiskContext, readonly Mount[]>();
/** Znak zapisany ósemkowo w tablicy montowań (`\040`). */
const OCTAL_ESCAPE = /\\([0-7]{3})/g;

/** Analizuje treść tablicy montowań na listę (punkt montowania, urządzenie). */
function parseMountinfo(text: string): Mount[] {
  const result: Mount[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const fields = pythonSplit(line);
    if (fields.length < 5) continue;
    const point = (fields[4] ?? "").replace(OCTAL_ESCAPE, (_, digits: string) => String.fromCharCode(parseInt(digits, 8)));
    result.push([point, fields[2] ?? ""]);
  }
  return result;
}

/**
 * Zwraca tablicę montowań: podaną w kontekście albo odczytaną z pliku; błąd odczytu zgłasza
 * wyjątek.
 */
function mountTable(context: DiskContext): readonly Mount[] {
  if (context.mounts !== undefined) return context.mounts;
  const cached = MOUNT_CACHE.get(context);
  if (cached !== undefined) return cached;
  const source = readGroup(WORK_MOUNTS, context.env).MOUNTINFO || DEFAULT_MOUNTINFO;
  const table = parseMountinfo(context.system.readText(source));
  MOUNT_CACHE.set(context, table);
  return table;
}

/** Zwraca urządzenie najgłębszego montowania obejmującego ścieżkę (ostatnie wygrywa). */
function deviceOf(path: string, context: DiskContext): string | null {
  let best: string | null = null;
  let length = -1;
  for (const [point, device] of mountTable(context)) {
    if (path === point || point === "/" || path.startsWith(stripTrailingSlashes(point) + "/")) {
      if (point.length >= length) {
        best = device;
        length = point.length;
      }
    }
  }
  return best;
}

/** Zwraca punkt montowania dysku danych tego serwera (do podpowiedzi). */
function dataRoot(context: DiskContext): string {
  const mounted = mountTable(context).map(([point]) => point);
  const roots = dataRoots(context.env);
  for (const root of roots) if (mounted.includes(root)) return root;
  return roots[0] ?? "";
}

/** Zwraca plik zasad z sekcją „Dysk systemowy (/)”. */
function rulesFile(context: DiskContext): string {
  const root = dataRoot(context);
  const candidates = ["/etc/danaco/rules/server.md"];
  const relative = rulesRelativePath(context.env);
  if (root !== "" && relative !== "") candidates.push(`${root}/${relative}`);
  for (const path of candidates) if (context.system.isFile(path)) return path;
  return candidates[1] ?? candidates[0] ?? "";
}

/** Czy guard działa: katalog główny danych jest osobnym dyskiem. */
function guardActive(context: DiskContext): boolean {
  const root = deviceOf("/", context);
  const roots = dataRoots(context.env);
  const data = mountTable(context).filter(([point]) => roots.includes(point)).map(([, device]) => device);
  return Boolean(root && data.length > 0 && data[data.length - 1] !== root);
}

/** Czy ścieżka leży na urządzeniu katalogu `/`. */
function onSystemDisk(path: string, context: DiskContext): boolean {
  return deviceOf(path, context) === deviceOf("/", context);
}

/** Czy ścieżka jest jednym z przedrostków albo leży pod nim. */
function under(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => path === prefix || path.startsWith(prefix + "/"));
}

/** Adres `konto@host:` w argumencie. */
const REMOTE_TARGET = pyRe(String.raw`^[\w.-]+@[\w.-]+:`);
/** Zmienna `${N}` albo `$N` w argumencie. */
const VARIABLE = pyRe(String.raw`\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)`, "g");

function expandValue(argument: string, cwd: string, context: DiskContext): string | null {
  let arg = pythonStripChars(pythonStrip(argument), "'\"");
  if (!arg || arg.startsWith("-") || arg.includes("://") || pyMatch(REMOTE_TARGET, arg)) return null;
  if (arg === "~" || arg.startsWith("~/")) arg = (context.env["HOME"] ?? "") + arg.slice(1);
  arg = arg.replace(VARIABLE, (_match: string, braced?: string, plain?: string) => context.env[braced || plain || ""] ?? "\x00");
  if (arg.includes("\x00") || arg.includes("$") || arg.includes("`") || arg.includes("*")) return null;
  if (!arg.startsWith("/")) {
    if (!cwd) return null;
    arg = joinPath(cwd, arg);
  }
  return normalizePath(arg);
}

/** Zwraca podpowiedź właściwego miejsca dla celu na dysku systemowym. */
function hint(path: string, context: DiskContext): string {
  const account = context.env["USER"] || context.env["LOGNAME"] || "<konto>";
  const data = dataRoot(context);
  const msg = (key: string, values: Record<string, string>): string => context.messages.text(key, values);
  if (under(path, ["/opt", "/usr"])) return msg("guard.disk.hint_programs", { data });
  if (under(path, ["/var/lib", "/var/www", "/srv", "/var/opt"])) return msg("guard.disk.hint_services", { data });
  if (under(path, ["/var/cache"])) return msg("guard.disk.hint_cache", { data });
  if (under(path, ["/var/log"])) return msg("guard.disk.hint_logs", { data });
  return msg("guard.disk.hint_default", { data, account });
}

/** Zwraca odmowę zapisu celu na dysku systemowym albo `null`. */
function verdict(target: string, description: string, context: DiskContext, text = false): GuardVerdict | null {
  const allowed = text ? ALLOWED_TEXT : ALLOWED;
  if (under(target, allowed) || !onSystemDisk(target, context)) return null;
  return [
    "deny",
    context.messages.text("guard.disk.verdict", {
      description,
      target,
      allowed: ALLOWED.join(", "),
      data: dataRoot(context),
      hint: hint(target, context),
      rules: rulesFile(context),
    }),
  ];
}

/** Nazwy programu pip. */
const PIP: ReadonlySet<string> = new Set(["pip", "pip3"]);
/** Menedżery pakietów JavaScript. */
const JS_PACKAGE_MANAGERS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn", "bun"]);
/** Podpolecenia instalacji zależności JavaScript. */
const JS_INSTALLS: ReadonlySet<string> = new Set(["install", "i", "ci", "add"]);
/** Narzędzia budowy. */
const BUILD_TOOLS: ReadonlySet<string> = new Set(["make", "cmake", "ninja", "meson"]);
/** Interpreter Pythona po nazwie. */
const PYTHON_NAME = pyRe(String.raw`^python[0-9.]*$`);
/** Przekierowanie wyjścia jako słowo. */
const REDIRECT_WORD = pyRe(String.raw`^(\d*|&)>>?(.*)$`);
/** Początek przekierowania wyjścia. */
const REDIRECT_START = pyRe(String.raw`^(\d*|&)>`);
/** Skupione opcje krótkie z `g` (instalacja globalna). */
const GLOBAL_SHORT = pyRe(String.raw`-[a-zA-Z]*g[a-zA-Z]*`);
/** Przedrostek npm w zmiennej środowiska przed poleceniem. */
const NPM_PREFIX_VARIABLE = pyRe(String.raw`^(?:npm_config_prefix|NPM_CONFIG_PREFIX)=(.+)$`);
/** Skupione opcje curl z `O` (zapis pod nazwą zdalną). */
const CURL_REMOTE_NAME = pyRe(String.raw`^-[a-zA-Z]*O[a-zA-Z]*$`);
/** Skupione opcje krótkie tar. */
const TAR_SHORT_OPTIONS = pyRe(String.raw`^-[A-Za-z]+$`);

/** Cel zapisu: ścieżka, opis i czy to drobny tekst. */
type WriteTarget = [string, string, boolean];

/** Zwraca wartość opcji w postaci `-o X`, `--opcja X`, `--opcja=X` albo `-oX`. */
function optionValue(words: string[], names: readonly string[]): string | null {
  for (let index = 0; index < words.length; index++) {
    const word = words[index] ?? "";
    for (const name of names) {
      if (word === name && index + 1 < words.length) return words[index + 1] ?? "";
      if (name.startsWith("--") && word.startsWith(name + "=")) return word.slice(name.length + 1);
      if (!name.startsWith("--") && name.length === 2 && word.startsWith(name) && word.length > 2 && !word.startsWith("--"))
        return word.slice(2);
    }
  }
  return null;
}

/** Zwraca argumenty pozycyjne z pominięciem opcji i wartości opcji podanych w `withValue`. */
function positional(words: string[], withValue: readonly string[] = []): string[] {
  const result: string[] = [];
  let index = 0;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (withValue.includes(word)) {
      index += 2;
      continue;
    }
    if (!word.startsWith("-")) result.push(word);
    index++;
  }
  return result;
}

/** Czy `npm`, `pnpm` albo `bun` instaluje globalnie. */
function globalJs(rest: string[]): boolean {
  for (let index = 0; index < rest.length; index++) {
    const word = rest[index] ?? "";
    if (word === "--global" || word === "--location=global" || pyFullMatch(GLOBAL_SHORT, word)) return true;
    if (word === "--location" && rest[index + 1] === "global") return true;
  }
  return false;
}

/** Zwraca wartość `npm_config_prefix=…` podanego przed poleceniem albo `null`. */
function prefixVariable(words: string[]): string | null {
  for (const word of words) {
    const found = pyMatch(NPM_PREFIX_VARIABLE, word);
    if (found) return found[1] ?? "";
  }
  return null;
}

/** Zwraca tryb tar: pierwszy argument bez minusa i litery opcji krótkich. */
function tarMode(rest: string[]): string {
  const first = rest.length > 0 && !(rest[0] ?? "").startsWith("-") ? (rest[0] ?? "") : "";
  return first + rest.filter((word) => pyMatch(TAR_SHORT_OPTIONS, word)).map((word) => word.slice(1)).join("");
}

/** Opcje `cp`, `mv`, `rsync`, `install`, `scp` z wartością. */
const COPY_OPTIONS = ["-t", "--target-directory", "-m", "--mode", "-o", "--owner", "-g", "--group", "-e", "--exclude", "--include"];
/** Opcje `mkdir`, `touch`, `mkfifo`, `mknod`, `truncate` z wartością. */
const CREATE_OPTIONS = ["-m", "--mode", "-r", "--reference", "-d", "--date", "-t", "-s", "--size", "-Z", "--context"];
/** Opcje `git clone` z wartością. */
const CLONE_OPTIONS = ["-b", "--branch", "--depth", "-o", "--origin", "-c", "--config", "--reference", "--filter", "-j", "--jobs"];

/** Zwraca cele zapisu jednego polecenia (przekierowania i argumenty programów zapisujących). */
function writeTargets(input: string[], cwd: string, context: DiskContext): WriteTarget[] {
  const targets: WriteTarget[] = [];
  const cleaned: string[] = [];
  let index = 0;
  while (index < input.length) {
    const word = input[index] ?? "";
    const found = pyMatch(REDIRECT_WORD, word);
    if (found && !(found[2] ?? "").startsWith("&")) {
      const tail = found[2] ?? "";
      const target = tail || (index + 1 < input.length ? (input[index + 1] ?? "") : "");
      if (!tail) index++;
      const path = expandValue(target, cwd, context);
      if (path) targets.push([path, "przekierowanie wyjścia", true]);
      index++;
      continue;
    }
    cleaned.push(word);
    index++;
  }
  const words = properCommand(cleaned);
  if (words.length === 0) return targets;
  let name = lastPart(words[0] ?? "");
  let rest = words.slice(1);
  const add = (argument: string | null | undefined, description: string, text = false): void => {
    if (argument === null || argument === undefined) return;
    const path = expandValue(argument, cwd, context);
    if (path) targets.push([path, description, text]);
  };
  if (pyMatch(PYTHON_NAME, name) && rest.length >= 2 && rest[0] === "-m" && PIP.has(rest[1] ?? "")) {
    name = "pip";
    rest = rest.slice(2);
  }
  if (name === "uv" && rest[0] === "pip") {
    name = "pip";
    rest = rest.slice(1);
  }
  if (name === "tee") {
    for (const arg of positional(rest)) add(arg, "tee", true);
  } else if (["cp", "mv", "rsync", "install", "scp"].includes(name)) {
    let target = optionValue(rest, ["-t", "--target-directory"]);
    const args = positional(rest, COPY_OPTIONS);
    if (target === null && args.length >= 2) target = args[args.length - 1] ?? "";
    add(target, name);
  } else if (["mkdir", "touch", "mkfifo", "mknod", "truncate"].includes(name)) {
    for (const arg of positional(rest, CREATE_OPTIONS)) add(arg, name);
  } else if (name === "ln") {
    const args = positional(rest, ["-t", "--target-directory", "-S", "--suffix"]);
    add(optionValue(rest, ["-t", "--target-directory"]) || (args.length > 0 ? (args[args.length - 1] ?? "") : null), "ln");
  } else if (name === "dd") {
    for (const arg of rest) if (arg.startsWith("of=")) add(arg.slice(3), "dd");
  } else if (name === "curl") {
    const output = optionValue(rest, ["-o", "--output"]);
    const directory = optionValue(rest, ["--output-dir"]);
    const remoteName = (word: string): boolean =>
      ["-O", "--remote-name", "--remote-name-all", "-J"].includes(word) || pyMatch(CURL_REMOTE_NAME, word) !== null;
    if (output) add(output, "pobranie (curl)");
    else if (directory) add(directory, "pobranie (curl)");
    else if (rest.some(remoteName)) add(".", "pobranie (curl -O)");
  } else if (name === "wget") {
    const output = optionValue(rest, ["-O", "--output-document"]);
    const directory = optionValue(rest, ["-P", "--directory-prefix"]);
    add(output || directory || ".", "pobranie (wget)");
  } else if (name === "git" && rest.includes("clone")) {
    const args = positional(rest.slice(rest.indexOf("clone") + 1), CLONE_OPTIONS);
    add(args.length >= 2 ? (args[1] ?? "") : ".", "klon repozytorium (git clone)");
  } else if (name === "tar" || name === "bsdtar") {
    const mode = tarMode(rest);
    if (mode.includes("x") || rest.includes("--extract") || rest.includes("--get")) {
      add(optionValue(rest, ["-C", "--directory"]) || ".", "rozpakowanie (tar)");
    } else if (mode.includes("c") || rest.includes("--create")) {
      let file = optionValue(rest, ["-f", "--file"]);
      if (file === null && rest.length > 0 && !(rest[0] ?? "").startsWith("-") && (rest[0] ?? "").includes("f")) {
        const args = positional(rest.slice(1));
        file = args.length > 0 ? (args[0] ?? "") : null;
      }
      if (file && file !== "-") add(file, "archiwum (tar)");
    }
  } else if (name === "unzip") {
    add(optionValue(rest, ["-d"]) || ".", "rozpakowanie (unzip)");
  } else if (["7z", "7za", "7zz"].includes(name) && rest.length > 0 && (rest[0] === "x" || rest[0] === "e")) {
    add(optionValue(rest, ["-o"]) || ".", "rozpakowanie (7z)");
  } else if (name === "pip") {
    const command = rest.length > 0 ? (rest[0] ?? "") : "";
    if (command === "install") {
      if (rest.includes("--break-system-packages"))
        targets.push(["/usr/local/lib/python3", "pip install --break-system-packages (systemowy Python)", false]);
      for (const option of PIP_TARGET_OPTIONS) add(optionValue(rest, option), "instalacja pakietów Pythona");
    } else if (command === "download" || command === "wheel") {
      add(optionValue(rest, ["-d", "--dest", "-w", "--wheel-dir"]) || ".", `pip ${command}`);
    }
  } else if (JS_PACKAGE_MANAGERS.has(name) && rest.length > 0 && JS_INSTALLS.has(rest[0] ?? "")) {
    const prefix = optionValue(rest, ["--prefix", "--dir", "-C"]) || prefixVariable(words);
    if (!globalJs(rest) || prefix) add(prefix || ".", `instalacja zależności (${name} ${rest[0] ?? ""})`);
  } else if (name === "cargo" && rest.length > 0 && ["build", "install", "new", "init", "test", "run"].includes(rest[0] ?? "")) {
    add(rest[0] === "install" ? optionValue(rest, ["--root"]) : optionValue(rest, ["--target-dir"]) || ".", `cargo ${rest[0] ?? ""}`);
  } else if ((name === "hf" || name === "huggingface-cli") && rest.includes("download")) {
    add(optionValue(rest, ["--local-dir"]), "pobranie modelu (hf)");
    add(optionValue(rest, ["--cache-dir"]), "pobranie modelu (hf)");
  } else if (name === "docker" && rest[0] === "save") {
    add(optionValue(rest, ["-o", "--output"]), "docker save");
  } else if (name === "go" && rest[0] === "build") {
    add(optionValue(rest, ["-o"]), "go build");
  } else if (BUILD_TOOLS.has(name)) {
    add(optionValue(rest, ["-C", "-B"]) || ".", `budowa (${name})`);
  }
  return targets;
}

/** Instalatory pakietów Pythona po nazwie pliku (`pip`, `pip3`, `pip3.12`). */
const PIP_NAME = pyRe(String.raw`^pip[0-9.]*$`);
/** Opcje pip zmieniające miejsce instalacji. */
const PIP_TARGET_OPTIONS: readonly (readonly string[])[] = [["-t", "--target"], ["--prefix"], ["--root"]];
/** Opcje pip, przy których nic nie jest instalowane. */
const WITHOUT_INSTALLATION: ReadonlySet<string> = new Set(["--dry-run", "-h", "--help"]);
/** Plik wykonywalny w katalogu środowiska wirtualnego. */
const VENV_BIN = pyRe(String.raw`(^|/)\.?venv[^/]*/bin/`);
/** Zmienna katalogu pipx podana przed poleceniem. */
const PIPX_VARIABLE = pyRe(String.raw`^(?:PIPX_HOME|PIPX_GLOBAL_HOME|PIPX_BIN_DIR|PIPX_GLOBAL_BIN_DIR)=(.+)$`);
/** Podpolecenia pipx instalujące pakiety. */
const PIPX_INSTALLS = ["install", "install-all", "upgrade", "upgrade-all", "inject", "reinstall", "reinstall-all"];

/**
 * Czy polecenie aktywuje środowisko wirtualne (`source …/activate`, `uv venv`, `python -m venv`).
 */
function activatesEnvironment(proper: string[]): boolean {
  if ((proper[0] === "source" || proper[0] === ".") && proper.length > 1 && (proper[1] ?? "").endsWith("activate")) return true;
  const name = proper.length > 0 ? lastPart(proper[0] ?? "") : "";
  return (name === "uv" && proper[1] === "venv" && proper.length >= 2) ||
    (pyMatch(PYTHON_NAME, name) !== null && proper[1] === "-m" && proper[2] === "venv");
}

/**
 * Czy plik wykonywalny leży w środowisku wirtualnym (obok `pyvenv.cfg` albo w katalogu `.venv`).
 */
function fileInEnvironment(path: string, cwd: string, context: DiskContext): boolean {
  if (!path.includes("/")) return false;
  const full = expandValue(path, cwd, context) || path;
  if (VENV_BIN.test(full)) return true;
  return context.system.exists(joinPath(directoryName(directoryName(full)), "pyvenv.cfg"));
}

function pipxDescription(rest: string[], words: string[], context: DiskContext): string | null {
  if (rest.length === 0 || !PIPX_INSTALLS.includes(rest[0] ?? "")) return null;
  if (rest.includes("--global")) return "pipx install --global";
  for (const word of words) {
    const found = pyMatch(PIPX_VARIABLE, word);
    const path = found ? expandValue(found[1] ?? "", context.cwd, context) : null;
    if (found && path && onSystemDisk(path, context) && !under(path, ALLOWED))
      return `pipx install (${(found[0] ?? "").split("=")[0] ?? ""} na dysku systemowym)`;
  }
  return null;
}

/** Błąd odpowiadający `IndexError` Pythona (odwołanie poza listę argumentów). */
class IndexError extends Error {
  override name = "IndexError";
}

/**
 * Zwraca opis instalacji pakietów na dysku systemowym (`npm -g`, `pip` poza środowiskiem, `pipx`)
 * albo `null`.
 */
function globalInstallation(words: string[], cwd: string, context: DiskContext, virtualEnvironment = false): string | null {
  const proper = properCommand(words.filter((word) => !pyMatch(REDIRECT_START, word)));
  if (proper.length === 0) return null;
  const name = lastPart(proper[0] ?? "");
  let rest = proper.slice(1);
  if (JS_PACKAGE_MANAGERS.has(name)) {
    if (name === "yarn" && rest[0] === "global" && (rest[1] === "add" || rest[1] === "upgrade"))
      return `yarn ${rest[0]} ${rest[1]}`;
    const installs = rest.length > 0 && (JS_INSTALLS.has(rest[0] ?? "") || ["update", "up", "upgrade"].includes(rest[0] ?? ""));
    if (installs && globalJs(rest) && !(optionValue(rest, ["--prefix", "--dir", "-C"]) || prefixVariable(words)))
      return `${name} ${rest[0] ?? ""} -g`;
    return null;
  }
  if (pyMatch(PYTHON_NAME, name) !== null && rest.length === 1 && rest[0] === "-m") throw new IndexError("list index out of range");
  const pythonPip = pyMatch(PYTHON_NAME, name) !== null && rest.length > 0 && rest[0] === "-m" && PIP.has(rest[1] ?? "");
  const uvPip = name === "uv" && rest[0] === "pip";
  if (name === "pipx") return pipxDescription(rest, words, context);
  if (!(pyMatch(PIP_NAME, name) || pythonPip || uvPip)) return null;
  if (pythonPip) rest = rest.slice(2);
  if (uvPip) rest = rest.slice(1);
  if (rest.length === 0 || (rest[0] !== "install" && rest[0] !== "sync")) return null;
  if (rest.includes("--break-system-packages") || (uvPip && rest.includes("--system")))
    return "pip install w systemowym Pythonie (--break-system-packages)";
  if (rest.some((word) => WITHOUT_INSTALLATION.has(word)) || PIP_TARGET_OPTIONS.some((option) => optionValue(rest, option)))
    return null;
  if (uvPip || virtualEnvironment) return null;
  if (pyMatch(PIP_NAME, name) && fileInEnvironment(proper[0] ?? "", cwd, context)) return null;
  if (pythonPip && fileInEnvironment(proper[0] ?? "", cwd, context)) return null;
  const sudo = words.slice(0, words.length - proper.length).some((word) => ["sudo", "doas"].includes(lastPart(word)));
  return sudo ? "sudo pip install" : "pip install poza środowiskiem wirtualnym";
}

/** Zwraca komunikat odmowy instalacji pakietów na dysku systemowym. */
function installationMessage(description: string, context: DiskContext): string {
  return context.messages.text("guard.disk.install", { description, rules: rulesFile(context), data: dataRoot(context) });
}

/**
 * Ocenia polecenie powłoki: `cd` zmienia katalog, instalacje i cele zapisu na dysku systemowym są
 * odmową.
 */
function evaluate(command: string, context: DiskContext): GuardVerdict | null {
  if (!guardActive(context)) return null;
  let cwd = context.cwd;
  let virtualEnvironment = Boolean(context.env["VIRTUAL_ENV"]);
  for (const words of segments(withoutHeredoc(command))) {
    const proper = properCommand(words.filter((word) => !pyMatch(REDIRECT_START, word)));
    if (proper[0] === "cd") {
      const target = proper.length > 1 ? (proper[1] ?? "") : (context.env["HOME"] ?? "");
      cwd = expandValue(target, cwd, context) || "";
      continue;
    }
    const global = globalInstallation(words, cwd, context, virtualEnvironment);
    if (global) return ["deny", installationMessage(global, context)];
    if (activatesEnvironment(proper)) virtualEnvironment = true;
    for (const [path, description, text] of writeTargets(words, cwd, context)) {
      const result = verdict(path, description, context, text);
      if (result) return result;
    }
  }
  return null;
}

/** Ocenia zapis pliku narzędziem (Write i pola ścieżek narzędzi MCP). */
function evaluateFileWrite(path: string, context: DiskContext): GuardVerdict | null {
  if (!guardActive(context)) return null;
  const target = expandValue(path, context.cwd, context);
  return target ? verdict(target, "Zapis pliku (Write)", context, true) : null;
}

/** Pola wejścia narzędzia oceniane jako ścieżka zapisu. */
const WRITE_FIELDS = ["file_path", "notebook_path", "results_dir", "output", "out"];

/** Zależności hooka guardu dysku: zależności guardu i opcjonalna tablica montowań. */
interface DiskGuardDeps extends GuardHookDeps {
  mounts?: readonly Mount[];
}

/**
 * Uruchamia guard dysku dla zdarzenia PreToolUse. Usterka oceny (na przykład brak tablicy
 * montowań) przepuszcza polecenie bez dodatkowej treści.
 */
function diskGuardHook(event: unknown, deps: DiskGuardDeps): HookRun {
  let result: GuardVerdict | null = null;
  try {
    const [tool, input, base] = eventParts(event, deps);
    const context: DiskContext = deps.mounts === undefined ? base : { ...base, mounts: deps.mounts };
    const command = commandOfTool(tool, input);
    if (command !== null) result = evaluate(command, context);
    if (result === null) {
      for (const field of WRITE_FIELDS) {
        const target = input[field];
        if (typeof target === "string" && target) {
          result = evaluateFileWrite(target, context);
          if (result) break;
        }
      }
    }
    if (result === null) return passed();
  } catch {
    return passed();
  }
  const [decision, reason] = result;
  const text = deps.messages.text("guard.disk.prefix", { reason });
  if (degradedDecision(decision, deps.env) !== decision) return answered({ systemMessage: WARNING_PREFIX + text });
  return answered(decisionOutput(decision, text));
}

/**
 * Wiąże ocenę polecenia i zapisu pliku z zależnościami; tablica montowań jest czytana raz (przy
 * pierwszej potrzebie), a nieudany odczyt jest ponawiany przy następnym wywołaniu.
 */
function bindDiskGuard(deps: DiskGuardDeps): {
  evaluate(command: string, cwd: string): GuardVerdict | null;
  evaluateFileWrite(path: string, cwd: string): GuardVerdict | null;
} {
  const system = deps.system ?? nodeGuardSystem();
  let mounts = deps.mounts;
  const context = (cwd: string): DiskContext => {
    const base: DiskContext = { messages: deps.messages, env: deps.env, system, cwd };
    mounts ??= mountTable(base);
    return { ...base, mounts };
  };
  return {
    evaluate: (command, cwd) => evaluate(command, context(cwd)),
    evaluateFileWrite: (path, cwd) => evaluateFileWrite(path, context(cwd)),
  };
}

export {
  IndexError,
  WORK_MOUNTS,
  ALLOWED,
  ALLOWED_TEXT,
  dataRoots,
  parseMountinfo,
  mountTable,
  deviceOf,
  dataRoot,
  rulesFile,
  guardActive,
  onSystemDisk,
  under,
  expandValue,
  hint,
  verdict,
  optionValue,
  positional,
  globalJs,
  writeTargets,
  activatesEnvironment,
  fileInEnvironment,
  globalInstallation,
  installationMessage,
  evaluate,
  evaluateFileWrite,
  diskGuardHook,
  bindDiskGuard,
};
export type { Mount, DiskContext, WriteTarget, DiskGuardDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
