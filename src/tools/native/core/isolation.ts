// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: isolation (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł izoluje procesy potomne w osobnej przestrzeni nazw montowań, tak aby
//   katalogi stanu Operatora pozostawały dla nich niedostępne. Dobiera dostępny mechanizm izolacji,
//   składa polecenie uruchamiane w izolacji oraz przeprowadza jednorazowe samosprawdzenie
//   potwierdzające, że przesłonięte ścieżki są niewidoczne dla procesu izolowanego.
// Zależności: moduły środowiska uruchomieniowego `node:child_process`, `node:fs` i `node:path` oraz
//   źródło zmiennych środowiskowych z modułu ustawień.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { spawn } from "node:child_process";
import { accessSync, constants, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { EnvSource } from "./settings.ts";

/** Zmienna Operatora z programem izolacji (`unshare` albo `bwrap`, nazwa albo ścieżka); bez niej rdzeń próbuje obu po kolei. */
const ISOLATION_PROGRAM_VARIABLE = "DANACO_TOOLS_CORE_ISOLATION_PROGRAM";
const PROBE_MARKER = "isolation-probe.marker";
const PROBE_TIMEOUT_MS = 5000;
const REASON_MAX = 200;
/** Katalogi programów systemowych; ścieżka `PATH` wywołania nie wpływa na wybór programów izolacji. */
const SYSTEM_DIRECTORIES: readonly string[] = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
/** Przesłania wskazane ścieżki, zdejmuje uprawnienia przestrzeni nazw i zastępuje się poleceniem (ten sam PID i sygnały). */
const UNSHARE_SCRIPT = [
  "mount=$1; setpriv=$2; n=$3; shift 3",
  'while [ "$n" -gt 0 ]; do',
  '  if [ -d "$1" ]; then "$mount" -t tmpfs -o mode=0700 tmpfs "$1" || exit 126',
  '  elif [ -e "$1" ]; then "$mount" --bind /dev/null "$1" || exit 126; fi',
  "  shift; n=$((n - 1))",
  "done",
  'exec "$setpriv" --bounding-set=-all --inh-caps=-all --ambient-caps=-all -- "$@"',
].join("\n");

/** Mechanizm izolacji procesu potomnego: polecenie `unshare` albo `bwrap`. */
type Mechanism = "unshare" | "bwrap";

/** Wynik samosprawdzenia izolacji procesów potomnych. */
interface IsolationStatus {
  state: "available" | "unavailable";
  mechanism: Mechanism | null;
  reason: string;
  hidden: string[];
}

/** Opcje izolacji: źródło zmiennych środowiskowych, dostawca listy przesłanianych ścieżek oraz katalog samosprawdzenia. */
interface IsolationOptions {
  env: EnvSource;
  hidden: () => readonly string[];
  /** Istniejący katalog z listy `hidden` na znacznik samosprawdzenia. */
  probeDirectory: string;
}

interface Candidate {
  mechanism: Mechanism;
  program: string;
}

function kindOf(path: string): "directory" | "file" | null {
  try {
    return statSync(path).isDirectory() ? "directory" : "file";
  } catch {
    return null;
  }
}

/** Ścieżka bezwzględna programu systemowego albo `null`; nazwa ze ścieżką jest zwracana bez zmian. */
function systemProgram(name: string): string | null {
  if (name.includes("/")) return name;
  for (const directory of SYSTEM_DIRECTORIES) {
    try {
      accessSync(join(directory, name), constants.X_OK);
      return join(directory, name);
    } catch {
      continue;
    }
  }
  return null;
}

/** Argumenty `bwrap`: katalog przesłania pusty system plików w pamięci, plik `/dev/null`. */
function hideArguments(paths: readonly string[]): string[] {
  const args: string[] = [];
  for (const path of paths) {
    const kind = kindOf(path);
    if (kind === "directory") args.push("--tmpfs", path);
    else if (kind === "file") args.push("--ro-bind", "/dev/null", path);
  }
  return args;
}

function candidatesOf(env: EnvSource): Candidate[] {
  const chosen = (env[ISOLATION_PROGRAM_VARIABLE] ?? "").trim();
  if (chosen !== "") return [{ mechanism: basename(chosen) === "bwrap" ? "bwrap" : "unshare", program: chosen }];
  return [
    { mechanism: "unshare", program: "unshare" },
    { mechanism: "bwrap", program: "bwrap" },
  ];
}

/** Polecenie w przestrzeni nazw montowań z przesłoniętymi ścieżkami albo przyczyna, dla której mechanizmu nie da się złożyć. */
function isolatedCommand(candidate: Candidate, hidden: readonly string[], argv: readonly string[]): string[] | string {
  const program = systemProgram(candidate.program);
  if (program === null) return "brak programu " + candidate.program;
  if (candidate.mechanism === "bwrap") return [program, "--dev-bind", "/", "/", ...hideArguments(hidden), "--", ...argv];
  const tools = { sh: systemProgram("sh"), mount: systemProgram("mount"), setpriv: systemProgram("setpriv") };
  const missing = Object.entries(tools).find(([, path]) => path === null);
  if (missing !== undefined) return "brak programu " + missing[0];
  const identity = ["--map-user=" + String(process.getuid?.() ?? 0), "--map-group=" + String(process.getgid?.() ?? 0)];
  return [program, "--user", ...identity, "--mount", "--keep-caps", "--", String(tools.sh), "-c", UNSHARE_SCRIPT, "sh", String(tools.mount), String(tools.setpriv), String(hidden.length), ...hidden, ...argv];
}

function unavailable(reasons: readonly string[]): IsolationStatus {
  return { state: "unavailable", mechanism: null, reason: reasons.join("; ").replace(/\s+/g, " ").trim().slice(0, REASON_MAX), hidden: [] };
}

/** Izolacja procesów potomnych przestrzenią nazw montowań: katalogi stanu Operatora są dla procesu niedostępne. */
class Isolation {
  readonly #options: IsolationOptions;
  #status: IsolationStatus | null = null;
  #chosen: Candidate | null = null;
  #probe: Promise<IsolationStatus> | null = null;

  constructor(options: IsolationOptions) {
    this.#options = options;
  }

  /** Zwraca wynik ostatniego samosprawdzenia izolacji albo `null`, gdy samosprawdzenie jeszcze nie zapadło. */
  current(): IsolationStatus | null {
    return this.#status;
  }

  /** Samosprawdzenie wykonywane raz: znacznik w katalogu przesłoniętym musi być niewidoczny dla procesu izolowanego. */
  ready(): Promise<IsolationStatus> {
    this.#probe ??= this.#check().then((status) => (this.#status = status));
    return this.#probe;
  }

  /** Polecenie w izolacji; bez działającej izolacji zwraca polecenie bez zmian. */
  wrap(argv: readonly string[]): string[] {
    if (this.#chosen === null) return [...argv];
    const command = isolatedCommand(this.#chosen, this.#options.hidden(), argv);
    return typeof command === "string" ? [...argv] : command;
  }

  async #check(): Promise<IsolationStatus> {
    const marker = join(this.#options.probeDirectory, PROBE_MARKER);
    try {
      writeFileSync(marker, "", { mode: 0o600 });
    } catch (failure) {
      return unavailable(["znacznik samosprawdzenia: " + (failure as Error).message]);
    }
    const reasons: string[] = [];
    for (const candidate of candidatesOf(this.#options.env)) {
      const reason = await this.#try(candidate, marker);
      if (reason === null) {
        this.#chosen = candidate;
        return { state: "available", mechanism: candidate.mechanism, reason: "", hidden: [...this.#options.hidden()] };
      }
      reasons.push(reason);
    }
    return unavailable(reasons);
  }

  /** Sprawdzenie jednym mechanizmem; `null` oznacza powodzenie, tekst przyczynę niepowodzenia. */
  #try(candidate: Candidate, marker: string): Promise<string | null> {
    const command = isolatedCommand(candidate, [this.#options.probeDirectory], [systemProgram("sh") ?? "/bin/sh", "-c", 'test ! -e "$1"', "sh", marker]);
    if (typeof command === "string") return Promise.resolve(candidate.mechanism + ": " + command);
    return new Promise((resolve) => {
      let errors = "";
      const child = spawn(command[0] as string, command.slice(1), { stdio: ["ignore", "ignore", "pipe"], timeout: PROBE_TIMEOUT_MS });
      child.stderr?.on("data", (chunk: Buffer) => (errors += chunk.toString("utf8")));
      child.on("error", (failure) => resolve(candidate.mechanism + ": " + failure.message));
      child.on("close", (code) => resolve(code === 0 ? null : candidate.mechanism + ": kod " + String(code) + (errors === "" ? "" : ": " + errors)));
    });
  }
}

export { ISOLATION_PROGRAM_VARIABLE, Isolation, hideArguments, isolatedCommand, systemProgram };
export type { IsolationStatus, IsolationOptions, Mechanism };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
