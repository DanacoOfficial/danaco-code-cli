// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/launch.ts
// Responsibility:   moduł łączy punkt wejścia Code CLI z trybami Danaco Environments i sterowania zdalnego. Moduł uruchamia podpolecenia `runner` i `remote-control`, prowadzi sesję w chmurze Danaco po fladze `--cloud` albo `--environment` (w terminalu, w trybie wydruku i w trybie usługi dla aplikacji desktopowej) oraz przenosi sesję z chmury na urządzenie po fladze `--teleport`. Każdy brakujący element usługi kończy się komunikatem „usługa niedostępna (do dokończenia)” z jego nazwą.
// Dependencies:     pozostałe moduły sektora cloud, parser argumentów trybu usługi, konfiguracja platformy oraz moduły node:readline, node:crypto i node:path.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { dataHome } from "@danaco-code-cli/config/platform.ts";
import { parseCliArguments } from "../service/cli-args.ts";
import { parseRunnerArgs } from "./args.ts";
import type { CloudArgs } from "./args.ts";
import { CloudApiError } from "./client.ts";
import type { CloudSession } from "./contract.ts";
import { chooseEnvironment } from "./environments.ts";
import type { ChoiceIo } from "./environments.ts";
import { failure, processAbort, readAll } from "./io.ts";
import type { LaunchIo } from "./io.ts";
import { runCloudRelay } from "./relay.ts";
import { runRemoteControlSubcommand } from "./remote-control.ts";
import { cloudRuntime, configureCloud, defaultRuntime } from "./runtime.ts";
import type { CloudRuntime } from "./runtime.ts";
import { runRunner } from "./runner.ts";
import { createRunnerMetrics, startHealthServer } from "./runner-health.ts";
import type { HealthServer } from "./runner-health.ts";
import { runCloudTerminal } from "./terminal.ts";
import { localSessionsRoot, teleportSession } from "./teleport.ts";

/** Funkcja uruchamia podpolecenie `runner`; zwraca kod wyjścia albo wartość pustą, gdy to inne wywołanie. */
async function runCloudSubcommand(argv: readonly string[], runtime: CloudRuntime, io: LaunchIo): Promise<number | undefined> {
  if (argv[0] !== "runner") return undefined;
  const abort = processAbort();
  let health: HealthServer | undefined;
  try {
    const args = parseRunnerArgs(argv.slice(1));
    const metrics = createRunnerMetrics(args.maxSessions ?? 1);
    if (args.healthPort !== undefined) {
      health = startHealthServer(args.healthPort, metrics);
      io.stderr(`[runner] serwer stanu: http://127.0.0.1:${health.port}/healthz\n`);
    }
    return await runRunner({
      metrics,
      api: runtime.createApi(),
      factory: runtime.factory,
      workDir: args.workDir ?? runtime.env["DANACO_CODE_CLI_RUNNER_WORKDIR"] ?? join(dataHome(), "runner"),
      version: runtime.version,
      log: (line) => io.stderr(`${line}\n`),
      signal: abort.signal,
      ...(args.name === undefined ? {} : { name: args.name }),
      ...(args.environment === undefined ? {} : { environmentId: args.environment }),
      ...(args.maxSessions === undefined ? {} : { maxSessions: args.maxSessions }),
    });
  } catch (error) {
    return failure(error, io);
  } finally {
    health?.stop();
    abort.dispose();
  }
}

/** Funkcja rozstrzyga, czy wartość flagi `--cloud` wygląda na identyfikator sesji, a nie na opis zadania. */
function looksLikeSessionId(value: string): boolean {
  return /^[A-Za-z0-9_-]{6,}$/.test(value);
}

/**
 * Funkcja prowadzi sesję w chmurze Danaco po fladze `--cloud` albo `--environment`. Flaga `--cloud` z
 * identyfikatorem dołącza do istniejącej sesji, a z opisem tworzy nową; środowisko wybiera flaga
 * `--environment`, środowisko domyślne konta albo pytanie w terminalu. Funkcja zwraca kod wyjścia albo
 * wartość pustą, gdy wywołanie nie dotyczy Danaco Environments.
 */
