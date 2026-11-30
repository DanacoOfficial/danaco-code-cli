// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/mode (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł składa tryb pracy przez SSH z flagi `--ssh`: wybiera host (z flagi albo z listy hostów
//   konfiguracji SSH), przygotowuje go, uruchamia Code CLI na hoście i prowadzi sesję jednym z trzech sposobów:
//   wydruk jednorazowy, usługa dla aplikacji albo terminal interaktywny. Moduł obsługuje też przekazanie sesji
//   hostowi na żądanie aplikacji okienkowej. Cała sesja działa na hoście, a to urządzenie tylko ją prowadzi.
// Zależności: moduły ssh-session/*, service/results oraz config/env.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createInterface } from "node:readline";
import { join } from "node:path";
import { currentComponentTarget } from "../components/target.ts";
import type { EnvSource } from "../config/env.ts";
import { startupFailureResult } from "../service/results.ts";
import { buildRemoteArguments, extractSshFlags, sshRunKind } from "./arguments.ts";
import { HostChannel } from "./channel.ts";
import type { ChannelOptions } from "./channel.ts";
import { listConfiguredHosts } from "./config-hosts.ts";
import { classifySshFailure, SshSessionError } from "./errors.ts";
import { quoteShell } from "./connection.ts";
import { chooseHost } from "./picker.ts";
import { ownExecutablePath, prepareHost } from "./prepare.ts";
import type { PreparedHost } from "./prepare.ts";
import { runRelay, splitLines } from "./relay.ts";
import type { RelayInput } from "./relay.ts";
import type { Handover } from "./selector.ts";
import { runTerminalSession } from "./terminal.ts";
import type { TerminalIo } from "./terminal.ts";

/** Interfejs opisuje zależności trybu pracy przez SSH: środowisko, katalog domowy, wersję oraz wejście i wyjście procesu. */
interface SshModeDeps {
  readonly env: EnvSource;
  readonly home: string;
  readonly version: string;
  readonly stdin: RelayInput;
  readonly interactive: boolean;
  stdout(text: string): void;
  stderr(text: string): void;
}

const ACCESS_KEY = "DANACO_ACCESS_KEY";

/**
 * Wyznacza nazwę programu ssh użytkownika: zmienna DANACO_REMOTE_SSH_PROGRAM albo `ssh`.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Nazwa programu ssh albo ścieżka do niego.
 */
function sshProgramOf(env: EnvSource): string {
  const value = (env["DANACO_REMOTE_SSH_PROGRAM"] ?? "").trim();
  return value === "" ? "ssh" : value;
}

/**
 * Wyznacza katalog gniazd połączeń głównych w katalogu użytkownika; krótka ścieżka jest warunkiem działania gniazd domeny uniksowej.
 *
 * @param home Katalog domowy użytkownika.
 * @returns Ścieżka katalogu.
 */
function controlDirectoryOf(home: string): string {
  return join(home, ".danaco-code", "cm");
}

/**
 * Wyznacza zależności instalatora hosta, z których korzysta kanał przy ponownym połączeniu.
 *
 * @param prepared Przygotowany host.
 * @param deps Zależności trybu.
 * @returns Zależności instalatora.
 */
function engineDepsOf(prepared: PreparedHost, deps: SshModeDeps): ChannelOptions["engineDeps"] {
  return {
    version: deps.version,
    ownTarget: currentComponentTarget(),
    ownExecutable: ownExecutablePath(),
    env: deps.env,
    token: prepared.environment.secrets[ACCESS_KEY],
  };
}

/**
 * Przygotowuje host z komunikatami dla użytkownika na wyjściu błędów.
 *
 * @param host Zapis hosta.
 * @param deps Zależności trybu.
 * @returns Przygotowany host.
 * @throws SshSessionError, gdy przygotowanie się nie powiedzie.
 */
async function prepare(host: string, deps: SshModeDeps): Promise<PreparedHost> {
  return prepareHost({
    host,
    env: deps.env,
    home: deps.home,
    version: deps.version,
    sshProgram: sshProgramOf(deps.env),
    controlDirectory: controlDirectoryOf(deps.home),
    log: (line) => deps.stderr(`${line}\n`),
  });
}

