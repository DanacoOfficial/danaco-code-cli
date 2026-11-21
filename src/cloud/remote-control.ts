// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/remote-control (sektor cloud Danaco Code).
// Odpowiedzialność: moduł steruje trybem pracy w tle na urządzeniu użytkownika, który umożliwia zdalne
//   uruchamianie i prowadzenie sesji, na przykład z telefonu. Moduł odczytuje flagi `--remote-control [nazwa]`
//   (z aliasem `--rc`) i `--remote-control-session-name-prefix`, udostępnia włączenie, wyłączenie i stan
//   trybu wspólne dla flagi i polecenia `/remote-control`, uruchamia podpolecenie `remote-control` oraz
//   publikuje w bramie listę sesji lokalnych, które telefon może przejąć.
// Zależności: moduły cloud/device, cloud/io, cloud/args i cloud/runtime, konfiguracja sesji Code CLI oraz
//   moduł node:fs.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readdirSync } from "node:fs";
import type { EnvSource } from "../config/env.ts";
import { readEngineKeys } from "../engine/keys.ts";
import { readSession, sessionPlace } from "../session/locate.ts";
import { splitFlag, valueOf } from "./args.ts";
import type { LocalSessionSummary } from "./contract.ts";
import { deviceName, runDeviceChannel, startDeviceChannel } from "./device.ts";
import type { DeviceHandle } from "./device.ts";
import { failure, processAbort } from "./io.ts";
import type { LaunchIo } from "./io.ts";
import { cloudRuntime } from "./runtime.ts";
import type { CloudRuntime } from "./runtime.ts";

/** Interfejs opisuje flagi sterowania zdalnego odczytane z wiersza poleceń. */
interface RemoteControlFlags {
  /** Wartość `true` oznacza flagę bez nazwy; tekst zawiera nazwę urządzenia. */
  readonly remoteControl: string | true | undefined;
  readonly prefix: string | undefined;
}

/** Interfejs opisuje opcje podpolecenia `remote-control`. */
interface RemoteControlArgs {
  readonly name: string | undefined;
  readonly prefix: string | undefined;
  readonly cwd: string | undefined;
}

/** Stała zawiera liczbę sesji lokalnych publikowanych w bramie. */
const PUBLISHED_SESSIONS = 20;

/** Stała zawiera czas ważności odczytu listy sesji lokalnych w milisekundach. */
const SESSIONS_CACHE_MS = 60000;

/** Funkcja wyodrębnia flagi sterowania zdalnego z argumentów i zwraca pozostałe argumenty razem z odczytanymi flagami. */
function extractRemoteControlFlags(argv: readonly string[]): { argv: string[]; flags: RemoteControlFlags } {
  if (argv[0] === "remote-control") return { argv: [...argv], flags: { remoteControl: undefined, prefix: undefined } };
  const rest: string[] = [];
  let remoteControl: string | true | undefined;
  let prefix: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    const { name, inline } = splitFlag(arg);
    if (name === "--remote-control" || name === "--rc") {
      const read = valueOf(argv, index, inline);
      remoteControl = read.value ?? true;
      index = read.last;
    } else if (name === "--remote-control-session-name-prefix") {
      const read = valueOf(argv, index, inline);
      prefix = read.value;
      index = read.last;
    } else rest.push(arg);
  }
  return { argv: rest, flags: { remoteControl, prefix } };
}

/** Funkcja odczytuje opcje podpolecenia `remote-control` z argumentów następujących po nazwie podpolecenia. */
function parseRemoteControlArgs(argv: readonly string[]): RemoteControlArgs {
  let name: string | undefined;
  let prefix: string | undefined;
  let cwd: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    const { name: flag, inline } = splitFlag(arg);
    if (flag === "--remote-control-session-name-prefix" || flag === "--prefix") {
      const read = valueOf(argv, index, inline);
      prefix = read.value;
      index = read.last;
    } else if (flag === "--cwd") {
      const read = valueOf(argv, index, inline);
      cwd = read.value;
      index = read.last;
    } else if (!arg.startsWith("-") && name === undefined) name = arg;
  }
  return { name, prefix, cwd };
}

