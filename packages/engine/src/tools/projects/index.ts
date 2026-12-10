// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/projects/index.ts
// Responsibility:   Składanie narzędzi projektów i wyzwalaczy zdalnych oraz serwer webhooków wyzwalaczy (Bun.serve) uruchamiany przez sesję.
// Dependencies:     moduły tools, triggers, store, tool.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../tool.ts";
import { projectTools } from "./tools.ts";
import type { ProjectPorts } from "./tools.ts";
import { TriggerStore, createRemoteTriggerTool, createTriggerHandler } from "./triggers.ts";
import type { TriggerDispatch, TriggerPorts } from "./triggers.ts";

/** Uruchomiony serwer webhooków. */
interface TriggerServer {
  url: string;
  stop(): void;
}

/** Rozbiera adres `host:port`; port 0 wybiera wolny port. */
function parseListen(listen: string): { hostname: string; port: number } {
  const match = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(listen.trim());
  const port = Number(match?.[2]);
  if (match === null || !Number.isInteger(port) || port > 65535) throw new Error("DANACO_CODE_CLI_TRIGGERS_LISTEN must be host:port, received " + listen + ".");
  return { hostname: (match[1] ?? "").replace(/^\[|\]$/g, ""), port };
}

/**
 * Uruchamia serwer webhooków wyzwalaczy pod adresem `host:port`.
 *
 * @throws Error dla niepoprawnego adresu albo zajętego portu.
 */
function startTriggerServer(listen: string, store: TriggerStore, dispatch: TriggerDispatch): TriggerServer {
  const { hostname, port } = parseListen(listen);
  const handler = createTriggerHandler(store, dispatch);
  const server = Bun.serve({ hostname, port, fetch: handler });
  const host = hostname.includes(":") ? "[" + hostname + "]" : hostname;
  return { url: "http://" + host + ":" + String(server.port) + "/triggers", stop: () => void server.stop(true) };
}

/** Narzędzia projektów i wyzwalaczy. */
function projectAndTriggerTools(projects: ProjectPorts, triggers: TriggerPorts): ToolDefinition[] {
  return [...projectTools(projects), createRemoteTriggerTool(triggers)];
}

export { parseListen, projectAndTriggerTools, startTriggerServer };
export { ProjectStore, slugOf, validCron } from "./store.ts";
export type { ProjectMeta, ProjectRoutine } from "./store.ts";
export { projectTools } from "./tools.ts";
export type { ProjectPorts } from "./tools.ts";
export { TriggerStore, createRemoteTriggerTool, createTriggerHandler, signPayload } from "./triggers.ts";
export type { Trigger, TriggerDispatch, TriggerPorts, TriggerRun } from "./triggers.ts";
export type { TriggerServer };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