/**
 * Buduje kanał sesji na hoście.
 *
 * @param prepared Przygotowany host.
 * @param args Argumenty dla Code CLI na hoście.
 * @param directory Katalog roboczy na hoście albo `undefined`.
 * @param deps Zależności trybu.
 * @returns Kanał, który jeszcze nie został uruchomiony.
 */
function channelFor(prepared: PreparedHost, args: readonly string[], directory: string | undefined, deps: SshModeDeps): HostChannel {
  return new HostChannel({
    prepared,
    version: deps.version,
    arguments: args,
    directory,
    onNote: (line) => deps.stderr(`${line}\n`),
    onStderr: (text) => deps.stderr(text),
    engineDeps: engineDepsOf(prepared, deps),
  });
}

/**
 * Wykonuje jednorazowy wydruk na hoście: Code CLI na hoście dostaje argumenty użytkownika, a jego wyjście trafia na
 * standardowe wyjście tego urządzenia. Standardowe wejście, gdy nie jest terminalem, jest przekazywane na host.
 *
 * @param prepared Przygotowany host.
 * @param args Argumenty dla Code CLI na hoście.
 * @param directory Katalog roboczy na hoście albo `undefined`.
 * @param deps Zależności trybu.
 * @returns Kod wyjścia Code CLI na hoście.
 */
async function runPrint(prepared: PreparedHost, args: readonly string[], directory: string | undefined, deps: SshModeDeps): Promise<number> {
  const { connection, engine, environment } = prepared;
  const process = await connection.spawn({
    script: `exec ${quoteShell(engine.path)} ${args.map(quoteShell).join(" ")}`,
    env: environment.env,
    secretNames: Object.keys(environment.secrets),
    secrets: environment.secrets,
    ...(directory === undefined ? {} : { cwd: directory }),
  });
  const stop = (): void => process.kill();
  globalThis.process.once("SIGINT", stop);
  globalThis.process.once("SIGTERM", stop);
  void (async () => {
    if (deps.interactive) {
      await process.endInput();
      return;
    }
    for await (const chunk of deps.stdin) await process.write(chunk);
    await process.endInput();
  })();
  for await (const chunk of process.chunks()) deps.stdout(chunk);
  const ended = await process.exited;
  globalThis.process.off("SIGINT", stop);
  globalThis.process.off("SIGTERM", stop);
  if (ended.code === 255 || ended.signal !== null) {
    deps.stderr(`${classifySshFailure(process.stderrTail(), prepared.spec.label, connection.confirmationCommand().replace(/^ssh /, "")).message}\n`);
    await connection.close();
    return 1;
  }
  await connection.close();
  return ended.code ?? 1;
}

/**
 * Buduje wejście i wyjście terminala nad interfejsem odczytu wierszy.
 *
 * @param deps Zależności trybu.
 * @returns Wejście i wyjście terminala oraz funkcja zamykająca interfejs.
 */
function readlineIo(deps: SshModeDeps): { io: TerminalIo; close(): void } {
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  let interrupt: (() => void) | undefined;
  const closed = new Promise<undefined>((resolve) => reader.once("close", () => resolve(undefined)));
  reader.on("SIGINT", () => {
    if (interrupt === undefined) reader.close();
    else interrupt();
  });
  const io: TerminalIo = {
    color: process.stdout.isTTY === true,
    write: (text) => deps.stdout(text),
    error: (text) => deps.stderr(text),
    prompt: (question) => Promise.race([new Promise<string>((resolve) => reader.question(question, resolve)), closed]),
    onInterrupt(handler) {
      interrupt = handler;
      return () => {
        interrupt = undefined;
      };
    },
  };
  return { io, close: () => reader.close() };
}

/**
 * Obsługuje flagę `--ssh` z wiersza poleceń.
 *
 * @param argv Argumenty wiersza poleceń.
 * @param deps Zależności trybu.
 * @returns Kod wyjścia albo `undefined`, gdy wiersz poleceń nie zawiera flagi `--ssh`.
 */