async function runCloudSession(cloud: CloudArgs, argv: readonly string[], runtime: CloudRuntime, io: LaunchIo): Promise<number | undefined> {
  if (cloud.cloud === undefined && cloud.environment === undefined) return undefined;
  const options = parseCliArguments(argv);
  const abort = processAbort();
  const lines = options.inputFormat === "stream-json" ? createInterface({ input: io.stdin }) : undefined;
  const reader = options.print || options.inputFormat === "stream-json" || !io.interactive ? undefined : createInterface({ input: io.stdin, output: process.stdout });
  const choice: ChoiceIo = { write: io.stderr, ...(reader === undefined ? {} : { ask: (question: string) => new Promise<string>((resolve) => reader.question(question, resolve)) }) };
  try {
    const api = runtime.createApi();
    const selector = cloud.environment;
    if (lines !== undefined) {
      return await runCloudRelay({
        api,
        input: lines,
        write: (line) => io.stdout(`${line}\n`),
        log: (line) => io.stderr(`${line}\n`),
        ...(selector === undefined ? {} : { environmentSelector: selector }),
        signal: abort.signal,
      });
    }
    const description = typeof cloud.cloud === "string" ? cloud.cloud : undefined;
    let session: CloudSession | undefined;
    let message = options.prompt;
    if (description !== undefined && selector === undefined && looksLikeSessionId(description)) {
      session = await api.getSession(description, abort.signal).catch((error: unknown) => {
        if (error instanceof CloudApiError && error.status === 404) return undefined;
        throw error;
      });
    }
    if (session === undefined) {
      const environment = await chooseEnvironment(api, choice, selector, abort.signal);
      session = await api.createSession(
        {
          environmentId: environment.id,
          clientId: randomUUID(),
          ...(options.permissionMode === undefined ? {} : { permissionMode: options.permissionMode }),
          ...(options.model === undefined ? {} : { model: options.model }),
        },
        abort.signal,
      );
      io.stderr(`Sesja ${session.id} działa w środowisku ${environment.name}; wznowisz ją poleceniem --cloud ${session.id}.\n`);
      message = description ?? options.prompt;
    }
    const printMode = options.print || !io.interactive;
    if (printMode && (message === undefined || message === "")) message = (await readAll(io.stdin)).trim();
    if (printMode && (message === undefined || message === "")) {
      io.stderr("Nie podano wiadomości: przekaż ją jako argument albo na standardowym wejściu.\n");
      return 2;
    }
    return await runCloudTerminal({
      api,
      io: { write: io.stdout, ...(choice.ask === undefined ? {} : { ask: choice.ask }) },
      session,
      mode: printMode ? "print" : "interactive",
      ...(message === undefined || message === "" ? {} : { firstMessage: message }),
      signal: abort.signal,
    });
  } catch (error) {
    return failure(error, io);
  } finally {
    lines?.close();
    reader?.close();
    abort.dispose();
  }
}

/**
 * Funkcja przenosi sesję z chmury na urządzenie po fladze `--teleport` i zwraca argumenty rozszerzone o
 * wznowienie sesji lokalnej albo kod wyjścia po błędzie. Bez flagi funkcja zwraca argumenty bez zmian.
 */
async function applyTeleport(cloud: CloudArgs, argv: readonly string[], runtime: CloudRuntime, io: LaunchIo): Promise<string[] | number> {
  if (cloud.teleport === undefined) return [...argv];
  const reader = io.interactive ? createInterface({ input: io.stdin, output: process.stdout }) : undefined;
  try {
    const result = await teleportSession({
      api: runtime.createApi(),
      io: { write: io.stderr, ...(reader === undefined ? {} : { ask: (question: string) => new Promise<string>((resolve) => reader.question(question, resolve)) }) },
      root: localSessionsRoot(runtime.env),
      cwd: runtime.cwd,
      ...(typeof cloud.teleport === "string" ? { selector: cloud.teleport } : {}),
    });
    io.stderr(`Przeniesiono sesję ${result.cloudSessionId} na to urządzenie (${result.messageCount} wiadomości); otwieram ją jako ${result.localSessionId}.\n`);
    return [...argv, "--resume", result.localSessionId];
  } catch (error) {
    return failure(error, io);
  } finally {
    reader?.close();
  }
}

/** Typ opisuje rozstrzygnięcie wejścia w tryby chmurowe: zakończenie procesu kodem albo dalsze uruchomienie z argumentami. */
type CloudEntry = { readonly kind: "exit"; readonly code: number } | { readonly kind: "continue"; readonly argv: string[] };

/**
 * Funkcja rozstrzyga, czy wywołanie dotyczy Danaco Environments albo sterowania zdalnego, i je uruchamia. Bez flag i podpoleceń
 * chmurowych funkcja zwraca dalsze uruchomienie z niezmienionymi argumentami, a po fladze `--teleport`
 * dalsze uruchomienie z argumentami rozszerzonymi o wznowienie sesji lokalnej.
 */
async function cloudEntryMode(
  argv: readonly string[],
  cloud: CloudArgs,
  resolveEnv: () => EnvSource,
  version: string,
  io: LaunchIo,
): Promise<CloudEntry> {
  const requested = argv[0] === "runner" || argv[0] === "remote-control" || cloud.cloud !== undefined || cloud.environment !== undefined || cloud.teleport !== undefined;
  if (!requested) return { kind: "continue", argv: [...argv] };
  configureCloud(defaultRuntime(resolveEnv(), process.cwd(), version));
  const runtime = cloudRuntime();
  const direct = (await runCloudSubcommand(argv, runtime, io)) ?? (await runRemoteControlSubcommand(argv, runtime, io)) ?? (await runCloudSession(cloud, argv, runtime, io));
  if (direct !== undefined) return { kind: "exit", code: direct };
  const teleported = await applyTeleport(cloud, argv, runtime, io);
  return typeof teleported === "number" ? { kind: "exit", code: teleported } : { kind: "continue", argv: teleported };
}

export { applyTeleport, cloudEntryMode, looksLikeSessionId, runCloudSession, runCloudSubcommand };
export type { CloudEntry };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