/** Funkcja tworzy dostawcę streszczeń sesji lokalnych z krótkotrwałym zapamiętaniem odczytu. */
function localSessionProvider(env: EnvSource): () => LocalSessionSummary[] {
  let cached: { at: number; value: LocalSessionSummary[] } | undefined;
  return () => {
    const now = Date.now();
    if (cached !== undefined && now - cached.at < SESSIONS_CACHE_MS) return cached.value;
    let value: LocalSessionSummary[] = [];
    try {
      const place = sessionPlace(readEngineKeys(env));
      value = readdirSync(place.root)
        .flatMap((name) => readSession(place, name) ?? [])
        .sort((left, right) => (right.lastActivity || right.modified) - (left.lastActivity || left.modified))
        .slice(0, PUBLISHED_SESSIONS)
        .map((session) => ({
          localSessionId: session.sessionId,
          title: session.customTitle ?? session.title ?? "",
          cwd: session.cwd ?? "",
          updatedAt: new Date(session.lastActivity || session.modified).toISOString(),
        }));
    } catch {
      value = [];
    }
    cached = { at: now, value };
    return value;
  };
}

let device: DeviceHandle | undefined;

/** Funkcja zwraca opis stanu sterowania zdalnego dla użytkownika. */
function remoteControlStatus(): string {
  if (device === undefined) return "Sterowanie zdalne jest wyłączone.";
  const sessions = device.activeSessions();
  return `Sterowanie zdalne jest włączone: urządzenie „${device.name}” (kanał ${device.channelId}), sesje zdalne w toku: ${sessions.length}.`;
}

/** Funkcja włącza tryb pracy w tle na urządzeniu i zwraca komunikat; ponowne włączenie zwraca stan bieżący. */
async function enableRemoteControl(options: { name?: string | undefined; prefix?: string | undefined }, runtime: CloudRuntime = cloudRuntime()): Promise<string> {
  if (device !== undefined) return remoteControlStatus();
  device = await startDeviceChannel({
    api: runtime.createApi(),
    factory: runtime.factory,
    version: runtime.version,
    log: runtime.log,
    name: deviceName(options.name, options.prefix),
    defaultCwd: runtime.cwd,
    localSessions: localSessionProvider(runtime.env),
  });
  const started = device;
  void started.done.finally(() => {
    if (device === started) device = undefined;
  });
  return `Sterowanie zdalne włączone: urządzenie „${started.name}” czeka na polecenia z telefonu.`;
}

/** Funkcja wyłącza tryb pracy w tle na urządzeniu i zwraca komunikat. */
async function disableRemoteControl(): Promise<string> {
  if (device === undefined) return "Sterowanie zdalne jest wyłączone.";
  const stopping = device;
  device = undefined;
  await stopping.stop();
  return "Sterowanie zdalne wyłączone.";
}

/** Funkcja zatrzymuje tryb pracy w tle bez komunikatu; służy testom. */
async function resetRemoteControl(): Promise<void> {
  await device?.stop().catch(() => undefined);
  device = undefined;
}

/** Funkcja włącza tryb pracy w tle po fladze `--remote-control`; brakujący element usługi daje komunikat, ale nie przerywa sesji lokalnej. */
async function startRemoteControlFromFlags(flags: RemoteControlFlags, io: LaunchIo): Promise<boolean> {
  if (flags.remoteControl === undefined) return false;
  try {
    io.stderr(`${await enableRemoteControl({ name: typeof flags.remoteControl === "string" ? flags.remoteControl : undefined, prefix: flags.prefix })}\n`);
    return true;
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return false;
  }
}

/** Funkcja uruchamia podpolecenie `remote-control`; zwraca kod wyjścia albo wartość pustą, gdy to inne wywołanie. */
async function runRemoteControlSubcommand(argv: readonly string[], runtime: CloudRuntime, io: LaunchIo): Promise<number | undefined> {
  if (argv[0] !== "remote-control") return undefined;
  const abort = processAbort();
  try {
    const args = parseRemoteControlArgs(argv.slice(1));
    io.stderr("Tryb pracy w tle: urządzenie czeka na polecenia z telefonu; zakończ go skrótem Ctrl+C.\n");
    return await runDeviceChannel({
      api: runtime.createApi(),
      factory: runtime.factory,
      version: runtime.version,
      log: (line) => io.stderr(`${line}\n`),
      name: deviceName(args.name, args.prefix),
      defaultCwd: args.cwd ?? runtime.cwd,
      localSessions: localSessionProvider(runtime.env),
      signal: abort.signal,
    });
  } catch (error) {
    return failure(error, io);
  } finally {
    abort.dispose();
  }
}

export {
  disableRemoteControl,
  enableRemoteControl,
  extractRemoteControlFlags,
  parseRemoteControlArgs,
  remoteControlStatus,
  resetRemoteControl,
  runRemoteControlSubcommand,
  startRemoteControlFromFlags,
};
export type { RemoteControlArgs, RemoteControlFlags };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
