// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/src/electron-shim.d.ts
// Responsibility:   Minimalne deklaracje typów używanych części API Electrona (app, BrowserWindow, ipcMain, ipcRenderer, contextBridge), aby szkielet aplikacji desktop przechodził kontrolę typów bez instalowania pakietu electron.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

declare module "electron" {
  /** Opcje okna używane przez szkielet. */
  interface BrowserWindowOptions {
    width: number;
    height: number;
    title: string;
    webPreferences: { preload: string; contextIsolation: boolean; nodeIntegration: boolean; sandbox: boolean };
  }

  /** Okno aplikacji. */
  class BrowserWindow {
    constructor(options: BrowserWindowOptions);
    loadFile(path: string): Promise<void>;
  }

  /** Obiekt aplikacji. */
  const app: {
    whenReady(): Promise<void>;
    quit(): void;
    on(event: string, listener: () => void): void;
  };

  /** Kanały IPC po stronie procesu głównego. */
  const ipcMain: {
    handle(channel: string, listener: () => unknown): void;
  };

  /** Kanały IPC po stronie preload. */
  const ipcRenderer: {
    invoke(channel: string): Promise<unknown>;
  };

  /** Most między preload a stroną. */
  const contextBridge: {
    exposeInMainWorld(name: string, api: Record<string, unknown>): void;
  };

  export { BrowserWindow, app, contextBridge, ipcMain, ipcRenderer };
}

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
