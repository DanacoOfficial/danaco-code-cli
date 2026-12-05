// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/src/main/main.ts
// Responsibility:   Proces główny aplikacji desktop (Electron): łączy się z silnikiem przez klienta kontraktu, udostępnia oknu stan połączenia przez kanał IPC engine:status i tworzy okno.
// Dependencies:     electron; moduły config, engine-client, status; pakiet config (moduł środowiska).
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { join } from "node:path";
import { BrowserWindow, app, ipcMain } from "electron";
import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { resolveDesktopConfig } from "../config.ts";
import { EngineClient, EngineConnectionError } from "../engine-client.ts";
import { connectedStatus, failedStatus } from "../status.ts";
import type { EngineStatus } from "../status.ts";

/** Nazwa kanału IPC ze stanem połączenia. */
const STATUS_CHANNEL = "engine:status";

/** Tytuł okna aplikacji. */
const WINDOW_TITLE = "Danaco Code";

/**
 * Zwraca środowisko procesu jako odwzorowanie tekstów (bez wartości pustych), przekazywane procesowi silnika.
 *
 * @returns Środowisko dla silnika.
 */
function engineEnvironment(): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(processEnvironment())) {
    if (value !== undefined) environment[name] = value;
  }
  return environment;
}

/**
 * Uruchamia silnik i uzgadnia połączenie według konfiguracji.
 *
 * @returns Klient oraz stan do wyświetlenia; przy niepowodzeniu klient jest pusty, a stan opisuje błąd.
 */
async function connectEngine(): Promise<{ client: EngineClient | undefined; status: EngineStatus }> {
  const config = resolveDesktopConfig();
  try {
    const client = await EngineClient.connect({
      command: config.engineCommand,
      args: config.engineArguments,
      env: engineEnvironment(),
      handshakeTimeoutMs: config.handshakeTimeoutMs,
      stopTimeoutMs: config.stopTimeoutMs,
    });
    return { client, status: connectedStatus(client.handshake) };
  } catch (failure) {
    if (failure instanceof EngineConnectionError) return { client: undefined, status: failedStatus(failure) };
    throw failure;
  }
}

/** Uruchamia aplikację: łączy się z silnikiem, rejestruje kanał stanu i otwiera okno. */
async function run(): Promise<void> {
  const config = resolveDesktopConfig();
  await app.whenReady();
  const connection = await connectEngine();
  ipcMain.handle(STATUS_CHANNEL, () => connection.status);
  const window = new BrowserWindow({
    width: config.windowWidth,
    height: config.windowHeight,
    title: WINDOW_TITLE,
    webPreferences: { preload: join(import.meta.dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  await window.loadFile(join(import.meta.dirname, "index.html"));
  app.on("window-all-closed", () => {
    void (connection.client?.stop() ?? Promise.resolve()).finally(() => app.quit());
  });
}

void run();

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
