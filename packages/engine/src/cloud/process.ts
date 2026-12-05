// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/process.ts
// Responsibility:   moduł opisuje proces sesji, który program wykonawczy i urządzenie uruchamiają dla sesji prowadzonej przez bramę. Domyślny proces to ten sam Code CLI w trybie usługi z protokołem wierszy JSON na standardowym wejściu i wyjściu. Moduł buduje wiersz poleceń procesu, uruchamia go i udostępnia wiersze wyjścia, zapis wiersza wejścia, zatrzymanie oraz obietnicę zakończenia.
// Dependencies:     moduły node:child_process, node:fs, node:readline i node:url, typ źródła zmiennych środowiska.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/** Interfejs opisuje sesję do uruchomienia: katalog roboczy, model, tryb uprawnień i wznawianą sesję lokalną. */
interface SessionSpec {
  readonly sessionId: string;
  readonly cwd: string;
  readonly model?: string;
  readonly permissionMode?: string;
  readonly resumeLocalSessionId?: string;
  readonly environmentVariables: Record<string, string>;
}

/** Interfejs opisuje proces sesji, którego wiersze pętla programu wykonawczego wymienia z bramą. */
interface SessionProcess {
  /** Metoda przekazuje wiersz wejścia procesowi sesji. */
  write(row: Record<string, unknown>): void;
  /** Metoda zatrzymuje proces sesji. */
  kill(): void;
  /** Obietnica rozstrzyga się kodem wyjścia po zakończeniu procesu. */
  readonly exited: Promise<number>;
  /** Metoda rejestruje odbiorcę wierszy wyjścia procesu. */
  onRow(listener: (row: Record<string, unknown>) => void): void;
}

/** Typ opisuje fabrykę procesów sesji; test podstawia własną, a domyślna uruchamia Code CLI. */
type SessionProcessFactory = (spec: SessionSpec, log: (line: string) => void) => SessionProcess;

/** Stała zawiera argumenty trybu usługi, w którym Code CLI czyta i zapisuje wiersze JSON. */
const SERVICE_ARGUMENTS: readonly string[] = ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];

/** Funkcja zwraca ścieżkę punktu wejścia Code CLI uruchamianego z kodu źródłowego albo wartość pustą dla pliku wykonywalnego. */
function entryPoint(): string | undefined {
  const entry = fileURLToPath(new URL("../../../../apps/cli/src/cli.ts", import.meta.url));
  return existsSync(entry) ? entry : undefined;
}

/** Funkcja buduje wiersz poleceń procesu sesji: program, ewentualny punkt wejścia i argumenty trybu usługi. */
function buildSessionCommand(spec: SessionSpec, executable: string = process.execPath, entry: string | null | undefined = entryPoint()): string[] {
  const command = [executable];
  if (entry !== undefined && entry !== null) command.push(entry);
  command.push(...SERVICE_ARGUMENTS);
  if (spec.permissionMode !== undefined) command.push("--permission-mode", spec.permissionMode);
  if (spec.model !== undefined) command.push("--model", spec.model);
  if (spec.resumeLocalSessionId !== undefined) command.push("--resume", spec.resumeLocalSessionId);
  return command;
}

/** Ta funkcja tworzy fabrykę procesów sesji z wierszami JSON na wejściu i wyjściu dla podanego budowniczego wiersza poleceń. */
function createSpawnFactory(buildCommand: (spec: SessionSpec) => string[]): SessionProcessFactory {
  return (spec, log) => {
    const [program, ...args] = buildCommand(spec);
    const child = spawn(program ?? process.execPath, args, {
      cwd: spec.cwd,
      env: { ...processEnvironment(), ...spec.environmentVariables },
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.on("error", () => undefined);
    const listeners: ((row: Record<string, unknown>) => void)[] = [];
    const early: Record<string, unknown>[] = [];
    createInterface({ input: child.stdout }).on("line", (line) => {
      let row: unknown;
      try {
        row = JSON.parse(line);
      } catch {
        return;
      }
      if (typeof row !== "object" || row === null || Array.isArray(row)) return;
      if (listeners.length === 0) early.push(row as Record<string, unknown>);
      for (const listener of listeners) listener(row as Record<string, unknown>);
    });
    createInterface({ input: child.stderr }).on("line", (line) => log(`[sesja ${spec.sessionId}] ${line}`));
    const exited = new Promise<number>((resolve) => {
      child.on("error", (failure) => {
        log(`[sesja ${spec.sessionId}] nie udało się uruchomić procesu: ${failure.message}`);
        resolve(127);
      });
      child.on("close", (code) => resolve(code ?? 1));
    });
    return {
      write: (row) => void child.stdin.write(JSON.stringify(row) + "\n"),
      kill: () => void child.kill(),
      exited,
      onRow: (listener) => {
        listeners.push(listener);
        for (const row of early.splice(0, early.length)) listener(row);
      },
    };
  };
}

/** Ta stała zawiera fabrykę, która uruchamia Code CLI w trybie usługi dla sesji prowadzonej przez bramę. */
const spawnCodeCliSession: SessionProcessFactory = createSpawnFactory((spec) => buildSessionCommand(spec));

export { SERVICE_ARGUMENTS, buildSessionCommand, createSpawnFactory, spawnCodeCliSession };
export type { SessionProcess, SessionProcessFactory, SessionSpec };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
