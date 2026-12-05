// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/src/main/preload.ts
// Responsibility:   Skrypt preload okna: udostępnia stronie wyłącznie funkcję engineStatus zwracającą stan połączenia z silnikiem przez kanał IPC.
// Dependencies:     electron.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { contextBridge, ipcRenderer } from "electron";

/** Nazwa kanału IPC ze stanem połączenia (taka sama jak w procesie głównym). */
const STATUS_CHANNEL = "engine:status";

/** Nazwa obiektu udostępnianego stronie. */
const API_NAME = "danacoDesktop";

contextBridge.exposeInMainWorld(API_NAME, {
  engineStatus: (): Promise<unknown> => ipcRenderer.invoke(STATUS_CHANNEL),
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