async function runSshMode(argv: readonly string[], deps: SshModeDeps): Promise<number | undefined> {
  const flags = extractSshFlags(argv);
  if (!flags.present) return undefined;
  const kind = sshRunKind(flags.rest, deps.interactive);
  const terminal = deps.interactive && (kind === "terminal" || flags.host === undefined) ? readlineIo(deps) : undefined;
  try {
    let host = flags.host;
    if (host === undefined) {
      if (terminal === undefined) {
        deps.stderr("Flaga --ssh wymaga nazwy hosta: wpisu z ~/.ssh/config albo adresu użytkownik@adres[:port].\n");
        return 2;
      }
      host = await chooseHost(listConfiguredHosts(deps.home), { prompt: terminal.io.prompt, write: terminal.io.write });
      if (host === undefined) {
        deps.stderr("Nie wybrano hosta.\n");
        return 0;
      }
    }
    const args = buildRemoteArguments(flags.rest, kind);
    let prepared: PreparedHost;
    let channel: HostChannel | undefined;
    try {
      prepared = await prepare(host, deps);
      if (kind === "print") return await runPrint(prepared, args, flags.directory, deps);
      channel = channelFor(prepared, args, flags.directory, deps);
      await channel.start();
    } catch (error) {
      return fail(error, kind, deps);
    }
    const active = channel;
    const stop = (): void => void active.end();
    process.once("SIGTERM", stop);
    if (kind === "service") {
      process.once("SIGINT", stop);
      return await runRelay(active, splitLines(deps.stdin), (text) => deps.stdout(text));
    }
    const session = terminal ?? readlineIo(deps);
    return await runTerminalSession(active, session.io, { host: prepared.spec.label, version: deps.version });
  } finally {
    terminal?.close();
  }
}

/**
 * Zgłasza niepowodzenie przygotowania hosta: komunikat na wyjściu błędów, a dla usługi także wiersz wyniku z błędem.
 *
 * @param error Zgłoszony błąd.
 * @param kind Rodzaj pracy.
 * @param deps Zależności trybu.
 * @returns Kod wyjścia 1.
 */
function fail(error: unknown, kind: "print" | "service" | "terminal", deps: SshModeDeps): number {
  const message = error instanceof SshSessionError ? error.message : error instanceof Error ? error.message : String(error);
  deps.stderr(`${message}\n`);
  if (kind === "service") deps.stdout(`${JSON.stringify(startupFailureResult(message, crypto.randomUUID(), crypto.randomUUID()))}\n`);
  return 1;
}

/**
 * Przekazuje sesję hostowi na żądanie aplikacji okienkowej, która wybrała tryb `ssh` w żądaniu `initialize`.
 *
 * @param handover Przekazanie sesji zapisane przez selektor trybu.
 * @param args Argumenty, z którymi lokalna usługa została uruchomiona.
 * @param deps Zależności trybu.
 * @returns Kod wyjścia procesu na hoście albo 1 przy niepowodzeniu przygotowania hosta.
 */
async function runSshHandover(handover: Handover, args: readonly string[], deps: SshModeDeps): Promise<number> {
  const label = handover.selection.host ?? "";
  const note = (state: string, extra: Record<string, unknown> = {}): void =>
    deps.stdout(`${JSON.stringify({ type: "system", subtype: "ssh_connection", state, host: label, uuid: crypto.randomUUID(), session_id: "", ...extra })}\n`);
  note("preparing");
  let channel: HostChannel;
  try {
    const prepared = await prepare(label, deps);
    channel = channelFor(prepared, buildRemoteArguments(args, "service"), handover.selection.directory, deps);
    await channel.start();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    note("failed", { message, code: error instanceof SshSessionError ? error.code : "ERR_SSH_UNREACHABLE" });
    deps.stderr(`${message}\n`);
    return 1;
  }
  note("connected");
  channel.send(handover.initializeLine);
  return runRelay(channel, handover.remaining, (text) => deps.stdout(text));
}

export { runSshMode, runSshHandover, sshProgramOf, controlDirectoryOf };
export type { SshModeDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
